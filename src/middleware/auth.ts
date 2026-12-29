import type { NextFunction, Request, Response } from 'express';
import { and, eq, gt } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { companies, sessions, users } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { hashToken, normalizeEmail } from '../lib/security.ts';

export type PortalRole = 'super_admin' | 'company_admin' | 'employee';

export interface AuthenticatedPortalUser {
  id: number;
  uid: string;
  role: PortalRole;
  companyId: number | null;
  companyName: string | null;
  companyCode: string | null;
  email: string | null;
  loginId: string | null;
  employeeCode: string | null;
  fullName: string;
  department: string | null;
  designation: string | null;
  mustChangePassword: boolean;
  isDemo: boolean;
  authMethod: 'session' | 'firebase';
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedPortalUser;
  sessionTokenHash?: string;
}

const DEFAULT_SUPER_ADMIN_EMAIL = 'viru.patel513@gmail.com';

export function getConfiguredSuperAdminEmail(): string {
  const fromEnv = process.env['KNACA_SUPER_ADMIN_EMAIL']?.trim();
  return normalizeEmail(fromEnv || DEFAULT_SUPER_ADMIN_EMAIL);
}

async function resolveUserRecord(userRow: typeof users.$inferSelect, authMethod: 'session' | 'firebase'): Promise<AuthenticatedPortalUser | null> {
  if (!userRow.isActive) return null;

  let companyName: string | null = null;
  let companyCode: string | null = null;

  if (userRow.role !== 'super_admin') {
    if (!userRow.companyId) return null;
    const [company] = await db
      .select({
        id: companies.id,
        name: companies.name,
        code: companies.code,
        isActive: companies.isActive,
      })
      .from(companies)
      .where(eq(companies.id, userRow.companyId))
      .limit(1);
    if (!company || !company.isActive) return null;
    companyName = company.name;
    companyCode = company.code;
  }

  return {
    id: userRow.id,
    uid: userRow.uid,
    role: userRow.role as PortalRole,
    companyId: userRow.companyId,
    companyName,
    companyCode,
    email: userRow.email,
    loginId: userRow.loginId,
    employeeCode: userRow.employeeCode,
    fullName: userRow.fullName,
    department: userRow.department,
    designation: userRow.designation,
    mustChangePassword: userRow.mustChangePassword,
    isDemo: userRow.isDemo,
    authMethod,
  };
}

export async function resolveOrCreateFirebaseUser(decoded: {
  uid: string;
  email?: string;
  name?: string;
}): Promise<AuthenticatedPortalUser | null> {
  const email = decoded.email ? normalizeEmail(decoded.email) : '';
  if (!email) return null;

  // 1. Existing user mapped by Firebase UID
  const [byUid] = await db
    .select()
    .from(users)
    .where(eq(users.uid, decoded.uid))
    .limit(1);
  if (byUid) {
    return resolveUserRecord(byUid, 'firebase');
  }

  // 2. Super Admin match by configured email
  if (email === getConfiguredSuperAdminEmail()) {
    const [byEmail] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    if (byEmail) {
      if (byEmail.role !== 'super_admin') return null;
      const [updated] = await db
        .update(users)
        .set({ uid: decoded.uid, lastLoginAt: new Date() })
        .where(eq(users.id, byEmail.id))
        .returning();
      return updated ? resolveUserRecord(updated, 'firebase') : null;
    }

    const [created] = await db
      .insert(users)
      .values({
        uid: decoded.uid,
        role: 'super_admin',
        email,
        fullName: decoded.name?.trim() || 'KNACA Super Admin',
        isActive: true,
        lastLoginAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.email,
        set: { uid: decoded.uid, lastLoginAt: new Date() },
      })
      .returning();
    return created ? resolveUserRecord(created, 'firebase') : null;
  }

  // 3. Company Admin or Employee already pre-registered by email
  const [byEmail] = await db
    .select()
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  if (byEmail) {
    const [updated] = await db
      .update(users)
      .set({ lastLoginAt: new Date() })
      .where(eq(users.id, byEmail.id))
      .returning();
    return updated ? resolveUserRecord(updated, 'firebase') : null;
  }

  return null;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication token missing.' });
    return;
  }

  try {
    // Check server-side session token first
    const tokenHash = hashToken(token);
    const [sessionRow] = await db
      .select({
        sessionId: sessions.id,
        user: users,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())))
      .limit(1);

    if (sessionRow) {
      const portalUser = await resolveUserRecord(sessionRow.user, 'session');
      if (!portalUser) {
        res.status(403).json({ error: 'Your account or company is currently inactive.' });
        return;
      }
      req.authUser = portalUser;
      req.sessionTokenHash = tokenHash;
      next();
      return;
    }

    // Fallback: verify Firebase ID token (for Google Sign-In)
    const decoded = await adminAuth.verifyIdToken(token);
    const portalUser = await resolveOrCreateFirebaseUser({
      uid: decoded.uid,
      email: decoded.email,
      name: decoded.name,
    });
    if (!portalUser) {
      res.status(403).json({
        error: 'This Google account is not registered or active in the KNACA portal.',
      });
      return;
    }
    req.authUser = portalUser;
    next();
  } catch (error) {
    console.error('Auth verification error:', error);
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
  }
};

export const requireRole = (...roles: PortalRole[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.authUser.role)) {
      res.status(403).json({ error: 'You do not have permission to access this resource.' });
      return;
    }
    if (req.authUser.role !== 'super_admin' && !req.authUser.companyId) {
      res.status(403).json({ error: 'Account is not linked to an active company.' });
      return;
    }
    next();
  };
};
