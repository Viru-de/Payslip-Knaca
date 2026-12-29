/**
 * Pure TypeScript generator for valid, standards-compliant PDF 1.4 sample payslip documents.
 * Uses built-in Helvetica / Helvetica-Bold fonts so no external assets or binaries are required.
 */
function escapePdfText(input: string): string {
  return input
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[^\x20-\x7E]/g, ' ');
}

export interface SamplePayslipPdfData {
  companyName: string;
  companyCode: string;
  employeeName: string;
  employeeCode: string;
  department: string;
  designation: string;
  periodLabel: string;
  financialYear: string;
  documentId: string;
}

export function generateSamplePayslipPdf(data: SamplePayslipPdfData): Buffer {
  const lines: string[] = [];

  // Header bar background (subtle deep slate #0F172A)
  lines.push('0.059 0.09 0.165 rg');
  lines.push('36 720 523 82 re f');

  // Subtle accent stripe below header
  lines.push('0.114 0.306 0.847 rg');
  lines.push('36 717 523 3 re f');

  // Header text (white)
  lines.push('1 1 1 rg');
  lines.push('BT /F2 18 Tf 54 770 Td (' + escapePdfText(data.companyName) + ') Tj ET');
  lines.push(
    'BT /F1 10 Tf 54 750 Td (' +
      escapePdfText(`Company Code: ${data.companyCode}   |   Payslip Period: ${data.periodLabel} (FY ${data.financialYear})`) +
      ') Tj ET',
  );
  lines.push(
    'BT /F2 9 Tf 54 732 Td (' +
      escapePdfText('DEMO DATA - SAMPLE PDF DOCUMENT FOR PRESENTATION ONLY') +
      ') Tj ET',
  );

  // Outer card border
  lines.push('0.82 0.85 0.89 RG 0.75 w');
  lines.push('36 42 523 660 re S');

  // Demo watermark notice banner
  lines.push('1 0.97 0.89 rg');
  lines.push('54 648 487 38 re f');
  lines.push('0.85 0.65 0.15 RG 0.75 w');
  lines.push('54 648 487 38 re S');
  lines.push('0.57 0.25 0.05 rg');
  lines.push(
    'BT /F2 10 Tf 68 669 Td (' +
      escapePdfText('DEMO DATA NOTICE') +
      ') Tj ET',
  );
  lines.push(
    'BT /F1 9 Tf 68 656 Td (' +
      escapePdfText(
        'This file is a sample PDF generated strictly to demonstrate KNACA Payslip Portal distribution and downloads.',
      ) +
      ') Tj ET',
  );

  // Employee Details section
  lines.push('0.06 0.09 0.16 rg');
  lines.push('BT /F2 12 Tf 54 612 Td (Employee Record Details) Tj ET');
  lines.push('0.82 0.85 0.89 RG 0.75 w');
  lines.push('54 604 m 541 604 l S');

  const drawFieldRow = (y: number, leftLabel: string, leftVal: string, rightLabel: string, rightVal: string) => {
    lines.push('0.39 0.45 0.55 rg');
    lines.push(`BT /F1 9 Tf 54 ${y + 13} Td (${escapePdfText(leftLabel)}) Tj ET`);
    lines.push(`BT /F1 9 Tf 305 ${y + 13} Td (${escapePdfText(rightLabel)}) Tj ET`);
    lines.push('0.06 0.09 0.16 rg');
    lines.push(`BT /F2 11 Tf 54 ${y} Td (${escapePdfText(leftVal)}) Tj ET`);
    lines.push(`BT /F2 11 Tf 305 ${y} Td (${escapePdfText(rightVal)}) Tj ET`);
  };

  drawFieldRow(568, 'EMPLOYEE NAME', data.employeeName, 'EMPLOYEE ID', data.employeeCode);
  drawFieldRow(526, 'DEPARTMENT', data.department, 'DESIGNATION', data.designation);
  drawFieldRow(484, 'PAYSLIP MONTH', data.periodLabel, 'FINANCIAL YEAR', `FY ${data.financialYear}`);
  drawFieldRow(442, 'DOCUMENT REFERENCE', data.documentId, 'ACCESS SCOPE', 'PRIVATE / EMPLOYEE ONLY');

  // Distribution Record section
  lines.push('0.06 0.09 0.16 rg');
  lines.push('BT /F2 12 Tf 54 396 Td (Sample Document Distribution Summary) Tj ET');
  lines.push('0.82 0.85 0.89 RG 0.75 w');
  lines.push('54 388 m 541 388 l S');

  const tableRows: Array<[string, string]> = [
    ['Source Format', 'Individual PDF uploaded via bulk ZIP archive'],
    ['Filename Match Key', `${data.employeeCode}.pdf`],
    ['Storage Protection', 'Private server storage (no public URL)'],
    ['Authorized Recipient', `${data.employeeName} (${data.employeeCode})`],
    ['Portal Record Status', 'DEMO DATA - Published for client presentation'],
  ];

  let ty = 362;
  for (let i = 0; i < tableRows.length; i += 1) {
    const [label, value] = tableRows[i]!;
    if (i % 2 === 0) {
      lines.push('0.97 0.98 0.99 rg');
      lines.push(`54 ${ty - 6} 487 26 re f`);
    }
    lines.push('0.39 0.45 0.55 rg');
    lines.push(`BT /F1 10 Tf 66 ${ty + 3} Td (${escapePdfText(label)}) Tj ET`);
    lines.push('0.06 0.09 0.16 rg');
    lines.push(`BT /F2 10 Tf 230 ${ty + 3} Td (${escapePdfText(value)}) Tj ET`);
    ty -= 28;
  }

  // Disclaimer note
  lines.push('0.82 0.85 0.89 RG 0.75 w');
  lines.push('54 176 m 541 176 l S');
  lines.push('0.39 0.45 0.55 rg');
  lines.push(
    'BT /F1 9 Tf 54 156 Td (' +
      escapePdfText(
        'Note: KNACA Employee Payslip Portal distributes existing PDF payslips uploaded by company administrators.',
      ) +
      ') Tj ET',
  );
  lines.push(
    'BT /F1 9 Tf 54 142 Td (' +
      escapePdfText(
        'It does not calculate salaries, taxes, or statutory deductions. This specimen contains DEMO DATA only.',
      ) +
      ') Tj ET',
  );

  // Footer
  lines.push('0.39 0.45 0.55 rg');
  lines.push(
    'BT /F1 8 Tf 54 64 Td (' +
      escapePdfText(`KNACA Employee Payslip Portal   |   Confidential - ${data.employeeCode}   |   DEMO DATA`) +
      ') Tj ET',
  );
  lines.push(
    'BT /F1 8 Tf 440 64 Td (' + escapePdfText('Page 1 of 1') + ') Tj ET',
  );

  const contentStream = lines.join('\n');
  const contentBuffer = Buffer.from(contentStream, 'utf8');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${contentBuffer.length} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
  ];

  const header = '%PDF-1.4\n';
  const offsets: number[] = [0];
  let body = header;

  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'utf8'));
    body += obj;
  }

  const xrefStart = Buffer.byteLength(body, 'utf8');
  let xref = `xref\n0 ${objects.length + 1}\n`;
  xref += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i += 1) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }

  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(body + xref + trailer, 'utf8');
}
