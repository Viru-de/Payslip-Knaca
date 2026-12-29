import { Router } from 'express';
import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { companies, sessions, users } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import {
  constantTimeEquals,
  generateSessionToken,
  hashPassword,
  hashToken,
  normalizeCompanyCode,
  normalizeEmail,
  normalizeEmployeeCode,
  verifyPassword,
} from '../lib/security.ts';
import {
  getConfiguredSuperAdminEmail,
  requireAuth,
  resolveOrCreateFirebaseUser,
  type AuthRequest,
  type PortalRole,
} from '../middleware/auth.ts';

const router = Router();
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

const adminLoginSchema = z.object({
  identifier: z.string().min(1).max(200).optional(),
  email: z.string().min(1).max(200).optional(),
  password: z.string().min(1).max(200),
  expectedRole: z.enum(['super_admin', 'company_admin']).optional(),
}).refine((val) => Boolean(val.identifier?.trim() || val.email?.trim()), {
  message: 'Enter a Login ID or email address.',
});

const employeeLoginSchema = z.object({
  companyCode: z.string().max(32).optional().or(z.literal('')),
  employeeCode: z.string().min(1).max(48),
  password: z.string().min(1).max(200),
});

const bootstrapSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.string().email().max(200),
  password: z.string().min(8).max(200),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8).max(200),
});

function getPgErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as { code?: string; cause?: { code?: string } };
  return e.code ?? e.cause?.code;
}

async function createSessionForUser(userId: number): Promise<string> {
  const rawToken = generateSessionToken();
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(sessions).values({
    tokenHash,
    userId,
    expiresAt,
  });

  return rawToken;
}

function formatPortalUser(
  user: typeof users.$inferSelect,
  company: { name: string; code: string } | null,
  authMethod: 'session' | 'firebase',
) {
  return {
    id: user.id,
    uid: user.uid,
    role: user.role as PortalRole,
    companyId: user.companyId,
    companyName: company?.name ?? null,
    companyCode: company?.code ?? null,
    email: user.email,
    loginId: user.loginId,
    employeeCode: user.employeeCode,
    fullName: user.fullName,
    department: user.department,
    designation: user.designation,
    mustChangePassword: user.mustChangePassword,
    isDemo: user.isDemo,
    authMethod,
  };
}

// Public setup status check (never leaks credentials)
router.get('/setup-status', async (_req, res) => {
  try {
    const envPassword = process.env['KNACA_SUPER_ADMIN_PASSWORD']?.trim();
    const superAdminEmail = getConfiguredSuperAdminEmail();
    const [existing] = await db
      .select({ id: users.id, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.role, 'super_admin'))
      .limit(1);

    const hasPasswordClaimed = Boolean(existing?.passwordHash);
    res.json({
      superAdminClaimed: Boolean(envPassword) || hasPasswordClaimed,
      superAdminEmailHint: superAdminEmail,
      envPasswordConfigured: Boolean(envPassword),
    });
  } catch (error) {
    console.error('Failed to check setup status:', error);
    res.status(500).json({ error: 'Unable to check portal setup status.' });
  }
});

