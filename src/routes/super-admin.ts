import { Router } from 'express';
import crypto from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { companies, payslips, uploadBatches, users } from '../db/schema.ts';
import { hashPassword, normalizeCompanyCode, normalizeEmail } from '../lib/security.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';

const router = Router();
router.use(requireAuth, requireRole('super_admin'));

const createCompanySchema = z.object({
  name: z.string().min(2).max(160),
  code: z.string().min(2).max(24),
  contactEmail: z.string().email().max(200).optional().or(z.literal('')),
  initialAdminName: z.string().min(2).max(120).optional().or(z.literal('')),
  initialAdminEmail: z.string().email().max(200).optional().or(z.literal('')),
  initialAdminPassword: z.string().min(8).max(200).optional().or(z.literal('')),
});

const updateCompanySchema = z.object({
  name: z.string().min(2).max(160).optional(),
  contactEmail: z.string().email().max(200).optional().or(z.literal('')),
  isActive: z.boolean().optional(),
});

const createCompanyAdminSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.string().email().max(200),
  password: z.string().min(8).max(200),
});

const updateAdminSchema = z.object({
  fullName: z.string().min(2).max(120).optional(),
  isActive: z.boolean().optional(),
  newPassword: z.string().min(8).max(200).optional(),
});

function getPgErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as { code?: string; cause?: { code?: string } };
  return e.code ?? e.cause?.code;
}

