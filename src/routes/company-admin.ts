import { Router } from 'express';
import crypto from 'node:crypto';
import multer from 'multer';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { batchItems, payslipHistory, payslips, uploadBatches, users } from '../db/schema.ts';
import {
  generateEmployeeTemplateXlsx,
  parseCsvEmployees,
  parseXlsxEmployees,
} from '../lib/import-parser.ts';
import {
  hashPassword,
  normalizeEmail,
  normalizeEmployeeCode,
  sanitizeDownloadFilename,
} from '../lib/security.ts';
import { deletePrivateFile, movePrivateFile, readPrivateFile } from '../lib/storage.ts';
import { processPayslipZip } from '../lib/zip-processor.ts';
import { requireAuth, requireRole, type AuthRequest } from '../middleware/auth.ts';

const router = Router();
router.use(requireAuth, requireRole('company_admin'));

const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const zipUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

const createEmployeeSchema = z.object({
  employeeCode: z.string().min(1).max(48),
  fullName: z.string().min(2).max(120),
  email: z.string().email().max(200).optional().or(z.literal('')),
  department: z.string().max(100).optional().or(z.literal('')),
  designation: z.string().max(100).optional().or(z.literal('')),
  password: z.string().min(8).max(200),
});

const updateEmployeeSchema = z.object({
  fullName: z.string().min(2).max(120).optional(),
  email: z.string().email().max(200).optional().or(z.literal('')),
  department: z.string().max(100).optional().or(z.literal('')),
  designation: z.string().max(100).optional().or(z.literal('')),
  isActive: z.boolean().optional(),
  newPassword: z.string().min(8).max(200).optional(),
});

const batchUploadMetaSchema = z.object({
  payslipMonth: z.coerce.number().int().min(1).max(12),
  financialYear: z.string().regex(/^\d{4}-\d{2}$/, 'Use format YYYY-YY (e.g. 2026-27).'),
});