// One-time Super Admin password setup (locks automatically once claimed or env password is set)
router.post('/bootstrap-super-admin', async (req, res) => {
  const parsed = bootstrapSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid name, email, and password (minimum 8 characters).' });
    return;
  }

  const envPassword = process.env['KNACA_SUPER_ADMIN_PASSWORD']?.trim();
  if (envPassword) {
    res.status(403).json({ error: 'Super Admin password is already managed by server configuration.' });
    return;
  }

  try {
    const email = normalizeEmail(parsed.data.email);
    const fullName = parsed.data.fullName.trim();
    const passwordHash = hashPassword(parsed.data.password);

    const [existingSuper] = await db
      .select()
      .from(users)
      .where(eq(users.role, 'super_admin'))
      .limit(1);

    if (existingSuper?.passwordHash) {
      res.status(403).json({ error: 'Super Admin account has already been set up.' });
      return;
    }

    let adminUser: typeof users.$inferSelect;
    if (existingSuper) {
      const [updated] = await db
        .update(users)
        .set({
          fullName,
          email,
          passwordHash,
          isActive: true,
          lastLoginAt: new Date(),
        })
        .where(eq(users.id, existingSuper.id))
        .returning();
      adminUser = updated!;
    } else {
      const [created] = await db
        .insert(users)
        .values({
          uid: `local:super:${crypto.randomUUID()}`,
          role: 'super_admin',
          email,
          fullName,
          passwordHash,
          isActive: true,
          lastLoginAt: new Date(),
        })
        .returning();
      adminUser = created!;
    }

    const token = await createSessionForUser(adminUser.id);
    res.status(201).json({
      token,
      user: formatPortalUser(adminUser, null, 'session'),
    });
  } catch (error) {
    if (getPgErrorCode(error) === '23505') {
      res.status(409).json({ error: 'That email address is already registered.' });
      return;
    }
    console.error('Failed to bootstrap Super Admin:', error);
    res.status(500).json({ error: 'Could not complete Super Admin setup.' });
  }
});

// Admin login (Super Admin or Company Admin via Login ID or Email)
router.post('/login/admin', async (req, res) => {
  const parsed = adminLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid Login ID (or email) and password.' });
    return;
  }

  try {
    const rawIdentifier = (parsed.data.identifier ?? parsed.data.email ?? '').trim();
    const isEmailInput = rawIdentifier.includes('@');
    const normalizedEmail = isEmailInput ? normalizeEmail(rawIdentifier) : '';
    const normalizedLoginId = rawIdentifier.toUpperCase();
    const password = parsed.data.password;
    const expectedRole = parsed.data.expectedRole;

    // Check env-configured Super Admin password override first
    const envPassword = process.env['KNACA_SUPER_ADMIN_PASSWORD']?.trim();
    const configuredEmail = getConfiguredSuperAdminEmail();

    if (
      envPassword &&
      isEmailInput &&
      normalizedEmail === configuredEmail &&
      (!expectedRole || expectedRole === 'super_admin')
    ) {
      if (!constantTimeEquals(password, envPassword)) {
        res.status(401).json({ error: 'Invalid Login ID, email, or password.' });
        return;
      }
      const [existing] = await db
        .select()
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);

      let adminUser: typeof users.$inferSelect;
      if (existing) {
        const [updated] = await db
          .update(users)
          .set({ lastLoginAt: new Date(), isActive: true, role: 'super_admin' })
          .where(eq(users.id, existing.id))
          .returning();
        adminUser = updated!;
      } else {
        const [created] = await db
          .insert(users)
          .values({
            uid: `local:super:${crypto.randomUUID()}`,
            role: 'super_admin',
            email: normalizedEmail,
            fullName: 'KNACA Super Admin',
            isActive: true,
            lastLoginAt: new Date(),
          })
          .returning();
        adminUser = created!;
      }

      const token = await createSessionForUser(adminUser.id);
      res.json({ token, user: formatPortalUser(adminUser, null, 'session') });
      return;
    }

    const [user] = await db
      .select()
      .from(users)
      .where(isEmailInput ? eq(users.email, normalizedEmail) : eq(users.loginId, normalizedLoginId))
      .limit(1);

    if (!user || !user.passwordHash || (user.role !== 'super_admin' && user.role !== 'company_admin')) {
      res.status(401).json({ error: 'Invalid Login ID, email, or password.' });
      return;
    }

    if (expectedRole && user.role !== expectedRole) {
      res.status(403).json({
        error:
          expectedRole === 'super_admin'
            ? 'This account is not a KNACA Super Admin account.'
            : 'Please use the Super Admin tab for this account.',
      });
      return;
    }

    if (!verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid Login ID, email, or password.' });
      return;
    }

    if (!user.isActive) {
      res.status(403).json({ error: 'This administrator account has been deactivated.' });
      return;
    }

    let company: { name: string; code: string } | null = null;
    if (user.role === 'company_admin') {
      if (!user.companyId) {
        res.status(403).json({ error: 'No company is assigned to this account.' });
        return;
      }
      const [companyRow] = await db
        .select({ name: companies.name, code: companies.code, isActive: companies.isActive })
        .from(companies)
        .where(eq(companies.id, user.companyId))
        .limit(1);
      if (!companyRow || !companyRow.isActive) {
        res.status(403).json({
          error: 'This company account is currently deactivated. Contact KNACA support.',
        });
        return;
      }
      company = { name: companyRow.name, code: companyRow.code };
    }

    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
    const token = await createSessionForUser(user.id);
    res.json({ token, user: formatPortalUser(user, company, 'session') });
  } catch (error) {
    console.error('Admin login error:', error);
    res.status(500).json({ error: 'Unable to sign in right now. Please try again.' });
  }
});

