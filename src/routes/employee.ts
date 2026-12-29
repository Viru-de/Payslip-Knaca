import { Router } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { payslips } from '../db/schema.ts';
import { sanitizeDownloadFilename } from '../lib/security.ts';
import { readPrivateFile } from '../lib/storage.ts';
import { requireAuth, requireRole, type AuthRequest } from '../middleware/auth.ts';

const router = Router();
router.use(requireAuth, requireRole('employee'));

function parseNumericId(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// List ONLY this employee's published payslips within their company
router.get('/payslips', async (req: AuthRequest, res) => {
  try {
    const companyId = req.authUser!.companyId!;
    const employeeUserId = req.authUser!.id;
    const fy = typeof req.query.financialYear === 'string' ? req.query.financialYear.trim() : '';
    const monthNum = req.query.month ? Number(req.query.month) : 0;

    const conditions = [
      eq(payslips.companyId, companyId),
      eq(payslips.employeeUserId, employeeUserId),
    ];
    if (fy && /^\d{4}-\d{2}$/.test(fy)) {
      conditions.push(eq(payslips.financialYear, fy));
    }
    if (Number.isInteger(monthNum) && monthNum >= 1 && monthNum <= 12) {
      conditions.push(eq(payslips.payslipMonth, monthNum));
    }

    const rows = await db
      .select({
        id: payslips.id,
        companyId: payslips.companyId,
        employeeUserId: payslips.employeeUserId,
        payslipMonth: payslips.payslipMonth,
        financialYear: payslips.financialYear,
        originalFilename: payslips.originalFilename,
        fileSizeBytes: payslips.fileSizeBytes,
        version: payslips.version,
        downloadCount: payslips.downloadCount,
        isDemo: payslips.isDemo,
        publishedAt: payslips.publishedAt,
        updatedAt: payslips.updatedAt,
      })
      .from(payslips)
      .where(and(...conditions))
      .orderBy(desc(payslips.financialYear), desc(payslips.payslipMonth));

    const fyRows = await db
      .selectDistinct({ financialYear: payslips.financialYear })
      .from(payslips)
      .where(and(eq(payslips.companyId, companyId), eq(payslips.employeeUserId, employeeUserId)))
      .orderBy(desc(payslips.financialYear));

    res.json({
      payslips: rows,
      financialYears: fyRows.map((r) => r.financialYear),
    });
  } catch (error) {
    console.error('Employee payslips list error:', error);
    res.status(500).json({ error: 'Failed to load your payslips.' });
  }
});

// Download or preview individual PDF strictly owned by authenticated employee
router.get('/payslips/:payslipId/download', async (req: AuthRequest, res) => {
  const payslipId = parseNumericId(String(req.params.payslipId));
  if (!payslipId) {
    res.status(400).json({ error: 'Invalid payslip ID.' });
    return;
  }

  try {
    const companyId = req.authUser!.companyId!;
    const employeeUserId = req.authUser!.id;
    const inline = req.query.mode === 'inline';

    const [slip] = await db
      .select()
      .from(payslips)
      .where(
        and(
          eq(payslips.id, payslipId),
          eq(payslips.companyId, companyId),
          eq(payslips.employeeUserId, employeeUserId),
        ),
      )
      .limit(1);

    if (!slip) {
      res.status(404).json({ error: 'Payslip not found or access denied.' });
      return;
    }

    const pdfBuffer = await readPrivateFile(slip.storageKey);

    if (!inline) {
      await db
        .update(payslips)
        .set({ downloadCount: sql`${payslips.downloadCount} + 1` })
        .where(eq(payslips.id, slip.id));
    }

    const empCode = req.authUser!.employeeCode ?? 'EMP';
    const safeName = sanitizeDownloadFilename(
      `${empCode}_${slip.financialYear}_M${String(slip.payslipMonth).padStart(2, '0')}.pdf`,
    );

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${safeName}"`,
    );
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(pdfBuffer);
  } catch (error) {
    console.error('Employee PDF download error:', error);
    res.status(500).json({ error: 'Unable to retrieve your payslip PDF right now.' });
  }
});

export default router;