const publishBatchSchema = z.object({
  replaceItemIds: z.array(z.number().int().positive()).optional(),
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

function requireCompanyId(req: AuthRequest): number {
  return req.authUser!.companyId!;
}

// Overview KPIs
router.get('/overview', async (req: AuthRequest, res) => {
  try {
    const companyId = requireCompanyId(req);

    const [empStats] = await db
      .select({
        totalEmployees: sql<number>`count(*)::int`,
        activeEmployees: sql<number>`count(*) filter (where ${users.isActive} = true)::int`,
      })
      .from(users)
      .where(and(eq(users.companyId, companyId), eq(users.role, 'employee')));

    const [slipStats] = await db
      .select({
        totalPayslips: sql<number>`count(*)::int`,
      })
      .from(payslips)
      .where(eq(payslips.companyId, companyId));

    const [batchStats] = await db
      .select({
        totalBatches: sql<number>`count(*)::int`,
      })
      .from(uploadBatches)
      .where(eq(uploadBatches.companyId, companyId));

    const [latest] = await db
      .select({
        month: payslips.payslipMonth,
        financialYear: payslips.financialYear,
      })
      .from(payslips)
      .where(eq(payslips.companyId, companyId))
      .orderBy(desc(payslips.financialYear), desc(payslips.payslipMonth))
      .limit(1);

    res.json({
      totalEmployees: empStats?.totalEmployees ?? 0,
      activeEmployees: empStats?.activeEmployees ?? 0,
      totalPayslips: slipStats?.totalPayslips ?? 0,
      totalBatches: batchStats?.totalBatches ?? 0,
      latestPeriod: latest ?? null,
    });
  } catch (error) {
    console.error('Company overview error:', error);
    res.status(500).json({ error: 'Failed to load company dashboard overview.' });
  }
});

// Employees list
router.get('/employees', async (req: AuthRequest, res) => {
  try {
    const companyId = requireCompanyId(req);
    const empRows = await db
      .select({
        id: users.id,
        employeeCode: users.employeeCode,
        fullName: users.fullName,
        email: users.email,
        department: users.department,
        designation: users.designation,
        isActive: users.isActive,
        isDemo: users.isDemo,
        mustChangePassword: users.mustChangePassword,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(and(eq(users.companyId, companyId), eq(users.role, 'employee')))
      .orderBy(users.employeeCode);

    const slipCounts = await db
      .select({
        employeeUserId: payslips.employeeUserId,
        count: sql<number>`count(*)::int`,
      })
      .from(payslips)
      .where(eq(payslips.companyId, companyId))
      .groupBy(payslips.employeeUserId);

    const countMap = new Map(slipCounts.map((s) => [s.employeeUserId, s.count]));
    res.json({
      employees: empRows.map((e) => ({
        ...e,
        payslipCount: countMap.get(e.id) ?? 0,
      })),
    });
  } catch (error) {
    console.error('List employees error:', error);
    res.status(500).json({ error: 'Failed to load employees.' });
  }
});

// Create employee manually
router.post('/employees', async (req: AuthRequest, res) => {
  const parsed = createEmployeeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Provide Employee ID, full name, and a password of at least 8 characters.',
    });
    return;
  }

  try {
    const companyId = requireCompanyId(req);
    const employeeCode = normalizeEmployeeCode(parsed.data.employeeCode);
    if (!employeeCode) {
      res.status(400).json({ error: 'Employee ID is required.' });
      return;
    }

    const [created] = await db
      .insert(users)
      .values({
        uid: `local:emp:${companyId}:${crypto.randomUUID()}`,
        role: 'employee',
        companyId,
        employeeCode,
        fullName: parsed.data.fullName.trim(),
        email: parsed.data.email ? normalizeEmail(parsed.data.email) : null,
        department: parsed.data.department?.trim() || null,
        designation: parsed.data.designation?.trim() || null,
        passwordHash: hashPassword(parsed.data.password),
        mustChangePassword: true,
        isActive: true,
      })
      .returning({
        id: users.id,
        employeeCode: users.employeeCode,
        fullName: users.fullName,
        email: users.email,
        department: users.department,
        designation: users.designation,
        isActive: users.isActive,
        mustChangePassword: users.mustChangePassword,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      });

    res.status(201).json({ employee: { ...created!, payslipCount: 0 } });
  } catch (error) {
    if (getPgErrorCode(error) === '23505') {
      res.status(409).json({
        error: 'An employee with this Employee ID (or email address) already exists.',
      });
      return;
    }
    console.error('Create employee error:', error);
    res.status(500).json({ error: 'Failed to add employee.' });
  }
});

// Update employee
router.patch('/employees/:employeeId', async (req: AuthRequest, res) => {
  const employeeId = parseNumericId(String(req.params.employeeId));
  if (!employeeId) {
    res.status(400).json({ error: 'Invalid employee ID.' });
    return;
  }

  const parsed = updateEmployeeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid employee update data.' });
    return;
  }

  try {
    const companyId = requireCompanyId(req);
    const updatePayload: Partial<typeof users.$inferInsert> = {};
    if (parsed.data.fullName !== undefined) updatePayload.fullName = parsed.data.fullName.trim();
    if (parsed.data.email !== undefined) {
      updatePayload.email = parsed.data.email ? normalizeEmail(parsed.data.email) : null;
    }
    if (parsed.data.department !== undefined) {
      updatePayload.department = parsed.data.department.trim() || null;
    }
    if (parsed.data.designation !== undefined) {
      updatePayload.designation = parsed.data.designation.trim() || null;
    }
    if (parsed.data.isActive !== undefined) {
      updatePayload.isActive = parsed.data.isActive;
    }
    if (parsed.data.newPassword) {
      updatePayload.passwordHash = hashPassword(parsed.data.newPassword);
      updatePayload.mustChangePassword = true;
    }

    const [updated] = await db
      .update(users)
      .set(updatePayload)
      .where(
        and(eq(users.id, employeeId), eq(users.companyId, companyId), eq(users.role, 'employee')),
      )
      .returning({
        id: users.id,
        employeeCode: users.employeeCode,
        fullName: users.fullName,
        email: users.email,
        department: users.department,
        designation: users.designation,
        isActive: users.isActive,
        mustChangePassword: users.mustChangePassword,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      });

    if (!updated) {
      res.status(404).json({ error: 'Employee not found in this company.' });
      return;
    }

    res.json({ employee: updated });
  } catch (error) {
    if (getPgErrorCode(error) === '23505') {
      res.status(409).json({ error: 'That email address is already in use.' });
      return;
    }
    console.error('Update employee error:', error);
    res.status(500).json({ error: 'Failed to update employee.' });
  }
});

