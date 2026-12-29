import ExcelJS from 'exceljs';

export interface ParsedEmployeeRow {
  rowNumber: number;
  employeeCode: string;
  fullName: string;
  email?: string;
  department?: string;
  designation?: string;
  password?: string;
}

function normalizeHeader(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function mapHeaderToField(header: string): keyof Omit<ParsedEmployeeRow, 'rowNumber'> | null {
  const h = normalizeHeader(header);
  if (['employeeid', 'empid', 'employeecode', 'empcode', 'code', 'id'].includes(h)) {
    return 'employeeCode';
  }
  if (['fullname', 'name', 'employeename', 'empname'].includes(h)) {
    return 'fullName';
  }
  if (['email', 'emailaddress', 'workemail', 'officialemail'].includes(h)) {
    return 'email';
  }
  if (['department', 'dept', 'team'].includes(h)) {
    return 'department';
  }
  if (['designation', 'title', 'role', 'jobtitle', 'position'].includes(h)) {
    return 'designation';
  }
  if (['password', 'initialpassword', 'temppassword', 'loginpassword'].includes(h)) {
    return 'password';
  }
  return null;
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function parseCsvEmployees(buffer: Buffer): ParsedEmployeeRow[] {
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new Error('CSV file must include a header row and at least one employee row.');
  }

  const headerCells = parseCsvLine(lines[0]!);
  const fieldMap = headerCells.map(mapHeaderToField);
  if (!fieldMap.includes('employeeCode') || !fieldMap.includes('fullName')) {
    throw new Error('CSV must include "Employee ID" and "Full Name" columns.');
  }

  const rows: ParsedEmployeeRow[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cells = parseCsvLine(lines[i]!);
    const entry: Partial<ParsedEmployeeRow> = { rowNumber: i + 1 };
    fieldMap.forEach((field, idx) => {
      if (!field) return;
      const val = (cells[idx] ?? '').trim();
      if (val) {
        entry[field] = val;
      }
    });
    rows.push({
      rowNumber: i + 1,
      employeeCode: entry.employeeCode ?? '',
      fullName: entry.fullName ?? '',
      email: entry.email,
      department: entry.department,
      designation: entry.designation,
      password: entry.password,
    });
  }
  return rows;
}

function cellValueToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val).trim();
  }
  if (typeof val === 'object') {
    const obj = val as { text?: unknown; result?: unknown; richText?: Array<{ text?: string }> };
    if (typeof obj.text === 'string') return obj.text.trim();
    if (obj.result !== undefined && obj.result !== null) return String(obj.result).trim();
    if (Array.isArray(obj.richText)) {
      return obj.richText.map((part) => part.text ?? '').join('').trim();
    }
  }
  return String(val).trim();
}

export async function parseXlsxEmployees(buffer: Buffer): Promise<ParsedEmployeeRow[]> {
  const workbook = new ExcelJS.Workbook();
  const arrayBuffer = buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer;
  await workbook.xlsx.load(arrayBuffer);

  const worksheet = workbook.worksheets[0];
  if (!worksheet) {
    throw new Error('Excel workbook does not contain any worksheet.');
  }

  const headerRow = worksheet.getRow(1);
  const fieldMap: Record<number, keyof Omit<ParsedEmployeeRow, 'rowNumber'>> = {};
  let hasCode = false;
  let hasName = false;

  headerRow.eachCell((cell, colNumber) => {
    const mapped = mapHeaderToField(cellValueToString(cell.value));
    if (mapped) {
      fieldMap[colNumber] = mapped;
      if (mapped === 'employeeCode') hasCode = true;
      if (mapped === 'fullName') hasName = true;
    }
  });

  if (!hasCode || !hasName) {
    throw new Error('Excel sheet must include "Employee ID" and "Full Name" column headers in row 1.');
  }

  const rows: ParsedEmployeeRow[] = [];
  for (let r = 2; r <= worksheet.rowCount; r += 1) {
    const row = worksheet.getRow(r);
    const entry: Partial<ParsedEmployeeRow> = { rowNumber: r };
    let hasAny = false;
    for (const [colStr, field] of Object.entries(fieldMap)) {
      const col = Number(colStr);
      const val = cellValueToString(row.getCell(col).value);
      if (val) {
        entry[field] = val;
        hasAny = true;
      }
    }
    if (!hasAny) continue;
    rows.push({
      rowNumber: r,
      employeeCode: entry.employeeCode ?? '',
      fullName: entry.fullName ?? '',
      email: entry.email,
      department: entry.department,
      designation: entry.designation,
      password: entry.password,
    });
  }
  return rows;
}

export async function generateEmployeeTemplateXlsx(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Employees');

  sheet.columns = [
    { header: 'Employee ID', key: 'employeeCode', width: 18 },
    { header: 'Full Name', key: 'fullName', width: 28 },
    { header: 'Email', key: 'email', width: 30 },
    { header: 'Department', key: 'department', width: 20 },
    { header: 'Designation', key: 'designation', width: 24 },
    { header: 'Password', key: 'password', width: 20 },
  ];

  sheet.getRow(1).font = { bold: true };
  sheet.addRow({
    employeeCode: 'EMP001',
    fullName: 'Aarav Sharma',
    email: 'aarav.sharma@example.com',
    department: 'Operations',
    designation: 'Senior Analyst',
    password: 'ChangeMe@123',
  });
  sheet.addRow({
    employeeCode: 'EMP002',
    fullName: 'Priya Nair',
    email: 'priya.nair@example.com',
    department: 'Finance',
    designation: 'Executive',
    password: 'ChangeMe@123',
  });

  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out);
}
