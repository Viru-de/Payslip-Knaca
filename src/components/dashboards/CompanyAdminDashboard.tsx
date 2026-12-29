import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Download,
  FileArchive,
  FileSpreadsheet,
  FileText,
  History,
  KeyRound,
  LayoutDashboard,
  Plus,
  Search,
  Trash2,
  UploadCloud,
  Users,
} from 'lucide-react';
import { apiFetch, apiJson, downloadProtectedFile } from '../../lib/api.ts';
import {
  MONTHS,
  formatBytes,
  formatDateTime,
  getCurrentFinancialYear,
  getFinancialYearOptions,
  getMonthLabel,
  getMonthShort,
} from '../../shared/constants.ts';
import type {
  BatchItemRecord,
  CompanyOverview,
  EmployeeRecord,
  PayslipHistoryRecord,
  PayslipRecord,
  PortalUser,
  UploadBatchSummary,
} from '../../shared/types.ts';
import { ChangePasswordPanel } from '../ChangePasswordPanel.tsx';
import { Modal } from '../Modal.tsx';
import { PortalShell, type NavItem } from '../PortalShell.tsx';
import { StatusText } from '../StatusText.tsx';

interface CompanyAdminDashboardProps {
  user: PortalUser;
  onLogout: () => void;
  onUserUpdated: () => void;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'employees', label: 'Employees', icon: Users },
  { id: 'upload', label: 'Bulk ZIP Upload', icon: FileArchive },
  { id: 'history', label: 'Upload History', icon: History },
  { id: 'payslips', label: 'Published Payslips', icon: FileText },
  { id: 'security', label: 'Password & Security', icon: KeyRound },
];