// Download Excel import template
router.get('/employees/template', async (_req, res) => {
  try {
    const buffer = await generateEmployeeTemplateXlsx();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', 'attachment; filename="KNACA_Employee_Import_Template.xlsx"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  } catch (error) {
    console.error('Template generation error:', error);
    res.status(500).json({ error: 'Failed to generate Excel template.' });
  }
});

// Bulk import employees via Excel (.xlsx) or CSV
router.post('/employees/import', importUpload.single('file'), async (req: AuthRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please select an Excel (.xlsx) or CSV (.csv) file to upload.' });
    return;
  }

  const companyId = requireCompanyId(req);
  const fileName = req.file.originalname.toLowerCase();
  const defaultPassword =
    typeof req.body?.defaultPassword === 'string' ? req.body.defaultPassword.trim() : '';

  if (defaultPassword && defaultPassword.length < 8) {
    res.status(400).json({ error: 'Default password must be at least 8 characters.' });
    return;
  }

  try {
    let rows;
    if (fileName.endsWith('.csv')) {
      rows = parseCsvEmployees(req.file.buffer);
    } else if (fileName.endsWith('.xlsx')) {
      rows = await parseXlsxEmployees(req.file.buffer);
    } else {
      res.status(400).json({ error: 'Only .xlsx and .csv files are supported.' });
      return;
    }

    if (rows.length === 0) {
      res.status(400).json({ error: 'No employee rows were found in the uploaded file.' });
      return;
    }
    if (rows.length > 2000) {
      res.status(400).json({ error: 'Maximum 2,000 employees per import file.' });
      return;
    }

    const existingEmployees = await db
      .select({ id: users.id, employeeCode: users.employeeCode })
      .from(users)
      .where(and(eq(users.companyId, companyId), eq(users.role, 'employee')));

    const existingByCode = new Map(
      existingEmployees
        .filter((e): e is { id: number; employeeCode: string } => Boolean(e.employeeCode))
        .map((e) => [e.employeeCode.toUpperCase(), e.id]),
    );

    const seenInFile = new Set<string>();
    const results: {
      added: number;
      skipped: number;
      errors: Array<{ rowNumber: number; employeeCode: string; reason: string }>;
    } = { added: 0, skipped: 0, errors: [] };

    for (const row of rows) {
      const code = normalizeEmployeeCode(row.employeeCode);
      const name = row.fullName.trim();
      const rowPassword = row.password?.trim() || defaultPassword;

      if (!code || !name) {
        results.errors.push({
          rowNumber: row.rowNumber,
          employeeCode: code || '—',
          reason: 'Missing Employee ID or Full Name.',
        });
        continue;
      }

      if (seenInFile.has(code)) {
        results.errors.push({
          rowNumber: row.rowNumber,
          employeeCode: code,
          reason: 'Duplicate Employee ID in this upload file.',
        });
        continue;
      }
      seenInFile.add(code);

      if (existingByCode.has(code)) {
        results.skipped += 1;
        continue;
      }

      if (!rowPassword || rowPassword.length < 8) {
        results.errors.push({
          rowNumber: row.rowNumber,
          employeeCode: code,
          reason: 'Missing password (or shorter than 8 characters). Set a default password or fill the Password column.',
        });
        continue;
      }

      let email: string | null = null;
      if (row.email) {
        const emailParsed = z.string().email().safeParse(row.email.trim());
        if (!emailParsed.success) {
          results.errors.push({
            rowNumber: row.rowNumber,
            employeeCode: code,
            reason: `Invalid email address "${row.email}".`,
          });
          continue;
        }
        email = normalizeEmail(emailParsed.data);
      }

      try {
        await db.insert(users).values({
          uid: `local:emp:${companyId}:${crypto.randomUUID()}`,
          role: 'employee',
          companyId,
          employeeCode: code,
          fullName: name,
          email,
          department: row.department?.trim() || null,
          designation: row.designation?.trim() || null,
          passwordHash: hashPassword(rowPassword),
          mustChangePassword: true,
          isActive: true,
        });
        existingByCode.set(code, -1);
        results.added += 1;
      } catch (err) {
        if (getPgErrorCode(err) === '23505') {
          results.errors.push({
            rowNumber: row.rowNumber,
            employeeCode: code,
            reason: 'Employee ID or email address is already registered.',
          });
        } else {
          results.errors.push({
            rowNumber: row.rowNumber,
            employeeCode: code,
            reason: 'Could not save employee row.',
          });
        }
      }
    }

    res.json({
      totalRows: rows.length,
      ...results,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to parse import file.';
    console.error('Employee import error:', error);
    res.status(400).json({ error: msg });
  }
});

// Upload ZIP file for staging & matching
router.post('/batches/upload-zip', zipUpload.single('file'), async (req: AuthRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please select a ZIP file containing PDF payslips.' });
    return;
  }

  if (!req.file.originalname.toLowerCase().endsWith('.zip')) {
    res.status(400).json({ error: 'Only .zip archives are accepted for bulk upload.' });
    return;
  }

  const parsedMeta = batchUploadMetaSchema.safeParse({
    payslipMonth: req.body?.payslipMonth,
    financialYear: req.body?.financialYear,
  });
  if (!parsedMeta.success) {
    res.status(400).json({ error: 'Select a valid payslip month and financial year (e.g. 2026-27).' });
    return;
  }

  const companyId = requireCompanyId(req);
  const { payslipMonth, financialYear } = parsedMeta.data;

  try {
    const empRows = await db
      .select({
        id: users.id,
        employeeCode: users.employeeCode,
        fullName: users.fullName,
      })
      .from(users)
      .where(and(eq(users.companyId, companyId), eq(users.role, 'employee')));

    const companyEmployees = empRows.filter(
      (e): e is { id: number; employeeCode: string; fullName: string } => Boolean(e.employeeCode),
    );

    const existingSlips = await db
      .select({ employeeUserId: payslips.employeeUserId })
      .from(payslips)
      .where(
        and(
          eq(payslips.companyId, companyId),
          eq(payslips.financialYear, financialYear),
          eq(payslips.payslipMonth, payslipMonth),
        ),
      );
    const existingEmployeeIds = new Set(existingSlips.map((s) => s.employeeUserId));

    const stagedItems = await processPayslipZip({
      zipBuffer: req.file.buffer,
      companyId,
      employees: companyEmployees,
      existingEmployeeIdsForPeriod: existingEmployeeIds,
    });

    const matchedCount = stagedItems.filter((i) => i.matchStatus === 'matched').length;
    const duplicateCount = stagedItems.filter(
      (i) => i.matchStatus === 'duplicate_existing' || i.matchStatus === 'duplicate_in_zip',
    ).length;
    const unmatchedCount = stagedItems.filter((i) => i.matchStatus === 'missing_employee').length;
    const invalidCount = stagedItems.filter((i) => i.matchStatus === 'invalid_pdf').length;

    const batch = await db.transaction(async (tx) => {
      const [createdBatch] = await tx
        .insert(uploadBatches)
        .values({
          companyId,
          uploadedByUserId: req.authUser!.id,
          originalFilename: req.file!.originalname.slice(0, 180),
          payslipMonth,
          financialYear,
          status: 'staged',
          totalFiles: stagedItems.length,
          matchedCount,
          duplicateCount,
          unmatchedCount,
          invalidCount,
          publishedCount: 0,
        })
        .returning();

      if (stagedItems.length > 0) {
        await tx.insert(batchItems).values(
          stagedItems.map((item) => ({
            batchId: createdBatch!.id,
            companyId,
            originalEntryName: item.originalEntryName,
            detectedEmployeeCode: item.detectedEmployeeCode,
            matchedEmployeeId: item.matchedEmployeeId,
            matchStatus: item.matchStatus,
            errorReason: item.errorReason,
            storageKey: item.storageKey,
            fileSizeBytes: item.fileSizeBytes,
            fileSha256: item.fileSha256,
            replaceExisting: item.replaceExisting,
            published: false,
          })),
        );
      }

      return createdBatch!;
    });

    res.status(201).json({ batch });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to process ZIP archive.';
    console.error('ZIP upload processing error:', error);
    res.status(400).json({ error: msg });
  }
});

