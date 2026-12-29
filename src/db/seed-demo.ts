import 'dotenv/config';
import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  batchItems,
  companies,
  payslipHistory,
  payslips,
  uploadBatches,
  users,
} from './schema.ts';
import { hashPassword, sha256Hex } from '../lib/security.ts';
import { generateSamplePayslipPdf } from '../lib/sample-pdf.ts';
import { savePrivateBuffer } from '../lib/storage.ts';
import { getMonthLabel } from '../shared/constants.ts';

interface DemoEmployeeSpec {
  employeeCode: string;
  fullName: string;
  email: string;
  department: string;
  designation: string;
  password: string;
  periods: Array<{ month: number; financialYear: string }>;
}

interface DemoCompanySpec {
  name: string;
  code: string;
  contactEmail: string;
  admin: {
    loginId: string;
    fullName: string;
    email: string;
    password: string;
  };
  batchFilename: string;
  employees: DemoEmployeeSpec[];
}

const DEMO_COMPANIES: DemoCompanySpec[] = [
  {
    name: 'ABC Technologies Pvt. Ltd.',
    code: 'ABCTECH',
    contactEmail: 'hr-demo@abctech.example',
    admin: {
      loginId: 'ABCADMIN',
      fullName: 'Ananya Deshmukh',
      email: 'abcadmin.demo@abctech.example',
      password: process.env['DEMO_ABC_ADMIN_PASSWORD'] || 'ABC@2026',
    },
    batchFilename: 'ABC_December_2026_DEMO.zip',
    employees: [
      {
        employeeCode: 'EMP001',
        fullName: 'Rahul Sharma',
        email: 'rahul.sharma.demo@abctech.example',
        department: 'Engineering',
        designation: 'Senior Software Engineer',
        password: process.env['DEMO_EMP001_PASSWORD'] || 'Emp@2026',
        periods: [
          { month: 12, financialYear: '2026-27' },
          { month: 11, financialYear: '2026-27' },
          { month: 10, financialYear: '2026-27' },
        ],
      },
      {
        employeeCode: 'EMP002',
        fullName: 'Priya Nair',
        email: 'priya.nair.demo@abctech.example',
        department: 'Finance',
        designation: 'Financial Analyst',
        password: process.env['DEMO_OTHER_EMP_PASSWORD'] || 'DemoEmp@2026',
        periods: [{ month: 12, financialYear: '2026-27' }],
      },
      {
        employeeCode: 'EMP003',
        fullName: 'Rohan Mehta',
        email: 'rohan.mehta.demo@abctech.example',
        department: 'Operations',
        designation: 'Operations Lead',
        password: process.env['DEMO_OTHER_EMP_PASSWORD'] || 'DemoEmp@2026',
        periods: [{ month: 12, financialYear: '2026-27' }],
      },
      {
        employeeCode: 'EMP004',
        fullName: 'Kavita Rao',
        email: 'kavita.rao.demo@abctech.example',
        department: 'Product',
        designation: 'Product Manager',
        password: process.env['DEMO_OTHER_EMP_PASSWORD'] || 'DemoEmp@2026',
        periods: [{ month: 12, financialYear: '2026-27' }],
      },
    ],
  },
  {
    name: 'Meridian Logistics India Pvt. Ltd.',
    code: 'MERIDIAN',
    contactEmail: 'ops-demo@meridian.example',
    admin: {
      loginId: 'MERIDIANADMIN',
      fullName: 'Suresh Kulkarni',
      email: 'admin.demo@meridian.example',
      password: process.env['DEMO_MERIDIAN_ADMIN_PASSWORD'] || 'Meridian@2026',
    },
    batchFilename: 'MERIDIAN_December_2026_DEMO.zip',
    employees: [
      {
        employeeCode: 'ML001',
        fullName: 'Deepak Joshi',
        email: 'deepak.joshi.demo@meridian.example',
        department: 'Logistics',
        designation: 'Fleet Manager',
        password: process.env['DEMO_OTHER_EMP_PASSWORD'] || 'DemoEmp@2026',
        periods: [{ month: 12, financialYear: '2026-27' }],
      },
      {
        employeeCode: 'ML002',
        fullName: 'Meera Iyer',
        email: 'meera.iyer.demo@meridian.example',
        department: 'Supply Chain',
        designation: 'Dispatch Coordinator',
        password: process.env['DEMO_OTHER_EMP_PASSWORD'] || 'DemoEmp@2026',
        periods: [{ month: 12, financialYear: '2026-27' }],
      },
    ],
  },
];

