export type PortalRole = 'super_admin' | 'company_admin' | 'employee';

export interface PortalUser {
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
  isDemo?: boolean;
  authMethod: 'session' | 'firebase';
}

export interface SetupStatus {
  superAdminClaimed: boolean;
  superAdminEmailHint: string;
  envPasswordConfigured: boolean;
}

export interface CompanySummary {
  id: number;
  name: string;
  code: string;
  contactEmail: string | null;
  isActive: boolean;
  isDemo?: boolean;
  createdAt: string;
  updatedAt: string;
  employeeCount: number;
  adminCount: number;
  payslipCount: number;
  batchCount: number;
}

export interface CompanyAdminRecord {
  id: number;
  fullName: string;
  email: string | null;
  loginId: string | null;
  isActive: boolean;
  isDemo?: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface SuperAdminOverview {
  totalCompanies: number;
  activeCompanies: number;
  totalEmployees: number;
  totalPayslips: number;
  totalBatches: number;
  recentBatches: Array<{
    id: number;
    companyId: number;
    companyName: string;
    companyCode: string;
    originalFilename: string;
    payslipMonth: number;
    financialYear: string;
    status: string;
    totalFiles: number;
    publishedCount: number;
    isDemo?: boolean;
    createdAt: string;
    publishedAt: string | null;
  }>;
}

export interface EmployeeRecord {
  id: number;
  employeeCode: string;
  fullName: string;
  email: string | null;
  department: string | null;
  designation: string | null;
  isActive: boolean;
  isDemo?: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  payslipCount: number;
}

export interface UploadBatchSummary {
  id: number;
  originalFilename: string;
  payslipMonth: number;
  financialYear: string;
  status: 'staged' | 'published' | 'cancelled';
  totalFiles: number;
  matchedCount: number;
  duplicateCount: number;
  unmatchedCount: number;
  invalidCount: number;
  publishedCount: number;
  isDemo?: boolean;
  createdAt: string;
  publishedAt: string | null;
  uploadedByName: string | null;
}

export interface BatchItemRecord {
  id: number;
  batchId: number;
  originalEntryName: string;
  detectedEmployeeCode: string | null;
  matchedEmployeeId: number | null;
  matchedEmployeeName: string | null;
  matchedEmployeeCode: string | null;
  matchStatus:
    | 'matched'
    | 'duplicate_in_zip'
    | 'duplicate_existing'
    | 'missing_employee'
    | 'invalid_pdf';
  errorReason: string | null;
  fileSizeBytes: number;
  replaceExisting: boolean;
  published: boolean;
}

export interface PayslipRecord {
  id: number;
  companyId: number;
  employeeUserId: number;
  employeeCode?: string | null;
  employeeName?: string | null;
  department?: string | null;
  payslipMonth: number;
  financialYear: string;
  originalFilename: string;
  fileSizeBytes: number;
  version: number;
  downloadCount: number;
  isDemo?: boolean;
  publishedAt: string;
  updatedAt: string;
}

export interface PayslipHistoryRecord {
  id: number;
  payslipId: number | null;
  employeeCode: string | null;
  employeeName: string | null;
  action: 'published' | 'replaced';
  version: number;
  originalFilename: string;
  fileSizeBytes: number;
  payslipMonth: number;
  financialYear: string;
  performedByName: string | null;
  isDemo?: boolean;
  createdAt: string;
}

export interface CompanyOverview {
  totalEmployees: number;
  activeEmployees: number;
  totalPayslips: number;
  totalBatches: number;
  latestPeriod: { month: number; financialYear: string } | null;
}