// List upload batches for this company
router.get('/batches', async (req: AuthRequest, res) => {
  try {
    const companyId = requireCompanyId(req);
    const rows = await db
      .select({
        id: uploadBatches.id,
        originalFilename: uploadBatches.originalFilename,
        payslipMonth: uploadBatches.payslipMonth,
        financialYear: uploadBatches.financialYear,
        status: uploadBatches.status,
        totalFiles: uploadBatches.totalFiles,
        matchedCount: uploadBatches.matchedCount,
        duplicateCount: uploadBatches.duplicateCount,
        unmatchedCount: uploadBatches.unmatchedCount,
        invalidCount: uploadBatches.invalidCount,
        publishedCount: uploadBatches.publishedCount,
        isDemo: uploadBatches.isDemo,
        createdAt: uploadBatches.createdAt,
        publishedAt: uploadBatches.publishedAt,
        uploadedByName: users.fullName,
      })
      .from(uploadBatches)
      .leftJoin(users, eq(uploadBatches.uploadedByUserId, users.id))
      .where(eq(uploadBatches.companyId, companyId))
      .orderBy(desc(uploadBatches.createdAt));

    res.json({ batches: rows });
  } catch (error) {
    console.error('List batches error:', error);
    res.status(500).json({ error: 'Failed to load upload history.' });
  }
});