function parseNumericId(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

router.get('/overview', async (_req, res) => {
  try {
    const [companyStats] = await db
      .select({
        totalCompanies: sql<number>`count(*)::int`,
        activeCompanies: sql<number>`count(*) filter (where ${companies.isActive} = true)::int`,
      })
      .from(companies);

    const [employeeStats] = await db
      .select({
        totalEmployees: sql<number>`count(*)::int`,
      })
      .from(users)
      .where(eq(users.role, 'employee'));

    const [payslipStats] = await db
      .select({
        totalPayslips: sql<number>`count(*)::int`,
      })
      .from(payslips);

    const [batchStats] = await db
      .select({
        totalBatches: sql<number>`count(*)::int`,
      })
      .from(uploadBatches);

    const recentBatches = await db
      .select({
        id: uploadBatches.id,
        companyId: uploadBatches.companyId,
        companyName: companies.name,
        companyCode: companies.code,
        originalFilename: uploadBatches.originalFilename,
        payslipMonth: uploadBatches.payslipMonth,
        financialYear: uploadBatches.financialYear,
        status: uploadBatches.status,
        totalFiles: uploadBatches.totalFiles,
        publishedCount: uploadBatches.publishedCount,
        isDemo: uploadBatches.isDemo,
        createdAt: uploadBatches.createdAt,
        publishedAt: uploadBatches.publishedAt,
      })
      .from(uploadBatches)
      .innerJoin(companies, eq(uploadBatches.companyId, companies.id))
      .orderBy(desc(uploadBatches.createdAt))
      .limit(12);

    res.json({
      totalCompanies: companyStats?.totalCompanies ?? 0,
      activeCompanies: companyStats?.activeCompanies ?? 0,
      totalEmployees: employeeStats?.totalEmployees ?? 0,
      totalPayslips: payslipStats?.totalPayslips ?? 0,
      totalBatches: batchStats?.totalBatches ?? 0,
      recentBatches,
    });
  } catch (error) {
    console.error('Super Admin overview error:', error);
    res.status(500).json({ error: 'Failed to load platform overview.' });
  }
});

router.get('/companies', async (_req, res) => {
  try {
    const companyRows = await db.select().from(companies).orderBy(desc(companies.createdAt));

    const userCounts = await db
      .select({
        companyId: users.companyId,
        employeeCount: sql<number>`count(*) filter (where ${users.role} = 'employee')::int`,
        adminCount: sql<number>`count(*) filter (where ${users.role} = 'company_admin')::int`,
      })
      .from(users)
      .where(sql`${users.companyId} is not null`)
      .groupBy(users.companyId);

    const payslipCounts = await db
      .select({
        companyId: payslips.companyId,
        payslipCount: sql<number>`count(*)::int`,
      })
      .from(payslips)
      .groupBy(payslips.companyId);

    const batchCounts = await db
      .select({
        companyId: uploadBatches.companyId,
        batchCount: sql<number>`count(*)::int`,
      })
      .from(uploadBatches)
      .groupBy(uploadBatches.companyId);

    const userMap = new Map(userCounts.map((r) => [r.companyId, r]));
    const slipMap = new Map(payslipCounts.map((r) => [r.companyId, r.payslipCount]));
    const batchMap = new Map(batchCounts.map((r) => [r.companyId, r.batchCount]));

    const result = companyRows.map((c) => ({
      id: c.id,
      name: c.name,
      code: c.code,
      contactEmail: c.contactEmail,
      isActive: c.isActive,
      isDemo: c.isDemo,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      employeeCount: userMap.get(c.id)?.employeeCount ?? 0,
      adminCount: userMap.get(c.id)?.adminCount ?? 0,
      payslipCount: slipMap.get(c.id) ?? 0,
      batchCount: batchMap.get(c.id) ?? 0,
    }));

    res.json({ companies: result });
  } catch (error) {
    console.error('Failed to list companies:', error);
    res.status(500).json({ error: 'Failed to load companies.' });
  }
});

router.post('/companies', async (req, res) => {
  const parsed = createCompanySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid company name and company code.' });
    return;
  }

  const code = normalizeCompanyCode(parsed.data.code);
  if (code.length < 2) {
    res.status(400).json({ error: 'Company code must contain at least 2 letters or numbers.' });
    return;
  }

  const hasInitialAdmin =
    Boolean(parsed.data.initialAdminEmail) ||
    Boolean(parsed.data.initialAdminPassword) ||
    Boolean(parsed.data.initialAdminName);

  if (hasInitialAdmin) {
    if (
      !parsed.data.initialAdminName ||
      !parsed.data.initialAdminEmail ||
      !parsed.data.initialAdminPassword
    ) {
      res.status(400).json({
        error: 'To create an initial company admin, provide name, email, and a password (min 8 chars).',
      });
      return;
    }
  }

  try {
    const result = await db.transaction(async (tx) => {
      const [company] = await tx
        .insert(companies)
        .values({
          name: parsed.data.name.trim(),
          code,
          contactEmail: parsed.data.contactEmail ? normalizeEmail(parsed.data.contactEmail) : null,
          isActive: true,
        })
        .returning();

      if (hasInitialAdmin && parsed.data.initialAdminEmail && parsed.data.initialAdminPassword) {
        await tx.insert(users).values({
          uid: `local:cadmin:${crypto.randomUUID()}`,
          role: 'company_admin',
          companyId: company!.id,
          email: normalizeEmail(parsed.data.initialAdminEmail),
          fullName: parsed.data.initialAdminName!.trim(),
          passwordHash: hashPassword(parsed.data.initialAdminPassword),
          isActive: true,
        });
      }

      return company!;
    });

    res.status(201).json({ company: result });
  } catch (error) {
    if (getPgErrorCode(error) === '23505') {
      res.status(409).json({
        error: 'A company with that code or an admin with that email already exists.',
      });
      return;
    }
    console.error('Create company error:', error);
    res.status(500).json({ error: 'Failed to create company.' });
  }
});

router.patch('/companies/:companyId', async (req, res) => {
  const companyId = parseNumericId(String(req.params.companyId));
  if (!companyId) {
    res.status(400).json({ error: 'Invalid company ID.' });
    return;
  }

  const parsed = updateCompanySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid company update details.' });
    return;
  }

  try {
    const updatePayload: Partial<typeof companies.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (parsed.data.name !== undefined) {
      updatePayload.name = parsed.data.name.trim();
    }
    if (parsed.data.contactEmail !== undefined) {
      updatePayload.contactEmail = parsed.data.contactEmail
        ? normalizeEmail(parsed.data.contactEmail)
        : null;
    }
    if (parsed.data.isActive !== undefined) {
      updatePayload.isActive = parsed.data.isActive;
    }

    const [updated] = await db
      .update(companies)
      .set(updatePayload)
      .where(eq(companies.id, companyId))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }

    res.json({ company: updated });
  } catch (error) {
    console.error('Update company error:', error);
    res.status(500).json({ error: 'Failed to update company.' });
  }
});