async function runSeed() {
  console.log('Seeding KNACA DEMO DATA (idempotent — preserves all existing records)...');

  // 1. Super Admin (KNACA001)
  const superLoginId = 'KNACA001';
  const superPassword = process.env['DEMO_SUPER_ADMIN_PASSWORD'] || 'Knaca@2026';
  const [existingSuper] = await db
    .select()
    .from(users)
    .where(eq(users.loginId, superLoginId))
    .limit(1);

  if (!existingSuper) {
    await db.insert(users).values({
      uid: `demo:super:${superLoginId}`,
      role: 'super_admin',
      loginId: superLoginId,
      email: 'knaca001.demo@knaca.example',
      fullName: 'KNACA Super Admin',
      passwordHash: hashPassword(superPassword),
      mustChangePassword: false,
      isActive: true,
      isDemo: true,
    });
    console.log('Created Super Admin demo account: KNACA001');
  } else {
    console.log('Super Admin demo account KNACA001 already exists — skipped.');
  }

  // 2. Demo Companies, Company Admins, Employees, and Sample PDF Payslips
  for (const spec of DEMO_COMPANIES) {
    let [company] = await db
      .select()
      .from(companies)
      .where(eq(companies.code, spec.code))
      .limit(1);

    if (!company) {
      const [inserted] = await db
        .insert(companies)
        .values({
          name: spec.name,
          code: spec.code,
          contactEmail: spec.contactEmail,
          isActive: true,
          isDemo: true,
        })
        .returning();
      company = inserted!;
      console.log(`Created demo company: ${spec.name} (${spec.code})`);
    } else {
      console.log(`Demo company ${spec.code} already exists — preserving existing record.`);
    }

    // Company Admin
    let [adminUser] = await db
      .select()
      .from(users)
      .where(eq(users.loginId, spec.admin.loginId))
      .limit(1);

    if (!adminUser) {
      const [insertedAdmin] = await db
        .insert(users)
        .values({
          uid: `demo:cadmin:${spec.code}:${spec.admin.loginId}`,
          role: 'company_admin',
          companyId: company.id,
          loginId: spec.admin.loginId,
          email: spec.admin.email,
          fullName: spec.admin.fullName,
          passwordHash: hashPassword(spec.admin.password),
          mustChangePassword: false,
          isActive: true,
          isDemo: true,
        })
        .returning();
      adminUser = insertedAdmin!;
      console.log(`Created demo Company Admin: ${spec.admin.loginId} (${spec.code})`);
    } else {
      console.log(`Company Admin ${spec.admin.loginId} already exists — skipped.`);
    }

    // Ensure published December 2026 batch exists for this demo company
    let [decBatch] = await db
      .select()
      .from(uploadBatches)
      .where(
        and(
          eq(uploadBatches.companyId, company.id),
          eq(uploadBatches.originalFilename, spec.batchFilename),
        ),
      )
      .limit(1);

    if (!decBatch) {
      const [insertedBatch] = await db
        .insert(uploadBatches)
        .values({
          companyId: company.id,
          uploadedByUserId: adminUser.id,
          originalFilename: spec.batchFilename,
          payslipMonth: 12,
          financialYear: '2026-27',
          status: 'published',
          totalFiles: spec.employees.length,
          matchedCount: spec.employees.length,
          duplicateCount: 0,
          unmatchedCount: 0,
          invalidCount: 0,
          publishedCount: spec.employees.length,
          isDemo: true,
          publishedAt: new Date('2026-12-28T10:30:00Z'),
        })
        .returning();
      decBatch = insertedBatch!;
    }

    // Employees + Sample PDFs
    for (const empSpec of spec.employees) {
      let [empUser] = await db
        .select()
        .from(users)
        .where(
          and(
            eq(users.companyId, company.id),
            eq(users.employeeCode, empSpec.employeeCode),
          ),
        )
        .limit(1);

      if (!empUser) {
        const [insertedEmp] = await db
          .insert(users)
          .values({
            uid: `demo:emp:${spec.code}:${empSpec.employeeCode}:${crypto.randomUUID().slice(0, 8)}`,
            role: 'employee',
            companyId: company.id,
            employeeCode: empSpec.employeeCode,
            email: empSpec.email,
            fullName: empSpec.fullName,
            department: empSpec.department,
            designation: empSpec.designation,
            passwordHash: hashPassword(empSpec.password),
            mustChangePassword: false,
            isActive: true,
            isDemo: true,
          })
          .returning();
        empUser = insertedEmp!;
        console.log(`  Created demo employee: ${empSpec.employeeCode} (${empSpec.fullName})`);
      } else {
        console.log(`  Demo employee ${empSpec.employeeCode} already exists — skipped.`);
      }

      for (const period of empSpec.periods) {
        const [existingSlip] = await db
          .select()
          .from(payslips)
          .where(
            and(
              eq(payslips.companyId, company.id),
              eq(payslips.employeeUserId, empUser.id),
              eq(payslips.financialYear, period.financialYear),
              eq(payslips.payslipMonth, period.month),
            ),
          )
          .limit(1);

        if (existingSlip) {
          continue;
        }

        const monthLabel = getMonthLabel(period.month);
        const pdfBuffer = generateSamplePayslipPdf({
          companyName: spec.name,
          companyCode: spec.code,
          employeeName: empSpec.fullName,
          employeeCode: empSpec.employeeCode,
          department: empSpec.department,
          designation: empSpec.designation,
          periodLabel: `${monthLabel} 2026`,
          financialYear: period.financialYear,
          documentId: `DEMO-${spec.code}-${empSpec.employeeCode}-${period.financialYear}-${String(period.month).padStart(2, '0')}`,
        });

        const storageKey = await savePrivateBuffer(
          `companies/${company.id}/${period.financialYear}/${String(period.month).padStart(2, '0')}`,
          pdfBuffer,
        );
        const fileHash = sha256Hex(pdfBuffer);
        const entryFilename = `${empSpec.employeeCode}_${monthLabel}_2026.pdf`;
        const isDecBatch = period.month === 12 && period.financialYear === '2026-27';

        const [insertedSlip] = await db
          .insert(payslips)
          .values({
            companyId: company.id,
            employeeUserId: empUser.id,
            batchId: isDecBatch ? decBatch.id : null,
            payslipMonth: period.month,
            financialYear: period.financialYear,
            originalFilename: entryFilename,
            storageKey,
            fileSizeBytes: pdfBuffer.length,
            fileSha256: fileHash,
            version: 1,
            downloadCount: 0,
            publishedByUserId: adminUser.id,
            isDemo: true,
            publishedAt: new Date(`2026-${String(period.month).padStart(2, '0')}-28T10:30:00Z`),
            updatedAt: new Date(`2026-${String(period.month).padStart(2, '0')}-28T10:30:00Z`),
          })
          .returning();

        if (isDecBatch) {
          await db.insert(batchItems).values({
            batchId: decBatch.id,
            companyId: company.id,
            originalEntryName: entryFilename,
            detectedEmployeeCode: empSpec.employeeCode,
            matchedEmployeeId: empUser.id,
            matchStatus: 'matched',
            errorReason: null,
            storageKey,
            fileSizeBytes: pdfBuffer.length,
            fileSha256: fileHash,
            replaceExisting: false,
            published: true,
          });
        }

        await db.insert(payslipHistory).values({
          companyId: company.id,
          payslipId: insertedSlip!.id,
          employeeUserId: empUser.id,
          batchId: isDecBatch ? decBatch.id : null,
          action: 'published',
          version: 1,
          originalFilename: entryFilename,
          fileSha256: fileHash,
          fileSizeBytes: pdfBuffer.length,
          performedByUserId: adminUser.id,
          payslipMonth: period.month,
          financialYear: period.financialYear,
          isDemo: true,
        });

        console.log(`    Stored private DEMO PDF: ${entryFilename}`);
      }
    }
  }

  console.log('Demo seed completed safely.');
}

runSeed()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Demo seed failed:', err);
    process.exit(1);
  });