// Get batch detail and extracted items
router.get('/batches/:batchId', async (req: AuthRequest, res) => {
  const batchId = parseNumericId(String(req.params.batchId));
  if (!batchId) {
    res.status(400).json({ error: 'Invalid batch ID.' });
    return;
  }

  try {
    const companyId = requireCompanyId(req);
    const [batch] = await db
      .select({
        id: uploadBatches.id,
        originalFilename: uploadBatches.originalFilename,
        payslipMonth: uploadBatches.payslipMonth,
        financialYear: uploadBatches.financialYear,
        status: uploadBatches.status,
        totalFiles: uploadBatches.totalFiles,
        matchedCount: uploadBatches.matchedCount,
        duplicateCount: uploadBatches.duplicateCount,
        unmatchedCount: uploadBatches.unmatchedCount,
        invalidCount: uploadBatches.invalidCount,
        publishedCount: uploadBatches.publishedCount,
        createdAt: uploadBatches.createdAt,
        publishedAt: uploadBatches.publishedAt,
        uploadedByName: users.fullName,
      })
      .from(uploadBatches)
      .leftJoin(users, eq(uploadBatches.uploadedByUserId, users.id))
      .where(and(eq(uploadBatches.id, batchId), eq(uploadBatches.companyId, companyId)))
      .limit(1);

    if (!batch) {
      res.status(404).json({ error: 'Upload batch not found.' });
      return;
    }

    const items = await db
      .select({
        id: batchItems.id,
        batchId: batchItems.batchId,
        originalEntryName: batchItems.originalEntryName,
        detectedEmployeeCode: batchItems.detectedEmployeeCode,
        matchedEmployeeId: batchItems.matchedEmployeeId,
        matchedEmployeeName: users.fullName,
        matchedEmployeeCode: users.employeeCode,
        matchStatus: batchItems.matchStatus,
        errorReason: batchItems.errorReason,
        fileSizeBytes: batchItems.fileSizeBytes,
        replaceExisting: batchItems.replaceExisting,
        published: batchItems.published,
      })
      .from(batchItems)
      .leftJoin(users, eq(batchItems.matchedEmployeeId, users.id))
      .where(and(eq(batchItems.batchId, batchId), eq(batchItems.companyId, companyId)))
      .orderBy(batchItems.id);

    res.json({ batch, items });
  } catch (error) {
    console.error('Get batch detail error:', error);
    res.status(500).json({ error: 'Failed to load batch details.' });
  }
});

