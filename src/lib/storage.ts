import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const DEFAULT_STORAGE_DIR = path.resolve(process.cwd(), 'private_storage');
export const PRIVATE_STORAGE_ROOT = process.env['PRIVATE_STORAGE_DIR']
  ? path.resolve(process.env['PRIVATE_STORAGE_DIR'])
  : DEFAULT_STORAGE_DIR;

export function resolvePrivatePath(relativeKey: string): string {
  if (!relativeKey || relativeKey.includes('\0')) {
    throw new Error('Invalid storage key.');
  }
  const normalizedKey = path.posix.normalize(relativeKey.replace(/\\/g, '/')).replace(/^\/+/, '');
  if (normalizedKey.startsWith('..') || normalizedKey.includes('/../')) {
    throw new Error('Invalid storage key path.');
  }
  const resolved = path.resolve(PRIVATE_STORAGE_ROOT, normalizedKey);
  if (!resolved.startsWith(PRIVATE_STORAGE_ROOT + path.sep)) {
    throw new Error('Storage path escapes private root.');
  }
  return resolved;
}

export async function savePrivateBuffer(prefix: string, buffer: Buffer): Promise<string> {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9/_-]/g, '').replace(/^\/+|\/+$/g, '');
  const relativeKey = `${safePrefix}/${crypto.randomUUID()}.pdf`;
  const targetPath = resolvePrivatePath(relativeKey);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, buffer, { mode: 0o600 });
  return relativeKey;
}

export async function movePrivateFile(fromKey: string, toPrefix: string): Promise<string> {
  const srcPath = resolvePrivatePath(fromKey);
  const safePrefix = toPrefix.replace(/[^a-zA-Z0-9/_-]/g, '').replace(/^\/+|\/+$/g, '');
  const destKey = `${safePrefix}/${crypto.randomUUID()}.pdf`;
  const destPath = resolvePrivatePath(destKey);
  await fs.mkdir(path.dirname(destPath), { recursive: true });
  try {
    await fs.rename(srcPath, destPath);
  } catch {
    await fs.copyFile(srcPath, destPath);
    await fs.unlink(srcPath).catch(() => {});
  }
  return destKey;
}

export async function readPrivateFile(relativeKey: string): Promise<Buffer> {
  const targetPath = resolvePrivatePath(relativeKey);
  return fs.readFile(targetPath);
}

export async function deletePrivateFile(relativeKey: string | null | undefined): Promise<void> {
  if (!relativeKey) return;
  try {
    const targetPath = resolvePrivatePath(relativeKey);
    await fs.unlink(targetPath);
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code !== 'ENOENT') {
      console.error('Failed to remove private storage file:', err);
    }
  }
}

export function isValidPdfBuffer(buffer: Buffer): { valid: boolean; reason?: string } {
  if (buffer.length < 32) {
    return { valid: false, reason: 'File is empty or too small to be a valid PDF.' };
  }
  const maxBytes = 10 * 1024 * 1024;
  if (buffer.length > maxBytes) {
    return { valid: false, reason: 'PDF exceeds the 10 MB individual file limit.' };
  }
  // Standard PDF header starts with %PDF-
  const headerSlice = buffer.subarray(0, Math.min(1024, buffer.length)).toString('ascii');
  if (!headerSlice.startsWith('%PDF-')) {
    return { valid: false, reason: 'Missing valid PDF file signature (%PDF-).' };
  }
  // Basic check for EOF marker near the end of file
  const tailSlice = buffer.subarray(Math.max(0, buffer.length - 1024)).toString('ascii');
  if (!tailSlice.includes('%%EOF')) {
    return { valid: false, reason: 'PDF appears truncated or corrupted (missing EOF marker).' };
  }
  return { valid: true };
}
