import path from 'node:path';
import AdmZip from 'adm-zip';
import { sha256Hex } from './security.ts';
import { isValidPdfBuffer, savePrivateBuffer } from './storage.ts';

export interface CompanyEmployeeRef {
  id: number;
  employeeCode: string;
  fullName: string;
}

export interface StagedZipEntry {
  originalEntryName: string;
  detectedEmployeeCode: string | null;
  matchedEmployeeId: number | null;
  matchStatus:
    | 'matched'
    | 'duplicate_in_zip'
    | 'duplicate_existing'
    | 'missing_employee'
    | 'invalid_pdf';
  errorReason: string | null;
  storageKey: string | null;
  fileSizeBytes: number;
  fileSha256: string | null;
  replaceExisting: boolean;
}

const MAX_ZIP_ENTRIES = 500;
const MAX_TOTAL_UNCOMPRESSED_BYTES = 200 * 1024 * 1024; // 200 MB zip-bomb ceiling

/**
 * Attempts to identify an Employee ID from a PDF filename.
 * Supports exact matches (`EMP001.pdf`) as well as prefixed/suffixed filenames
 * (`EMP001_December_2026.pdf`, `Salary_EMP001_2026.pdf`, `emp-001.pdf`).
 */
export function matchEmployeeCodeFromFilename(
  fileName: string,
  employees: CompanyEmployeeRef[],
): { matchedEmployee: CompanyEmployeeRef | null; detectedCode: string | null } {
  const baseName = fileName.replace(/\.pdf$/i, '').trim();
  const normalizedBase = baseName.toUpperCase();
  const compactBase = normalizedBase.replace(/[^A-Z0-9]/g, '');

  // Sort longest code first so EMP100 matches before EMP10
  const sorted = [...employees].sort((a, b) => b.employeeCode.length - a.employeeCode.length);

  // 1. Exact match (case-insensitive)
  for (const emp of sorted) {
    const code = emp.employeeCode.toUpperCase();
    if (normalizedBase === code) {
      return { matchedEmployee: emp, detectedCode: code };
    }
  }

  // 2. Token match separated by underscores, hyphens, spaces, or dots
  const tokens = normalizedBase.split(/[_\-\s.]+/).filter(Boolean);
  for (const emp of sorted) {
    const code = emp.employeeCode.toUpperCase();
    if (tokens.includes(code)) {
      return { matchedEmployee: emp, detectedCode: code };
    }
  }

  // 3. Delimited regex boundary match (or hyphenless compact match like EMP-001 vs EMP001)
  for (const emp of sorted) {
    const code = emp.employeeCode.toUpperCase();
    const compactCode = code.replace(/[^A-Z0-9]/g, '');
    if (compactCode.length >= 3) {
      const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const boundaryRegex = new RegExp(`(^|[^A-Z0-9])${escaped}([^A-Z0-9]|$)`);
      if (boundaryRegex.test(normalizedBase)) {
        return { matchedEmployee: emp, detectedCode: code };
      }
      if (compactBase === compactCode) {
        return { matchedEmployee: emp, detectedCode: code };
      }
    }
  }

  // Best-effort detected code for reporting missing employee errors clearly
  const firstCandidate = tokens.find((t) => /[A-Z]/.test(t) && /\d/.test(t)) ?? tokens[0] ?? null;
  return {
    matchedEmployee: null,
    detectedCode: firstCandidate ? firstCandidate.slice(0, 48) : null,
  };
}

