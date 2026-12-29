import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const companies = pgTable('companies', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  code: text('code').notNull().unique(),
  contactEmail: text('contact_email'),
  isActive: boolean('is_active').notNull().default(true),
  isDemo: boolean('is_demo').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    role: text('role').notNull(), // 'super_admin' | 'company_admin' | 'employee'
    companyId: integer('company_id').references(() => companies.id, { onDelete: 'cascade' }),
    email: text('email').unique(),
    loginId: text('login_id').unique(),
    employeeCode: text('employee_code'),
    fullName: text('full_name').notNull(),
    department: text('department'),
    designation: text('designation'),
    passwordHash: text('password_hash'),
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    isDemo: boolean('is_demo').notNull().default(false),
    lastLoginAt: timestamp('last_login_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('users_company_emp_code_idx').on(table.companyId, table.employeeCode),
    index('users_company_role_idx').on(table.companyId, table.role),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: serial('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('sessions_user_idx').on(table.userId)],
);

export const uploadBatches = pgTable(
  'upload_batches',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    uploadedByUserId: integer('uploaded_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    originalFilename: text('original_filename').notNull(),
    payslipMonth: integer('payslip_month').notNull(),
    financialYear: text('financial_year').notNull(),
    status: text('status').notNull().default('staged'), // 'staged' | 'published' | 'cancelled'
    totalFiles: integer('total_files').notNull().default(0),
    matchedCount: integer('matched_count').notNull().default(0),
    duplicateCount: integer('duplicate_count').notNull().default(0),
    unmatchedCount: integer('unmatched_count').notNull().default(0),
    invalidCount: integer('invalid_count').notNull().default(0),
    publishedCount: integer('published_count').notNull().default(0),
    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    publishedAt: timestamp('published_at'),
  },
  (table) => [index('upload_batches_company_idx').on(table.companyId, table.createdAt)],
);

export const batchItems = pgTable(
  'batch_items',
  {
    id: serial('id').primaryKey(),
    batchId: integer('batch_id')
      .references(() => uploadBatches.id, { onDelete: 'cascade' })
      .notNull(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    originalEntryName: text('original_entry_name').notNull(),
    detectedEmployeeCode: text('detected_employee_code'),
    matchedEmployeeId: integer('matched_employee_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    matchStatus: text('match_status').notNull(), // 'matched' | 'duplicate_in_zip' | 'duplicate_existing' | 'missing_employee' | 'invalid_pdf'
    errorReason: text('error_reason'),
    storageKey: text('storage_key'),
    fileSizeBytes: integer('file_size_bytes').notNull().default(0),
    fileSha256: text('file_sha256'),
    replaceExisting: boolean('replace_existing').notNull().default(false),
    published: boolean('published').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('batch_items_batch_idx').on(table.batchId)],
);

export const payslips = pgTable(
  'payslips',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    employeeUserId: integer('employee_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    batchId: integer('batch_id').references(() => uploadBatches.id, { onDelete: 'set null' }),
    payslipMonth: integer('payslip_month').notNull(),
    financialYear: text('financial_year').notNull(),
    originalFilename: text('original_filename').notNull(),
    storageKey: text('storage_key').notNull(),
    fileSizeBytes: integer('file_size_bytes').notNull(),
    fileSha256: text('file_sha256').notNull(),
    version: integer('version').notNull().default(1),
    downloadCount: integer('download_count').notNull().default(0),
    publishedByUserId: integer('published_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    isDemo: boolean('is_demo').notNull().default(false),
    publishedAt: timestamp('published_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('payslips_unique_emp_period_idx').on(
      table.companyId,
      table.employeeUserId,
      table.financialYear,
      table.payslipMonth,
    ),
    index('payslips_company_period_idx').on(
      table.companyId,
      table.financialYear,
      table.payslipMonth,
    ),
  ],
);

export const payslipHistory = pgTable(
  'payslip_history',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    payslipId: integer('payslip_id').references(() => payslips.id, { onDelete: 'set null' }),
    employeeUserId: integer('employee_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    batchId: integer('batch_id').references(() => uploadBatches.id, { onDelete: 'set null' }),
    action: text('action').notNull(), // 'published' | 'replaced'
    version: integer('version').notNull(),
    originalFilename: text('original_filename').notNull(),
    fileSha256: text('file_sha256').notNull(),
    fileSizeBytes: integer('file_size_bytes').notNull(),
    performedByUserId: integer('performed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    payslipMonth: integer('payslip_month').notNull(),
    financialYear: text('financial_year').notNull(),
    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('payslip_history_company_idx').on(table.companyId, table.createdAt),
    index('payslip_history_payslip_idx').on(table.payslipId),
  ],
);

export const companiesRelations = relations(companies, ({ many }) => ({
  users: many(users),
  uploadBatches: many(uploadBatches),
  payslips: many(payslips),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  company: one(companies, {
    fields: [users.companyId],
    references: [companies.id],
  }),
  payslips: many(payslips),
}));

export const uploadBatchesRelations = relations(uploadBatches, ({ one, many }) => ({
  company: one(companies, {
    fields: [uploadBatches.companyId],
    references: [companies.id],
  }),
  items: many(batchItems),
}));