// Employee login (Employee ID + Password, with optional/strict Company Code when IDs overlap)
router.post('/login/employee', async (req, res) => {
  const parsed = employeeLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter your Employee ID and password.' });
    return;
  }

  try {
    const rawCompanyCode = (parsed.data.companyCode ?? '').trim();
    const employeeCode = normalizeEmployeeCode(parsed.data.employeeCode);

    let company: typeof companies.$inferSelect | undefined;
    let employee: typeof users.$inferSelect | undefined;

    if (rawCompanyCode) {
      const companyCode = normalizeCompanyCode(rawCompanyCode);
      const [foundCompany] = await db
        .select()
        .from(companies)
        .where(eq(companies.code, companyCode))
        .limit(1);

      if (!foundCompany) {
        res.status(401).json({ error: 'Invalid company code, Employee ID, or password.' });
        return;
      }
      company = foundCompany;

      const [foundEmp] = await db
        .select()
        .from(users)
        .where(
          and(
            eq(users.companyId, foundCompany.id),
            eq(users.employeeCode, employeeCode),
            eq(users.role, 'employee'),
          ),
        )
        .limit(1);
      employee = foundEmp;
    } else {
      // Allow Employee ID-only sign-in ONLY when uniquely matched to one employee record
      const matches = await db
        .select()
        .from(users)
        .where(and(eq(users.employeeCode, employeeCode), eq(users.role, 'employee')))
        .limit(2);

      if (matches.length > 1) {
        res.status(400).json({
          error: 'Multiple companies use this Employee ID. Please enter your Company Code as well.',
        });
        return;
      }
      employee = matches[0];
      if (employee?.companyId) {
        const [foundCompany] = await db
          .select()
          .from(companies)
          .where(eq(companies.id, employee.companyId))
          .limit(1);
        company = foundCompany;
      }
    }

    if (!company || !employee || !verifyPassword(parsed.data.password, employee.passwordHash)) {
      res.status(401).json({ error: 'Invalid Employee ID or password.' });
      return;
    }

    if (!company.isActive) {
      res.status(403).json({
        error: 'Your company portal is currently deactivated. Contact your administrator.',
      });
      return;
    }

    if (!employee.isActive) {
      res.status(403).json({ error: 'Your employee account has been deactivated.' });
      return;
    }

    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, employee.id));
    const token = await createSessionForUser(employee.id);
    res.json({
      token,
      user: formatPortalUser(employee, { name: company.name, code: company.code }, 'session'),
    });
  } catch (error) {
    console.error('Employee login error:', error);
    res.status(500).json({ error: 'Unable to sign in right now. Please try again.' });
  }
});

// One-click demo account login (strictly scoped to isDemo = true accounts and verified against DB scrypt hash)
const demoLoginSchema = z.object({
  role: z.enum(['super_admin', 'company_admin', 'employee']),
});