export function CompanyAdminDashboard({
  user,
  onLogout,
  onUserUpdated,
}: CompanyAdminDashboardProps) {
  const [activeNav, setActiveNav] = useState('overview');
  const [overview, setOverview] = useState<CompanyOverview | null>(null);
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [batches, setBatches] = useState<UploadBatchSummary[]>([]);
  const [payslips, setPayslips] = useState<PayslipRecord[]>([]);
  const [history, setHistory] = useState<PayslipHistoryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Employee filters & modals
  const [empSearch, setEmpSearch] = useState('');
  const [empStatusFilter, setEmpStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [showAddEmp, setShowAddEmp] = useState(false);
  const [empCode, setEmpCode] = useState('');
  const [empName, setEmpName] = useState('');
  const [empEmail, setEmpEmail] = useState('');
  const [empDept, setEmpDept] = useState('');
  const [empDesig, setEmpDesig] = useState('');
  const [empPassword, setEmpPassword] = useState('');
  const [savingEmp, setSavingEmp] = useState(false);
  const [empFormError, setEmpFormError] = useState<string | null>(null);

  // Edit Employee Modal
  const [editingEmp, setEditingEmp] = useState<EmployeeRecord | null>(null);
  const [editEmpName, setEditEmpName] = useState('');
  const [editEmpEmail, setEditEmpEmail] = useState('');
  const [editEmpDept, setEditEmpDept] = useState('');
  const [editEmpDesig, setEditEmpDesig] = useState('');
  const [editEmpNewPwd, setEditEmpNewPwd] = useState('');

  // Import Excel/CSV Modal
  const [showImport, setShowImport] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importDefaultPwd, setImportDefaultPwd] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<{
    totalRows: number;
    added: number;
    skipped: number;
    errors: Array<{ rowNumber: number; employeeCode: string; reason: string }>;
  } | null>(null);

  // Bulk ZIP Upload State
  const fyOptions = useMemo(() => getFinancialYearOptions(), []);
  const [zipMonth, setZipMonth] = useState<number>(new Date().getMonth() + 1);
  const [zipFy, setZipFy] = useState<string>(getCurrentFinancialYear());
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploadingZip, setUploadingZip] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const zipInputRef = useRef<HTMLInputElement>(null);

  // Staged / Inspected Batch Review State
  const [activeBatch, setActiveBatch] = useState<UploadBatchSummary | null>(null);
  const [batchItems, setBatchItems] = useState<BatchItemRecord[]>([]);
  const [itemFilter, setItemFilter] = useState<'all' | 'matched' | 'duplicate' | 'issues'>('all');
  const [itemSearch, setItemSearch] = useState('');
  const [replaceIds, setReplaceIds] = useState<Set<number>>(new Set());
  const [publishing, setPublishing] = useState(false);
  const [loadingBatchDetail, setLoadingBatchDetail] = useState(false);

  // Published Payslips view filters
  const [slipFyFilter, setSlipFyFilter] = useState('');
  const [slipMonthFilter, setSlipMonthFilter] = useState('');
  const [slipSearch, setSlipSearch] = useState('');
  const [slipSubTab, setSlipSubTab] = useState<'published' | 'audit'>('published');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ovData, empData, batchData, slipData, histData] = await Promise.all([
        apiJson<CompanyOverview>('/api/company-admin/overview'),
        apiJson<{ employees: EmployeeRecord[] }>('/api/company-admin/employees'),
        apiJson<{ batches: UploadBatchSummary[] }>('/api/company-admin/batches'),
        apiJson<{ payslips: PayslipRecord[] }>('/api/company-admin/payslips'),
        apiJson<{ history: PayslipHistoryRecord[] }>('/api/company-admin/history'),
      ]);
      setOverview(ovData);
      setEmployees(empData.employees);
      setBatches(batchData.batches);
      setPayslips(slipData.payslips);
      setHistory(histData.history);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load company data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredEmployees = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    return employees.filter((e) => {
      if (empStatusFilter === 'active' && !e.isActive) return false;
      if (empStatusFilter === 'inactive' && e.isActive) return false;
      if (!q) return true;
      return (
        e.employeeCode.toLowerCase().includes(q) ||
        e.fullName.toLowerCase().includes(q) ||
        (e.department ?? '').toLowerCase().includes(q) ||
        (e.email ?? '').toLowerCase().includes(q)
      );
    });
  }, [employees, empSearch, empStatusFilter]);

  const filteredBatchItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    return batchItems.filter((item) => {
      if (itemFilter === 'matched' && item.matchStatus !== 'matched') return false;
      if (
        itemFilter === 'duplicate' &&
        item.matchStatus !== 'duplicate_existing' &&
        item.matchStatus !== 'duplicate_in_zip'
      ) {
        return false;
      }
      if (
        itemFilter === 'issues' &&
        item.matchStatus !== 'missing_employee' &&
        item.matchStatus !== 'invalid_pdf'
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.originalEntryName.toLowerCase().includes(q) ||
        (item.detectedEmployeeCode ?? '').toLowerCase().includes(q) ||
        (item.matchedEmployeeName ?? '').toLowerCase().includes(q)
      );
    });
  }, [batchItems, itemFilter, itemSearch]);

  const duplicateExistingItems = useMemo(
    () => batchItems.filter((i) => i.matchStatus === 'duplicate_existing'),
    [batchItems],
  );

  const publishableCount = useMemo(() => {
    const newMatches = batchItems.filter((i) => i.matchStatus === 'matched').length;
    const selectedReplacements = duplicateExistingItems.filter((i) => replaceIds.has(i.id)).length;
    return newMatches + selectedReplacements;
  }, [batchItems, duplicateExistingItems, replaceIds]);

  const filteredPayslips = useMemo(() => {
    const q = slipSearch.trim().toLowerCase();
    return payslips.filter((s) => {
      if (slipFyFilter && s.financialYear !== slipFyFilter) return false;
      if (slipMonthFilter && s.payslipMonth !== Number(slipMonthFilter)) return false;
      if (!q) return true;
      return (
        (s.employeeCode ?? '').toLowerCase().includes(q) ||
        (s.employeeName ?? '').toLowerCase().includes(q) ||
        s.originalFilename.toLowerCase().includes(q)
      );
    });
  }, [payslips, slipFyFilter, slipMonthFilter, slipSearch]);

  async function openBatchReview(batchId: number) {
    setLoadingBatchDetail(true);
    setError(null);
    setNotice(null);
    try {
      const data = await apiJson<{ batch: UploadBatchSummary; items: BatchItemRecord[] }>(
        `/api/company-admin/batches/${batchId}`,
      );
      setActiveBatch(data.batch);
      setBatchItems(data.items);
      setReplaceIds(new Set());
      setItemFilter('all');
      setItemSearch('');
      setActiveNav('upload');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load batch details.');
    } finally {
      setLoadingBatchDetail(false);
    }
  }

  async function handleAddEmployee(e: FormEvent) {
    e.preventDefault();
    setEmpFormError(null);
    setSavingEmp(true);
    try {
      await apiJson('/api/company-admin/employees', {
        method: 'POST',
        body: JSON.stringify({
          employeeCode: empCode.trim(),
          fullName: empName.trim(),
          email: empEmail.trim(),
          department: empDept.trim(),
          designation: empDesig.trim(),
          password: empPassword,
        }),
      });
      setShowAddEmp(false);
      setEmpCode('');
      setEmpName('');
      setEmpEmail('');
      setEmpDept('');
      setEmpDesig('');
      setEmpPassword('');
      setNotice('Employee added successfully.');
      await loadAll();
    } catch (err) {
      setEmpFormError(err instanceof Error ? err.message : 'Failed to add employee.');
    } finally {
      setSavingEmp(false);
    }
  }

  function openEditEmployee(emp: EmployeeRecord) {
    setEditingEmp(emp);
    setEditEmpName(emp.fullName);
    setEditEmpEmail(emp.email ?? '');
    setEditEmpDept(emp.department ?? '');
    setEditEmpDesig(emp.designation ?? '');
    setEditEmpNewPwd('');
    setEmpFormError(null);
  }

  async function handleUpdateEmployee(e: FormEvent) {
    e.preventDefault();
    if (!editingEmp) return;
    setEmpFormError(null);
    setSavingEmp(true);
    try {
      const payload: Record<string, unknown> = {
        fullName: editEmpName.trim(),
        email: editEmpEmail.trim(),
        department: editEmpDept.trim(),
        designation: editEmpDesig.trim(),
      };
      if (editEmpNewPwd.trim()) {
        payload.newPassword = editEmpNewPwd.trim();
      }
      await apiJson(`/api/company-admin/employees/${editingEmp.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setEditingEmp(null);
      setNotice('Employee updated.');
      await loadAll();
    } catch (err) {
      setEmpFormError(err instanceof Error ? err.message : 'Failed to update employee.');
    } finally {
      setSavingEmp(false);
    }
  }

  async function handleToggleEmployee(emp: EmployeeRecord) {
    setError(null);
    try {
      await apiJson(`/api/company-admin/employees/${emp.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !emp.isActive }),
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update employee status.');
    }
  }

  async function handleImportEmployees(e: FormEvent) {
    e.preventDefault();
    if (!importFile) {
      setImportError('Please choose an .xlsx or .csv file.');
      return;
    }
    setImportError(null);
    setImportResult(null);
    setImporting(true);
    try {
      const formData = new FormData();
      formData.append('file', importFile);
      if (importDefaultPwd.trim()) {
        formData.append('defaultPassword', importDefaultPwd.trim());
      }
      const res = await apiFetch('/api/company-admin/employees/import', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Import failed.');
      }
      setImportResult(data);
      await loadAll();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setImporting(false);
    }
  }

  async function handleUploadZip(e: FormEvent) {
    e.preventDefault();
    if (!zipFile) {
      setError('Select a ZIP file containing employee PDF payslips.');
      return;
    }
    if (!zipFile.name.toLowerCase().endsWith('.zip')) {
      setError('Only .zip files are supported for bulk upload.');
      return;
    }
    setError(null);
    setNotice(null);
    setUploadingZip(true);
    setUploadProgress(20);

    try {
      const formData = new FormData();
      formData.append('file', zipFile);
      formData.append('payslipMonth', String(zipMonth));
      formData.append('financialYear', zipFy);

      setUploadProgress(45);
      const res = await apiFetch('/api/company-admin/batches/upload-zip', {
        method: 'POST',
        body: formData,
      });
      setUploadProgress(85);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'ZIP upload failed.');
      }
      setUploadProgress(100);
      setZipFile(null);
      if (zipInputRef.current) zipInputRef.current.value = '';
      await loadAll();
      await openBatchReview(data.batch.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ZIP processing failed.');
    } finally {
      setUploadingZip(false);
      window.setTimeout(() => setUploadProgress(0), 600);
    }
  }

  async function handlePublishBatch() {
    if (!activeBatch) return;
    setError(null);
    setNotice(null);
    setPublishing(true);
    try {
      const data = await apiJson<{ ok: boolean; publishedCount: number }>(
        `/api/company-admin/batches/${activeBatch.id}/publish`,
        {
          method: 'POST',
          body: JSON.stringify({
            replaceItemIds: Array.from(replaceIds),
          }),
        },
      );
      setNotice(
        `Successfully published ${data.publishedCount} payslip${data.publishedCount === 1 ? '' : 's'} for ${getMonthLabel(activeBatch.payslipMonth)} (FY ${activeBatch.financialYear}).`,
      );
      await loadAll();
      await openBatchReview(activeBatch.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish payslips.');
    } finally {
      setPublishing(false);
    }
  }

  async function handleCancelBatch() {
    if (!activeBatch) return;
    setError(null);
    setPublishing(true);
    try {
      await apiJson(`/api/company-admin/batches/${activeBatch.id}`, {
        method: 'DELETE',
      });
      setActiveBatch(null);
      setBatchItems([]);
      setNotice('Staged upload batch cancelled and temporary files removed.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not cancel staged batch.');
    } finally {
      setPublishing(false);
    }
  }

  const pageTitle =
    activeNav === 'overview'
      ? 'Company Overview'
      : activeNav === 'employees'
        ? 'Employees'
        : activeNav === 'upload'
          ? 'Bulk ZIP Upload'
          : activeNav === 'history'
            ? 'Upload History'
            : activeNav === 'payslips'
              ? 'Published Payslips'
              : 'Password & Security';

  return (
    <PortalShell
      user={user}
      roleLabel="Company Admin"
      contextSubtitle={`${user.companyName ?? 'Company'} (${user.companyCode ?? ''})`}
      navItems={NAV_ITEMS}
      activeNav={activeNav}
      onSelectNav={(id) => {
        setNotice(null);
        setActiveNav(id);
      }}
      pageTitle={pageTitle}
      onLogout={onLogout}
      headerAction={
        activeNav === 'employees' ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setImportError(null);
                setImportResult(null);
                setImportFile(null);
                setShowImport(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span className="hidden sm:inline">Import Excel/CSV</span>
              <span className="sm:hidden">Import</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setEmpFormError(null);
                setShowAddEmp(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              <span>Add Employee</span>
            </button>
          </div>
        ) : activeNav === 'overview' ? (
          <button
            type="button"
            onClick={() => {
              setActiveBatch(null);
              setActiveNav('upload');
            }}
            className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
          >
            <UploadCloud className="h-4 w-4" />
            <span>Upload ZIP</span>
          </button>
        ) : undefined
      }
    >
      {error && (
        <div className="mb-5 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="mb-5 flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {activeNav === 'overview' && (
        <div className="space-y-8">
          <div className="grid grid-cols-2 divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white lg:grid-cols-4 lg:divide-x lg:divide-y-0">
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">Employees</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                {loading ? '—' : (overview?.totalEmployees ?? 0)}
              </p>
              <p className="mt-1 text-xs text-slate-500 tabular-nums">
                {overview?.activeEmployees ?? 0} active logins
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">Published payslips</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                {loading ? '—' : (overview?.totalPayslips ?? 0)}
              </p>
              <p className="mt-1 text-xs text-slate-500">Available to employees</p>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">Upload batches</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                {loading ? '—' : (overview?.totalBatches ?? 0)}
              </p>
              <p className="mt-1 text-xs text-slate-500">ZIP archives processed</p>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">Latest period</p>
              <p className="mt-2 text-xl font-semibold text-slate-900">
                {loading
                  ? '—'
                  : overview?.latestPeriod
                    ? `${getMonthShort(overview.latestPeriod.month)} ${overview.latestPeriod.financialYear}`
                    : 'None yet'}
              </p>
              <p className="mt-1 text-xs font-mono text-slate-500">
                Code: {user.companyCode}
              </p>
            </div>
          </div>

          <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Recent ZIP batches</h2>
                <p className="mt-0.5 text-sm text-slate-500">
                  Review staged batches or inspect previously published archives.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveNav('history')}
                className="text-sm font-medium text-blue-700 hover:underline whitespace-nowrap"
              >
                View all
              </button>
            </div>

            {batches.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <p className="text-sm font-medium text-slate-900">No uploads yet</p>
                <p className="mt-1 text-sm text-slate-500">
                  Add your employees first, then upload a ZIP archive containing PDF payslips named
                  with each Employee ID (e.g. EMP001.pdf).
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveNav('employees')}
                    className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Add Employees
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveNav('upload')}
                    className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
                  >
                    Upload Payslip ZIP
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <th className="px-6 py-3">Archive</th>
                      <th className="px-4 py-3">Period</th>
                      <th className="px-4 py-3 text-right">Matched</th>
                      <th className="px-4 py-3 text-right">Duplicates</th>
                      <th className="px-4 py-3 text-right">Issues</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-6 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {batches.slice(0, 6).map((b) => (
                      <tr key={b.id} className="hover:bg-slate-50/70">
                        <td className="px-6 py-3 font-mono text-xs text-slate-900">
                          {b.originalFilename}
                        </td>
                        <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                          {getMonthShort(b.payslipMonth)} · FY {b.financialYear}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700">
                          {b.matchedCount}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-700">
                          {b.duplicateCount}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-red-700">
                          {b.unmatchedCount + b.invalidCount}
                        </td>
                        <td className="px-4 py-3">
                          {b.status === 'published' ? (
                            <StatusText tone="success" label="Published" />
                          ) : b.status === 'staged' ? (
                            <StatusText tone="warning" label="Staged" />
                          ) : (
                            <StatusText tone="neutral" label="Cancelled" />
                          )}
                        </td>
                        <td className="px-6 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => void openBatchReview(b.id)}
                            className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                          >
                            {b.status === 'staged' ? 'Review & publish' : 'Inspect'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {activeNav === 'employees' && (
        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={empSearch}
                onChange={(e) => setEmpSearch(e.target.value)}
                placeholder="Search ID, name, or department..."
                className="w-full rounded-md border border-slate-300 py-2 pl-9 pr-3 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
            <div className="flex items-center gap-1 self-start rounded-md bg-slate-100 p-1">
              {(['all', 'active', 'inactive'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setEmpStatusFilter(st)}
                  className={`rounded px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                    empStatusFilter === st
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {filteredEmployees.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="text-sm font-medium text-slate-900">
                {employees.length === 0 ? 'No employees added yet' : 'No matching employees'}
              </p>
              <p className="mt-1 text-sm text-slate-500">
                Employees use Company Code <span className="font-mono">{user.companyCode}</span>,
                their Employee ID, and password to sign in.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="px-6 py-3">Employee ID</th>
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-4 py-3">Department</th>
                    <th className="px-4 py-3 text-right">Payslips</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-6 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredEmployees.map((emp) => (
                    <tr key={emp.id} className="hover:bg-slate-50/70">
                      <td className="px-6 py-3 font-mono text-xs font-semibold text-slate-900">
                        {emp.employeeCode}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">
                          {emp.fullName}
                          {emp.isDemo && (
                            <span className="ml-2 text-xs font-medium text-amber-700">
                              · DEMO DATA
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500">
                          {emp.designation || emp.email || '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{emp.department || '—'}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                        {emp.payslipCount}
                      </td>
                      <td className="px-4 py-3">
                        <StatusText
                          tone={emp.isActive ? 'success' : 'danger'}
                          label={emp.isActive ? 'Active' : 'Inactive'}
                        />
                      </td>
                      <td className="px-6 py-3 text-right">
                        <div className="flex items-center justify-end gap-3 text-xs font-medium whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEditEmployee(emp)}
                            className="text-blue-700 hover:underline"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleEmployee(emp)}
                            className={
                              emp.isActive
                                ? 'text-red-700 hover:underline'
                                : 'text-emerald-700 hover:underline'
                            }
                          >
                            {emp.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {activeNav === 'upload' && (
        <div className="space-y-6">
          {/* Upload Form Card */}
          {!activeBatch && (
            <section className="rounded-lg border border-slate-200 bg-white p-6">
              <h2 className="text-base font-semibold text-slate-900">
                Upload payslip ZIP archive
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Upload a ZIP containing individual PDF payslips named with each Employee ID (for
                example <span className="font-mono text-slate-700">EMP001.pdf</span> or{' '}
                <span className="font-mono text-slate-700">EMP001_Dec_2026.pdf</span>). You will
                review all matched, duplicate, and invalid files before publishing.
              </p>

              <form onSubmit={handleUploadZip} className="mt-6 space-y-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 max-w-xl">
                  <div>
                    <label
                      htmlFor="zip-month"
                      className="block text-sm font-medium text-slate-700"
                    >
                      Payslip month
                    </label>
                    <select
                      id="zip-month"
                      value={zipMonth}
                      onChange={(e) => setZipMonth(Number(e.target.value))}
                      className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    >
                      {MONTHS.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="zip-fy" className="block text-sm font-medium text-slate-700">
                      Financial year
                    </label>
                    <select
                      id="zip-fy"
                      value={zipFy}
                      onChange={(e) => setZipFy(e.target.value)}
                      className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    >
                      {fyOptions.map((fy) => (
                        <option key={fy} value={fy}>
                          {fy}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) setZipFile(file);
                  }}
                  className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors ${
                    dragActive
                      ? 'border-blue-600 bg-blue-50/50'
                      : 'border-slate-300 bg-slate-50/60 hover:border-slate-400'
                  }`}
                >
                  <FileArchive className="h-8 w-8 text-slate-400" />
                  <p className="mt-3 text-sm font-medium text-slate-900">
                    {zipFile ? zipFile.name : 'Drop your ZIP archive here, or browse'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {zipFile
                      ? formatBytes(zipFile.size)
                      : 'Maximum 50 MB ZIP · Up to 500 PDF files · 10 MB per PDF'}
                  </p>
                  <input
                    ref={zipInputRef}
                    type="file"
                    accept=".zip,application/zip"
                    onChange={(e) => setZipFile(e.target.files?.[0] ?? null)}
                    className="sr-only"
                    id="zip-file-input"
                  />
                  <label
                    htmlFor="zip-file-input"
                    className="mt-4 cursor-pointer rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {zipFile ? 'Choose different ZIP' : 'Select ZIP file'}
                  </label>
                </div>

                {uploadProgress > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs text-slate-600">
                      <span>Extracting and validating PDFs...</span>
                      <span className="font-mono tabular-nums">{uploadProgress}%</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full bg-blue-700 transition-all duration-200"
                        style={{ width: `${uploadProgress}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-end gap-3">
                  <button
                    type="submit"
                    disabled={uploadingZip || !zipFile}
                    className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                  >
                    <UploadCloud className="h-4 w-4" />
                    <span>{uploadingZip ? 'Processing archive...' : 'Extract & match PDFs'}</span>
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* Staged / Inspected Batch Review Panel */}
          {loadingBatchDetail && (
            <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Loading extracted batch results...
            </div>
          )}

          {activeBatch && !loadingBatchDetail && (
            <div className="space-y-5">
              <div className="flex flex-col gap-4 rounded-lg border border-slate-200 bg-white p-6 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="font-mono text-base font-semibold text-slate-900">
                      {activeBatch.originalFilename}
                    </h2>
                    {activeBatch.status === 'published' ? (
                      <StatusText tone="success" label="Published" />
                    ) : activeBatch.status === 'staged' ? (
                      <StatusText tone="warning" label="Ready for review" />
                    ) : (
                      <StatusText tone="neutral" label="Cancelled" />
                    )}
                  </div>
                  <p className="mt-1 text-sm text-slate-500">
                    {getMonthLabel(activeBatch.payslipMonth)} · Financial Year{' '}
                    <span className="font-mono">{activeBatch.financialYear}</span> · Uploaded{' '}
                    {formatDateTime(activeBatch.createdAt)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveBatch(null);
                      setBatchItems([]);
                    }}
                    className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    New upload
                  </button>
                  {activeBatch.status === 'staged' && (
                    <>
                      <button
                        type="button"
                        disabled={publishing}
                        onClick={() => void handleCancelBatch()}
                        className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-white px-3.5 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                      >
                        <Trash2 className="h-4 w-4" />
                        <span>Cancel</span>
                      </button>
                      <button
                        type="button"
                        disabled={publishing || publishableCount === 0}
                        onClick={() => void handlePublishBatch()}
                        className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        <span>
                          {publishing
                            ? 'Publishing...'
                            : `Publish ${publishableCount} payslip${publishableCount === 1 ? '' : 's'}`}
                        </span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Validation summary strip */}
              <div className="grid grid-cols-2 divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0">
                <div className="p-4">
                  <p className="text-xs text-slate-500">Total files</p>
                  <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900">
                    {activeBatch.totalFiles}
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-xs text-slate-500">Matched</p>
                  <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-emerald-700">
                    {activeBatch.matchedCount}
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-xs text-slate-500">Duplicates</p>
                  <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-amber-700">
                    {activeBatch.duplicateCount}
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-xs text-slate-500">Missing / Invalid</p>
                  <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-red-700">
                    {activeBatch.unmatchedCount + activeBatch.invalidCount}
                  </p>
                </div>
              </div>

              {/* Extracted Files Table */}
              <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                <div className="flex flex-col gap-3 border-b border-slate-200 px-6 py-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
                      {(
                        [
                          { id: 'all', label: 'All' },
                          { id: 'matched', label: 'Matched' },
                          { id: 'duplicate', label: 'Duplicates' },
                          { id: 'issues', label: 'Missing / Invalid' },
                        ] as const
                      ).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setItemFilter(t.id)}
                          className={`rounded px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                            itemFilter === t.id
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>

                    {activeBatch.status === 'staged' && duplicateExistingItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (replaceIds.size === duplicateExistingItems.length) {
                            setReplaceIds(new Set());
                          } else {
                            setReplaceIds(new Set(duplicateExistingItems.map((i) => i.id)));
                          }
                        }}
                        className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                      >
                        {replaceIds.size === duplicateExistingItems.length
                          ? 'Skip all duplicates'
                          : `Replace all existing (${duplicateExistingItems.length})`}
                      </button>
                    )}
                  </div>

                  <div className="relative w-full lg:max-w-xs">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="search"
                      value={itemSearch}
                      onChange={(e) => setItemSearch(e.target.value)}
                      placeholder="Filter filename or Employee ID..."
                      className="w-full rounded-md border border-slate-300 py-1.5 pl-9 pr-3 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[780px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                        <th className="px-6 py-3">PDF Filename</th>
                        <th className="px-4 py-3">Employee Match</th>
                        <th className="px-4 py-3 text-right">Size</th>
                        <th className="px-4 py-3">Result</th>
                        <th className="px-6 py-3">Notes / Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredBatchItems.map((item) => {
                        const isDupExisting = item.matchStatus === 'duplicate_existing';
                        const isChecked = replaceIds.has(item.id);
                        return (
                          <tr key={item.id} className="hover:bg-slate-50/70">
                            <td className="px-6 py-3 font-mono text-xs text-slate-900">
                              {item.originalEntryName}
                            </td>
                            <td className="px-4 py-3">
                              {item.matchedEmployeeCode ? (
                                <div>
                                  <span className="font-mono text-xs font-semibold text-slate-900">
                                    {item.matchedEmployeeCode}
                                  </span>
                                  <span className="ml-2 text-xs text-slate-600">
                                    {item.matchedEmployeeName}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-xs text-slate-400">
                                  {item.detectedEmployeeCode
                                    ? `Detected: ${item.detectedEmployeeCode}`
                                    : 'No match'}
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                              {formatBytes(item.fileSizeBytes)}
                            </td>
                            <td className="px-4 py-3">
                              {item.matchStatus === 'matched' ? (
                                <StatusText tone="success" label="Matched" />
                              ) : item.matchStatus === 'duplicate_existing' ? (
                                <StatusText tone="warning" label="Duplicate (exists)" />
                              ) : item.matchStatus === 'duplicate_in_zip' ? (
                                <StatusText tone="warning" label="Duplicate in ZIP" />
                              ) : item.matchStatus === 'missing_employee' ? (
                                <StatusText tone="danger" label="Missing employee" />
                              ) : (
                                <StatusText tone="danger" label="Invalid PDF" />
                              )}
                            </td>
                            <td className="px-6 py-3 text-xs text-slate-600">
                              {isDupExisting && activeBatch.status === 'staged' ? (
                                <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-800">
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={(e) => {
                                      setReplaceIds((prev) => {
                                        const next = new Set(prev);
                                        if (e.target.checked) next.add(item.id);
                                        else next.delete(item.id);
                                        return next;
                                      });
                                    }}
                                    className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                                  />
                                  <span>Replace existing payslip</span>
                                </label>
                              ) : item.published ? (
                                <span className="text-emerald-700">Published to employee</span>
                              ) : (
                                <span>{item.errorReason || 'Ready to publish'}</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}
        </div>
      )}

      {activeNav === 'history' && (
        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-6 py-4">
            <h2 className="text-base font-semibold text-slate-900">ZIP upload history</h2>
            <p className="mt-0.5 text-sm text-slate-500">
              Complete log of every uploaded archive and its validation results.
            </p>
          </div>
          {batches.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-slate-500">
              No upload batches recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="px-6 py-3">Archive</th>
                    <th className="px-4 py-3">Period</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3 text-right">Published</th>
                    <th className="px-4 py-3 text-right">Duplicates</th>
                    <th className="px-4 py-3 text-right">Errors</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Uploaded</th>
                    <th className="px-6 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {batches.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50/70">
                      <td className="px-6 py-3">
                        <div className="font-mono text-xs text-slate-900">
                          {b.originalFilename}
                          {b.isDemo && (
                            <span className="ml-2 font-sans text-xs font-medium text-amber-700">
                              · DEMO DATA
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500">
                          {b.uploadedByName || 'Admin'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                        {getMonthShort(b.payslipMonth)} · FY {b.financialYear}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                        {b.totalFiles}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700">
                        {b.publishedCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-700">
                        {b.duplicateCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-red-700">
                        {b.unmatchedCount + b.invalidCount}
                      </td>
                      <td className="px-4 py-3">
                        {b.status === 'published' ? (
                          <StatusText tone="success" label="Published" />
                        ) : b.status === 'staged' ? (
                          <StatusText tone="warning" label="Staged" />
                        ) : (
                          <StatusText tone="neutral" label="Cancelled" />
                        )}
                      </td>
                      <td className="px-4 py-3 text-right text-xs tabular-nums text-slate-500 whitespace-nowrap">
                        {formatDateTime(b.createdAt)}
                      </td>
                      <td className="px-6 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => void openBatchReview(b.id)}
                          className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                        >
                          {b.status === 'staged' ? 'Review & publish' : 'Details'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {activeNav === 'payslips' && (
        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-6 py-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-center gap-1 self-start rounded-md bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setSlipSubTab('published')}
                className={`rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                  slipSubTab === 'published'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Active Payslips
              </button>
              <button
                type="button"
                onClick={() => setSlipSubTab('audit')}
                className={`rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                  slipSubTab === 'audit'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Replacement History
              </button>
            </div>

            {slipSubTab === 'published' && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={slipSearch}
                    onChange={(e) => setSlipSearch(e.target.value)}
                    placeholder="Search Employee ID or name..."
                    className="rounded-md border border-slate-300 py-1.5 pl-9 pr-3 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
                <select
                  value={slipFyFilter}
                  onChange={(e) => setSlipFyFilter(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono focus:border-blue-600 focus:outline-none"
                >
                  <option value="">All FY</option>
                  {fyOptions.map((fy) => (
                    <option key={fy} value={fy}>
                      {fy}
                    </option>
                  ))}
                </select>
                <select
                  value={slipMonthFilter}
                  onChange={(e) => setSlipMonthFilter(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-blue-600 focus:outline-none"
                >
                  <option value="">All Months</option>
                  {MONTHS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {slipSubTab === 'published' ? (
            filteredPayslips.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-slate-500">
                No published payslips match the selected filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <th className="px-6 py-3">Employee</th>
                      <th className="px-4 py-3">Period</th>
                      <th className="px-4 py-3">Filename</th>
                      <th className="px-4 py-3 text-right">Version</th>
                      <th className="px-4 py-3 text-right">Downloads</th>
                      <th className="px-4 py-3 text-right">Size</th>
                      <th className="px-6 py-3 text-right">File</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPayslips.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70">
                        <td className="px-6 py-3">
                          <div className="font-medium text-slate-900">
                            {s.employeeName}
                            {s.isDemo && (
                              <span className="ml-2 text-xs font-medium text-amber-700">
                                · DEMO DATA
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-xs text-slate-500">{s.employeeCode}</div>
                        </td>
                        <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                          {getMonthLabel(s.payslipMonth)} · FY {s.financialYear}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600">
                          {s.originalFilename}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                          v{s.version}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                          {s.downloadCount}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                          {formatBytes(s.fileSizeBytes)}
                        </td>
                        <td className="px-6 py-3 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              void downloadProtectedFile(
                                `/api/company-admin/payslips/${s.id}/download`,
                                s.originalFilename,
                              ).catch((err) =>
                                setError(
                                  err instanceof Error ? err.message : 'Download failed.',
                                ),
                              )
                            }
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Download</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : history.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-slate-500">
              No publication or replacement events recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="px-6 py-3">Employee</th>
                    <th className="px-4 py-3">Period</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3 text-right">Version</th>
                    <th className="px-4 py-3">Filename</th>
                    <th className="px-4 py-3">By</th>
                    <th className="px-6 py-3 text-right">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {history.map((h) => (
                    <tr key={h.id} className="hover:bg-slate-50/70">
                      <td className="px-6 py-3">
                        <div className="font-medium text-slate-900">
                          {h.employeeName || '—'}
                          {h.isDemo && (
                            <span className="ml-2 text-xs font-medium text-amber-700">
                              · DEMO DATA
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-xs text-slate-500">{h.employeeCode}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                        {getMonthShort(h.payslipMonth)} · FY {h.financialYear}
                      </td>
                      <td className="px-4 py-3">
                        <StatusText
                          tone={h.action === 'replaced' ? 'warning' : 'success'}
                          label={h.action === 'replaced' ? 'Replaced' : 'Published'}
                        />
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                        v{h.version}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">
                        {h.originalFilename}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">{h.performedByName}</td>
                      <td className="px-6 py-3 text-right text-xs tabular-nums text-slate-500 whitespace-nowrap">
                        {formatDateTime(h.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {activeNav === 'security' && (
        <ChangePasswordPanel user={user} onPasswordChanged={onUserUpdated} />
      )}

      {/* Add Employee Modal */}
      <Modal
        open={showAddEmp}
        onClose={() => setShowAddEmp(false)}
        title="Add Employee"
        description={`Employees sign in with company code ${user.companyCode}, their Employee ID, and password.`}
      >
        <form onSubmit={handleAddEmployee} className="space-y-4">
          {empFormError && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
              {empFormError}
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-slate-700">Employee ID</label>
              <input
                type="text"
                required
                placeholder="EMP001"
                value={empCode}
                onChange={(e) => setEmpCode(e.target.value.toUpperCase())}
                className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm uppercase focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Full name</label>
              <input
                type="text"
                required
                placeholder="Aarav Sharma"
                value={empName}
                onChange={(e) => setEmpName(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-slate-700">Department</label>
              <input
                type="text"
                placeholder="Operations"
                value={empDept}
                onChange={(e) => setEmpDept(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Designation</label>
              <input
                type="text"
                placeholder="Analyst"
                value={empDesig}
                onChange={(e) => setEmpDesig(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700">Email (optional)</label>
            <input
              type="email"
              placeholder="aarav@company.com"
              value={empEmail}
              onChange={(e) => setEmpEmail(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700">
              Initial password (min 8 characters)
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={empPassword}
              onChange={(e) => setEmpPassword(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowAddEmp(false)}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingEmp}
              className="rounded-md bg-blue-700 px-5 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60"
            >
              {savingEmp ? 'Adding...' : 'Add Employee'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Employee Modal */}
      <Modal
        open={Boolean(editingEmp)}
        onClose={() => setEditingEmp(null)}
        title={editingEmp ? `Edit Employee — ${editingEmp.employeeCode}` : 'Edit Employee'}
      >
        <form onSubmit={handleUpdateEmployee} className="space-y-4">
          {empFormError && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
              {empFormError}
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-slate-700">Full name</label>
            <input
              type="text"
              required
              value={editEmpName}
              onChange={(e) => setEditEmpName(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-slate-700">Department</label>
              <input
                type="text"
                value={editEmpDept}
                onChange={(e) => setEditEmpDept(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Designation</label>
              <input
                type="text"
                value={editEmpDesig}
                onChange={(e) => setEditEmpDesig(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">Email (optional)</label>
            <input
              type="email"
              value={editEmpEmail}
              onChange={(e) => setEditEmpEmail(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">
              Reset password (leave blank to keep unchanged)
            </label>
            <input
              type="password"
              minLength={editEmpNewPwd ? 8 : undefined}
              placeholder="New password (min 8 chars)"
              value={editEmpNewPwd}
              onChange={(e) => setEditEmpNewPwd(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setEditingEmp(null)}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingEmp}
              className="rounded-md bg-blue-700 px-5 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60"
            >
              {savingEmp ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Import Excel / CSV Modal */}
      <Modal
        open={showImport}
        onClose={() => setShowImport(false)}
        title="Import Employees (Excel / CSV)"
        description="Upload an .xlsx or .csv file containing Employee ID and Full Name columns."
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={handleImportEmployees} className="space-y-4">
          <div className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
            <span className="text-slate-700">Need the required column headers?</span>
            <button
              type="button"
              onClick={() =>
                void downloadProtectedFile(
                  '/api/company-admin/employees/template',
                  'KNACA_Employee_Import_Template.xlsx',
                )
              }
              className="inline-flex items-center gap-1.5 font-medium text-blue-700 hover:underline whitespace-nowrap"
            >
              <Download className="h-4 w-4" />
              <span>Download template</span>
            </button>
          </div>

          {importError && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
              {importError}
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-slate-700">
              Excel (.xlsx) or CSV (.csv) file
            </label>
            <input
              type="file"
              accept=".xlsx,.csv"
              required
              onChange={(e) => setImportFile(e.target.files?.[0] ?? null)}
              className="mt-1.5 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 file:mr-4 file:rounded file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-700 hover:file:bg-slate-200"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700">
              Default password for rows without a Password column (optional, min 8 chars)
            </label>
            <input
              type="password"
              placeholder="Applied only when row Password cell is blank"
              value={importDefaultPwd}
              onChange={(e) => setImportDefaultPwd(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          {importResult && (
            <div className="rounded-md border border-slate-200 bg-slate-50 p-4 text-sm">
              <div className="flex flex-wrap gap-4 font-medium">
                <span className="text-slate-900">Rows: {importResult.totalRows}</span>
                <span className="text-emerald-700">Added: {importResult.added}</span>
                <span className="text-amber-700">Skipped existing: {importResult.skipped}</span>
                <span className="text-red-700">Errors: {importResult.errors.length}</span>
              </div>
              {importResult.errors.length > 0 && (
                <ul className="mt-3 max-h-40 space-y-1 overflow-y-auto border-t border-slate-200 pt-2 text-xs text-red-700">
                  {importResult.errors.map((errItem, idx) => (
                    <li key={idx}>
                      Row {errItem.rowNumber} ({errItem.employeeCode}): {errItem.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowImport(false)}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={importing || !importFile}
              className="rounded-md bg-blue-700 px-5 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60"
            >
              {importing ? 'Importing...' : 'Start Import'}
            </button>
          </div>
        </form>
      </Modal>
    </PortalShell>
  );
}