// Publish staged batch payslips
router.post('/batches/:batchId/publish', async (req: AuthRequest, res) => {
  const batchId = parseNumericId(String(req.params.batchId));
  if (!batchId) {
    res.status(400).json({ error: 'Invalid batch ID.' });
    return;
  }

  const parsed = publishBatchSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid publish options.' });
    return;
  }

  const companyId = requireCompanyId(req);
  const replaceIdSet = new Set(parsed.data.replaceItemIds ?? []);

  try {
    const [batch] = await db
      .select()
      .from(uploadBatches)
      .where(and(eq(uploadBatches.id, batchId), eq(uploadBatches.companyId, companyId)))
      .limit(1);

    if (!batch) {
      res.status(404).json({ error: 'Upload batch not found.' });
      return;
    }
    if (batch.status !== 'staged') {
      res.status(409).json({ error: 'This batch has already been published or cancelled.' });
      return;
    }

    const items = await db
      .select()
      .from(batchItems)
      .where(and(eq(batchItems.batchId, batchId), eq(batchItems.companyId, companyId)));

    const itemsToPublish = items.filter((item) => {
      if (!item.matchedEmployeeId || !item.storageKey) return false;
      if (item.matchStatus === 'matched') return true;
      if (item.matchStatus === 'duplicate_existing' && replaceIdSet.has(item.id)) return true;
      return false;
    });

    if (itemsToPublish.length === 0) {
      res.status(400).json({
        error: 'No matched payslips are selected for publishing.',
      });
      return;
    }

    // Move files from staging to permanent private company folder
    const movedKeys = new Map<number, string>();
    const permanentPrefix = `companies/${companyId}/${batch.financialYear}/${String(batch.payslipMonth).padStart(2, '0')}`;
    for (const item of itemsToPublish) {
      const permanentKey = await movePrivateFile(item.storageKey!, permanentPrefix);
      movedKeys.set(item.id, permanentKey);
    }

    // Persist payslips + replacement history atomically
    const publishedCount = await db.transaction(async (tx) => {
      let count = 0;
      const publishedItemIds: number[] = [];

      for (const item of itemsToPublish) {
        const finalKey = movedKeys.get(item.id)!;
        const [existing] = await tx
          .select()
          .from(payslips)
          .where(
            and(
              eq(payslips.companyId, companyId),
              eq(payslips.employeeUserId, item.matchedEmployeeId!),
              eq(payslips.financialYear, batch.financialYear),
              eq(payslips.payslipMonth, batch.payslipMonth),
            ),
          )
          .limit(1);

        if (existing) {
          const nextVersion = existing.version + 1;
          const [updated] = await tx
            .update(payslips)
            .set({
              batchId: batch.id,
              originalFilename: item.originalEntryName,
              storageKey: finalKey,
              fileSizeBytes: item.fileSizeBytes,
              fileSha256: item.fileSha256 ?? '',
              version: nextVersion,
              publishedByUserId: req.authUser!.id,
              updatedAt: new Date(),
            })
            .where(eq(payslips.id, existing.id))
            .returning();

          await tx.insert(payslipHistory).values({
            companyId,
            payslipId: updated!.id,
            employeeUserId: item.matchedEmployeeId!,
            batchId: batch.id,
            action: 'replaced',
            version: nextVersion,
            originalFilename: item.originalEntryName,
            fileSha256: item.fileSha256 ?? '',
            fileSizeBytes: item.fileSizeBytes,
            performedByUserId: req.authUser!.id,
            payslipMonth: batch.payslipMonth,
            financialYear: batch.financialYear,
          });
        } else {
          const [inserted] = await tx
            .insert(payslips)
            .values({
              companyId,
              employeeUserId: item.matchedEmployeeId!,
              batchId: batch.id,
              payslipMonth: batch.payslipMonth,
              financialYear: batch.financialYear,
              originalFilename: item.originalEntryName,
              storageKey: finalKey,
              fileSizeBytes: item.fileSizeBytes,
              fileSha256: item.fileSha256 ?? '',
              version: 1,
              downloadCount: 0,
              publishedByUserId: req.authUser!.id,
              publishedAt: new Date(),
              updatedAt: new Date(),
            })
            .returning();

          await tx.insert(payslipHistory).values({
            companyId,
            payslipId: inserted!.id,
            employeeUserId: item.matchedEmployeeId!,
            batchId: batch.id,
            action: 'published',
            version: 1,
            originalFilename: item.originalEntryName,
            fileSha256: item.fileSha256 ?? '',
            fileSizeBytes: item.fileSizeBytes,
            performedByUserId: req.authUser!.id,
            payslipMonth: batch.payslipMonth,
            financialYear: batch.financialYear,
          });
        }

        publishedItemIds.push(item.id);
        count += 1;
      }

      if (publishedItemIds.length > 0) {
        await tx
          .update(batchItems)
          .set({ published: true, replaceExisting: true })
          .where(inArray(batchItems.id, publishedItemIds));
      }

      await tx
        .update(uploadBatches)
        .set({
          status: 'published',
          publishedCount: count,
          publishedAt: new Date(),
        })
        .where(eq(uploadBatches.id, batchId));

      return count;
    });

    // Clean up any leftover staged PDF files that were NOT published (e.g. skipped duplicates)
    const publishedSet = new Set(itemsToPublish.map((i) => i.id));
    for (const item of items) {
      if (!publishedSet.has(item.id) && item.storageKey) {
        await deletePrivateFile(item.storageKey);
      }
    }

    res.json({ ok: true, publishedCount });
  } catch (error) {
    console.error('Publish batch error:', error);
    res.status(500).json({ error: 'Failed to publish payslips from this batch.' });
  }
});