export async function processPayslipZip(options: {
  zipBuffer: Buffer;
  companyId: number;
  employees: CompanyEmployeeRef[];
  existingEmployeeIdsForPeriod: Set<number>;
}): Promise<StagedZipEntry[]> {
  const { zipBuffer, companyId, employees, existingEmployeeIdsForPeriod } = options;

  let zip: AdmZip;
  try {
    zip = new AdmZip(zipBuffer);
  } catch {
    throw new Error('The uploaded file is not a valid or readable ZIP archive.');
  }

  const rawEntries = zip.getEntries().filter((entry) => {
    if (entry.isDirectory) return false;
    const normalized = entry.entryName.replace(/\\/g, '/');
    if (normalized.startsWith('__MACOSX/') || normalized.includes('/__MACOSX/')) return false;
    const base = path.posix.basename(normalized);
    if (!base || base.startsWith('.')) return false;
    return true;
  });

  if (rawEntries.length === 0) {
    throw new Error('The ZIP archive does not contain any files.');
  }
  if (rawEntries.length > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP archive exceeds the maximum of ${MAX_ZIP_ENTRIES} files per batch.`);
  }

  // Inspect declared uncompressed size before extracting
  let declaredTotal = 0;
  for (const entry of rawEntries) {
    declaredTotal += Math.max(0, entry.header.size || 0);
    if (declaredTotal > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error('ZIP archive uncompressed size exceeds the 200 MB safety limit.');
    }
  }

  const seenEmployeeIds = new Set<number>();
  const results: StagedZipEntry[] = [];
  let actualTotalBytes = 0;

  for (const entry of rawEntries) {
    const safeFileName = path.posix.basename(entry.entryName.replace(/\\/g, '/')).slice(0, 180);

    // Reject non-PDF extensions early
    if (!safeFileName.toLowerCase().endsWith('.pdf')) {
      results.push({
        originalEntryName: safeFileName,
        detectedEmployeeCode: null,
        matchedEmployeeId: null,
        matchStatus: 'invalid_pdf',
        errorReason: 'Only PDF files (.pdf) are allowed inside the ZIP archive.',
        storageKey: null,
        fileSizeBytes: entry.header.size || 0,
        fileSha256: null,
        replaceExisting: false,
      });
      continue;
    }

    let data: Buffer;
    try {
      data = entry.getData();
    } catch {
      results.push({
        originalEntryName: safeFileName,
        detectedEmployeeCode: null,
        matchedEmployeeId: null,
        matchStatus: 'invalid_pdf',
        errorReason: 'Could not extract entry (file may be password-protected or corrupted).',
        storageKey: null,
        fileSizeBytes: 0,
        fileSha256: null,
        replaceExisting: false,
      });
      continue;
    }

    actualTotalBytes += data.length;
    if (actualTotalBytes > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error('ZIP archive exceeded the 200 MB uncompressed size safety limit during extraction.');
    }

    const pdfCheck = isValidPdfBuffer(data);
    if (!pdfCheck.valid) {
      results.push({
        originalEntryName: safeFileName,
        detectedEmployeeCode: null,
        matchedEmployeeId: null,
        matchStatus: 'invalid_pdf',
        errorReason: pdfCheck.reason ?? 'Invalid PDF file.',
        storageKey: null,
        fileSizeBytes: data.length,
        fileSha256: null,
        replaceExisting: false,
      });
      continue;
    }

    const fileHash = sha256Hex(data);
    const { matchedEmployee, detectedCode } = matchEmployeeCodeFromFilename(safeFileName, employees);

    if (!matchedEmployee) {
      results.push({
        originalEntryName: safeFileName,
        detectedEmployeeCode: detectedCode,
        matchedEmployeeId: null,
        matchStatus: 'missing_employee',
        errorReason: detectedCode
          ? `No employee in this company matches ID "${detectedCode}".`
          : 'Could not identify an Employee ID from this filename.',
        storageKey: null,
        fileSizeBytes: data.length,
        fileSha256: fileHash,
        replaceExisting: false,
      });
      continue;
    }

    if (seenEmployeeIds.has(matchedEmployee.id)) {
      results.push({
        originalEntryName: safeFileName,
        detectedEmployeeCode: matchedEmployee.employeeCode,
        matchedEmployeeId: matchedEmployee.id,
        matchStatus: 'duplicate_in_zip',
        errorReason: `Duplicate file in ZIP for ${matchedEmployee.employeeCode} (${matchedEmployee.fullName}). Only the first file is staged.`,
        storageKey: null,
        fileSizeBytes: data.length,
        fileSha256: fileHash,
        replaceExisting: false,
      });
      continue;
    }

    seenEmployeeIds.add(matchedEmployee.id);
    const storageKey = await savePrivateBuffer(`staging/${companyId}`, data);
    const alreadyExists = existingEmployeeIdsForPeriod.has(matchedEmployee.id);

    results.push({
      originalEntryName: safeFileName,
      detectedEmployeeCode: matchedEmployee.employeeCode,
      matchedEmployeeId: matchedEmployee.id,
      matchStatus: alreadyExists ? 'duplicate_existing' : 'matched',
      errorReason: alreadyExists
        ? `A payslip already exists for ${matchedEmployee.employeeCode} in this period. Enable Replace to overwrite.`
        : null,
      storageKey,
      fileSizeBytes: data.length,
      fileSha256: fileHash,
      replaceExisting: false,
    });
  }

  return results;
}