router.get('/companies/:companyId/admins', async (req, res) => {
  const companyId = parseNumericId(String(req.params.companyId));
  if (!companyId) {
    res.status(400).json({ error: 'Invalid company ID.' });
    return;
  }

  try {
    const admins = await db
      .select({
        id: users.id,
        fullName: users.fullName,
        email: users.email,
        loginId: users.loginId,
        isActive: users.isActive,
        isDemo: users.isDemo,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(and(eq(users.companyId, companyId), eq(users.role, 'company_admin')))
      .orderBy(desc(users.createdAt));

    res.json({ admins });
  } catch (error) {
    console.error('List company admins error:', error);
    res.status(500).json({ error: 'Failed to load company administrators.' });
  }
});

router.post('/companies/:companyId/admins', async (req, res) => {
  const companyId = parseNumericId(String(req.params.companyId));
  if (!companyId) {
    res.status(400).json({ error: 'Invalid company ID.' });
    return;
  }

  const parsed = createCompanyAdminSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Provide administrator name, valid email, and password (minimum 8 characters).',
    });
    return;
  }

  try {
    const [company] = await db
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.id, companyId))
      .limit(1);

    if (!company) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }

    const [created] = await db
      .insert(users)
      .values({
        uid: `local:cadmin:${crypto.randomUUID()}`,
        role: 'company_admin',
        companyId,
        email: normalizeEmail(parsed.data.email),
        fullName: parsed.data.fullName.trim(),
        passwordHash: hashPassword(parsed.data.password),
        isActive: true,
      })
      .returning({
        id: users.id,
        fullName: users.fullName,
        email: users.email,
        loginId: users.loginId,
        isActive: users.isActive,
        isDemo: users.isDemo,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      });

    res.status(201).json({ admin: created });
  } catch (error) {
    if (getPgErrorCode(error) === '23505') {
      res.status(409).json({ error: 'An account with this email address already exists.' });
      return;
    }
    console.error('Create company admin error:', error);
    res.status(500).json({ error: 'Failed to create company administrator.' });
  }
});

router.patch('/companies/:companyId/admins/:adminId', async (req, res) => {
  const companyId = parseNumericId(String(req.params.companyId));
  const adminId = parseNumericId(String(req.params.adminId));
  if (!companyId || !adminId) {
    res.status(400).json({ error: 'Invalid company or administrator ID.' });
    return;
  }

  const parsed = updateAdminSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid administrator update details.' });
    return;
  }

  try {
    const updatePayload: Partial<typeof users.$inferInsert> = {};
    if (parsed.data.fullName !== undefined) {
      updatePayload.fullName = parsed.data.fullName.trim();
    }
    if (parsed.data.isActive !== undefined) {
      updatePayload.isActive = parsed.data.isActive;
    }
    if (parsed.data.newPassword) {
      updatePayload.passwordHash = hashPassword(parsed.data.newPassword);
    }

    const [updated] = await db
      .update(users)
      .set(updatePayload)
      .where(
        and(
          eq(users.id, adminId),
          eq(users.companyId, companyId),
          eq(users.role, 'company_admin'),
        ),
      )
      .returning({
        id: users.id,
        fullName: users.fullName,
        email: users.email,
        loginId: users.loginId,
        isActive: users.isActive,
        isDemo: users.isDemo,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      });

    if (!updated) {
      res.status(404).json({ error: 'Company administrator not found.' });
      return;
    }

    res.json({ admin: updated });
  } catch (error) {
    console.error('Update company admin error:', error);
    res.status(500).json({ error: 'Failed to update company administrator.' });
  }
});

export default router;