// Cancel staged batch & delete staged PDFs
router.delete('/batches/:batchId', async (req: AuthRequest, res) => {
  const batchId = parseNumericId(String(req.params.batchId));
  if (!batchId) {
    res.status(400).json({ error: 'Invalid batch ID.' });
    return;
  }

  try {
    const companyId = requireCompanyId(req);
    const [batch] = await db
      .select()
      .from(uploadBatches)
      .where(and(eq(uploadBatches.id, batchId), eq(uploadBatches.companyId, companyId)))
      .limit(1);

    if (!batch) {
      res.status(404).json({ error: 'Upload batch not found.' });
      return;
    }
    if (batch.status !== 'staged') {
      res.status(409).json({ error: 'Only staged (unpublished) batches can be cancelled.' });
      return;
    }

    const items = await db
      .select({ storageKey: batchItems.storageKey })
      .from(batchItems)
      .where(and(eq(batchItems.batchId, batchId), eq(batchItems.companyId, companyId)));

    for (const item of items) {
      if (item.storageKey) {
        await deletePrivateFile(item.storageKey);
      }
    }

    await db
      .update(uploadBatches)
      .set({ status: 'cancelled' })
      .where(and(eq(uploadBatches.id, batchId), eq(uploadBatches.companyId, companyId)));

    res.json({ ok: true });
  } catch (error) {
    console.error('Cancel batch error:', error);
    res.status(500).json({ error: 'Failed to cancel staged batch.' });
  }
});