router.post('/login/demo', async (req, res) => {
  if (process.env['ENABLE_DEMO_ACCESS'] === 'false') {
    res.status(403).json({ error: 'Demo access is currently disabled.' });
    return;
  }

  const parsed = demoLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Select a valid demo access role.' });
    return;
  }

  const demoRole = parsed.data.role;
  const demoConfigs: Record<
    'super_admin' | 'company_admin' | 'employee',
    { identifier: string; password: string; companyCode?: string }
  > = {
    super_admin: {
      identifier: 'KNACA001',
      password: process.env['DEMO_SUPER_ADMIN_PASSWORD'] || 'Knaca@2026',
    },
    company_admin: {
      identifier: 'ABCADMIN',
      password: process.env['DEMO_ABC_ADMIN_PASSWORD'] || 'ABC@2026',
      companyCode: 'ABCTECH',
    },
    employee: {
      identifier: 'EMP001',
      password: process.env['DEMO_EMP001_PASSWORD'] || 'Emp@2026',
      companyCode: 'ABCTECH',
    },
  };

  const config = demoConfigs[demoRole];

  try {
    let company: { id: number; name: string; code: string; isActive: boolean; isDemo: boolean } | null = null;
    if (config.companyCode) {
      const [foundCompany] = await db
        .select({
          id: companies.id,
          name: companies.name,
          code: companies.code,
          isActive: companies.isActive,
          isDemo: companies.isDemo,
        })
        .from(companies)
        .where(and(eq(companies.code, config.companyCode), eq(companies.isDemo, true)))
        .limit(1);
      if (!foundCompany || !foundCompany.isActive) {
        res.status(404).json({ error: 'Demo company account is unavailable.' });
        return;
      }
      company = foundCompany;
    }

    const [demoUser] = await db
      .select()
      .from(users)
      .where(
        demoRole === 'employee'
          ? and(
              eq(users.role, 'employee'),
              eq(users.employeeCode, config.identifier),
              eq(users.companyId, company!.id),
              eq(users.isDemo, true),
            )
          : and(
              eq(users.role, demoRole),
              eq(users.loginId, config.identifier),
              eq(users.isDemo, true),
            ),
      )
      .limit(1);

    if (!demoUser || !demoUser.isActive || !verifyPassword(config.password, demoUser.passwordHash)) {
      res.status(401).json({ error: 'Demo account could not be verified.' });
      return;
    }

    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, demoUser.id));
    const token = await createSessionForUser(demoUser.id);

    res.json({
      token,
      user: formatPortalUser(
        demoUser,
        company ? { name: company.name, code: company.code } : null,
        'session',
      ),
    });
  } catch (error) {
    console.error('Demo login error:', error);
    res.status(500).json({ error: 'Unable to start demo session right now.' });
  }
});

// Firebase Google Sign-In verification & portal sync
router.post('/login/firebase', async (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing Google sign-in token.' });
    return;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Missing Google sign-in token.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    const portalUser = await resolveOrCreateFirebaseUser({
      uid: decoded.uid,
      email: decoded.email,
      name: decoded.name,
    });

    if (!portalUser) {
      res.status(403).json({
        error:
          'This Google account is not registered in the KNACA portal. Ask KNACA or your company administrator to register your email first.',
      });
      return;
    }

    res.json({ user: portalUser });
  } catch (error) {
    console.error('Firebase token login failed:', error);
    res.status(401).json({ error: 'Google authentication could not be verified.' });
  }
});

router.get('/me', requireAuth, async (req: AuthRequest, res) => {
  res.json({ user: req.authUser });
});

router.post('/logout', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (req.sessionTokenHash) {
      await db.delete(sessions).where(eq(sessions.tokenHash, req.sessionTokenHash));
    }
    res.json({ ok: true });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ error: 'Failed to revoke session.' });
  }
});

router.post('/change-password', requireAuth, async (req: AuthRequest, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'New password must be at least 8 characters long.',
    });
    return;
  }

  try {
    const userId = req.authUser!.id;
    const [dbUser] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!dbUser) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    if (!dbUser.passwordHash) {
      res.status(400).json({
        error: 'This account uses Google Sign-In and does not have a local portal password.',
      });
      return;
    }

    if (!verifyPassword(parsed.data.currentPassword, dbUser.passwordHash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }

    const newHash = hashPassword(parsed.data.newPassword);
    await db
      .update(users)
      .set({ passwordHash: newHash, mustChangePassword: false })
      .where(eq(users.id, userId));

    res.json({ ok: true, message: 'Password updated successfully.' });
  } catch (error) {
    console.error('Password change error:', error);
    res.status(500).json({ error: 'Failed to update password.' });
  }
});

export default router;