// List published payslips for this company
router.get('/payslips', async (req: AuthRequest, res) => {
  try {
    const companyId = requireCompanyId(req);
    const fy = typeof req.query.financialYear === 'string' ? req.query.financialYear.trim() : '';
    const monthNum = req.query.month ? Number(req.query.month) : 0;

    const conditions = [eq(payslips.companyId, companyId)];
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
        employeeCode: users.employeeCode,
        employeeName: users.fullName,
        department: users.department,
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
      .innerJoin(users, eq(payslips.employeeUserId, users.id))
      .where(and(...conditions))
      .orderBy(desc(payslips.financialYear), desc(payslips.payslipMonth), users.employeeCode);

    res.json({ payslips: rows });
  } catch (error) {
    console.error('List company payslips error:', error);
    res.status(500).json({ error: 'Failed to load published payslips.' });
  }
});

// Replacement & upload audit history
router.get('/history', async (req: AuthRequest, res) => {
  try {
    const companyId = requireCompanyId(req);
    const empAlias = users;

    const rows = await db
      .select({
        id: payslipHistory.id,
        payslipId: payslipHistory.payslipId,
        employeeUserId: payslipHistory.employeeUserId,
        performedByUserId: payslipHistory.performedByUserId,
        action: payslipHistory.action,
        version: payslipHistory.version,
        originalFilename: payslipHistory.originalFilename,
        fileSizeBytes: payslipHistory.fileSizeBytes,
        payslipMonth: payslipHistory.payslipMonth,
        financialYear: payslipHistory.financialYear,
        isDemo: payslipHistory.isDemo,
        createdAt: payslipHistory.createdAt,
      })
      .from(payslipHistory)
      .where(eq(payslipHistory.companyId, companyId))
      .orderBy(desc(payslipHistory.createdAt))
      .limit(200);

    const companyUsers = await db
      .select({ id: empAlias.id, fullName: empAlias.fullName, employeeCode: empAlias.employeeCode })
      .from(empAlias)
      .where(eq(empAlias.companyId, companyId));
    const userMap = new Map(companyUsers.map((u) => [u.id, u]));

    res.json({
      history: rows.map((r) => ({
        id: r.id,
        payslipId: r.payslipId,
        employeeCode: userMap.get(r.employeeUserId)?.employeeCode ?? null,
        employeeName: userMap.get(r.employeeUserId)?.fullName ?? null,
        action: r.action,
        version: r.version,
        originalFilename: r.originalFilename,
        fileSizeBytes: r.fileSizeBytes,
        payslipMonth: r.payslipMonth,
        financialYear: r.financialYear,
        performedByName: r.performedByUserId
          ? userMap.get(r.performedByUserId)?.fullName ?? 'Administrator'
          : 'Administrator',
        isDemo: r.isDemo,
        createdAt: r.createdAt,
      })),
    });
  } catch (error) {
    console.error('Payslip history error:', error);
    res.status(500).json({ error: 'Failed to load replacement history.' });
  }
});

// Company Admin private PDF download (strictly scoped to their company)
router.get('/payslips/:payslipId/download', async (req: AuthRequest, res) => {
  const payslipId = parseNumericId(String(req.params.payslipId));
  if (!payslipId) {
    res.status(400).json({ error: 'Invalid payslip ID.' });
    return;
  }

  try {
    const companyId = requireCompanyId(req);
    const [slip] = await db
      .select({
        id: payslips.id,
        storageKey: payslips.storageKey,
        originalFilename: payslips.originalFilename,
        financialYear: payslips.financialYear,
        payslipMonth: payslips.payslipMonth,
        employeeCode: users.employeeCode,
      })
      .from(payslips)
      .innerJoin(users, eq(payslips.employeeUserId, users.id))
      .where(and(eq(payslips.id, payslipId), eq(payslips.companyId, companyId)))
      .limit(1);

    if (!slip) {
      res.status(404).json({ error: 'Payslip not found.' });
      return;
    }

    const pdfBuffer = await readPrivateFile(slip.storageKey);
    const safeName = sanitizeDownloadFilename(
      `${slip.employeeCode ?? 'EMP'}_${slip.financialYear}_M${String(slip.payslipMonth).padStart(2, '0')}.pdf`,
    );

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(pdfBuffer);
  } catch (error) {
    console.error('Admin PDF download error:', error);
    res.status(500).json({ error: 'Unable to retrieve the payslip PDF file.' });
  }
});

export default router;
