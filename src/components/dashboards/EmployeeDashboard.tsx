import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Eye, FileText, KeyRound, Search } from 'lucide-react';
import {
  apiJson,
  downloadProtectedFile,
  fetchProtectedBlobUrl,
} from '../../lib/api.ts';
import {
  MONTHS,
  formatBytes,
  formatDateOnly,
  getMonthLabel,
} from '../../shared/constants.ts';
import type { PayslipRecord, PortalUser } from '../../shared/types.ts';
import { ChangePasswordPanel } from '../ChangePasswordPanel.tsx';
import { Modal } from '../Modal.tsx';
import { PortalShell, type NavItem } from '../PortalShell.tsx';

interface EmployeeDashboardProps {
  user: PortalUser;
  onLogout: () => void;
  onUserUpdated: () => void;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'payslips', label: 'My Payslips', icon: FileText },
  { id: 'security', label: 'Change Password', icon: KeyRound },
];

export function EmployeeDashboard({ user, onLogout, onUserUpdated }: EmployeeDashboardProps) {
  const [activeNav, setActiveNav] = useState('payslips');
  const [payslips, setPayslips] = useState<PayslipRecord[]>([]);
  const [availableYears, setAvailableYears] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [fyFilter, setFyFilter] = useState('');
  const [monthFilter, setMonthFilter] = useState('');
  const [search, setSearch] = useState('');
  const [downloadingId, setDownloadingId] = useState<number | null>(null);

  // Secure blob preview modal state
  const [previewSlip, setPreviewSlip] = useState<PayslipRecord | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const loadPayslips = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiJson<{ payslips: PayslipRecord[]; financialYears: string[] }>(
        '/api/employee/payslips',
      );
      setPayslips(data.payslips);
      setAvailableYears(data.financialYears);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your payslips.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPayslips();
  }, [loadPayslips]);

  useEffect(() => {
    return () => {
      if (previewBlobUrl) {
        URL.revokeObjectURL(previewBlobUrl);
      }
    };
  }, [previewBlobUrl]);

  const filteredPayslips = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payslips.filter((s) => {
      if (fyFilter && s.financialYear !== fyFilter) return false;
      if (monthFilter && s.payslipMonth !== Number(monthFilter)) return false;
      if (!q) return true;
      const monthName = getMonthLabel(s.payslipMonth).toLowerCase();
      return (
        monthName.includes(q) ||
        s.financialYear.toLowerCase().includes(q) ||
        s.originalFilename.toLowerCase().includes(q)
      );
    });
  }, [payslips, fyFilter, monthFilter, search]);

  async function handleDownload(slip: PayslipRecord) {
    setError(null);
    setDownloadingId(slip.id);
    try {
      await downloadProtectedFile(
        `/api/employee/payslips/${slip.id}/download`,
        `${user.employeeCode ?? 'EMP'}_${slip.financialYear}_M${String(slip.payslipMonth).padStart(2, '0')}.pdf`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download payslip.');
    } finally {
      setDownloadingId(null);
    }
  }

  async function handlePreview(slip: PayslipRecord) {
    setError(null);
    setPreviewSlip(slip);
    setLoadingPreview(true);
    try {
      if (previewBlobUrl) {
        URL.revokeObjectURL(previewBlobUrl);
        setPreviewBlobUrl(null);
      }
      const blobUrl = await fetchProtectedBlobUrl(
        `/api/employee/payslips/${slip.id}/download?mode=inline`,
      );
      setPreviewBlobUrl(blobUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open PDF preview.');
      setPreviewSlip(null);
    } finally {
      setLoadingPreview(false);
    }
  }

  function closePreview() {
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl);
      setPreviewBlobUrl(null);
    }
    setPreviewSlip(null);
  }

  return (
    <PortalShell
      user={user}
      roleLabel="Employee Portal"
      contextSubtitle={user.companyName ?? undefined}
      navItems={NAV_ITEMS}
      activeNav={activeNav}
      onSelectNav={setActiveNav}
      pageTitle={activeNav === 'payslips' ? 'My Payslips' : 'Change Password'}
      onLogout={onLogout}
    >
      {user.mustChangePassword && activeNav === 'payslips' && (
        <div className="mb-6 flex flex-col justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 sm:flex-row sm:items-center">
          <span>
            For your security, please replace your initial password with a personal password.
          </span>
          <button
            type="button"
            onClick={() => setActiveNav('security')}
            className="shrink-0 font-medium text-amber-900 underline hover:text-amber-700"
          >
            Change password
          </button>
        </div>
      )}

      {error && (
        <div className="mb-5 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {activeNav === 'payslips' && (
        <div className="space-y-6">
          {/* Personal Metadata Summary */}
          <div className="grid grid-cols-2 divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white lg:grid-cols-4 lg:divide-x lg:divide-y-0">
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">Employee ID</p>
              <p className="mt-1.5 font-mono text-lg font-semibold text-slate-900">
                {user.employeeCode || '—'}
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">Company</p>
              <p className="mt-1.5 truncate text-base font-semibold text-slate-900">
                {user.companyName || '—'}
              </p>
              <p className="text-xs font-mono text-slate-500">{user.companyCode}</p>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">Department</p>
              <p className="mt-1.5 truncate text-base font-semibold text-slate-900">
                {user.department || '—'}
              </p>
              <p className="truncate text-xs text-slate-500">{user.designation || ''}</p>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">Available payslips</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                {loading ? '—' : payslips.length}
              </p>
            </div>
          </div>

          {/* Filterable Payslips Ledger */}
          <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-col gap-3 border-b border-slate-200 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative w-full sm:max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search month or financial year..."
                  className="w-full rounded-md border border-slate-300 py-2 pl-9 pr-3 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={fyFilter}
                  onChange={(e) => setFyFilter(e.target.value)}
                  aria-label="Filter by financial year"
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
                >
                  <option value="">All Financial Years</option>
                  {availableYears.map((fy) => (
                    <option key={fy} value={fy}>
                      FY {fy}
                    </option>
                  ))}
                </select>
                <select
                  value={monthFilter}
                  onChange={(e) => setMonthFilter(e.target.value)}
                  aria-label="Filter by month"
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                >
                  <option value="">All Months</option>
                  {MONTHS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {loading ? (
              <div className="p-6 space-y-3">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-12 animate-pulse rounded bg-slate-100" />
                ))}
              </div>
            ) : filteredPayslips.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <FileText className="mx-auto h-8 w-8 text-slate-300" />
                <p className="mt-3 text-sm font-medium text-slate-900">
                  {payslips.length === 0
                    ? 'No payslips published yet'
                    : 'No payslips match your filters'}
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  {payslips.length === 0
                    ? 'When your company administrator publishes payslips, they will appear here.'
                    : 'Try clearing the month or financial year filter.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <th className="px-6 py-3">Period</th>
                      <th className="px-4 py-3">Financial Year</th>
                      <th className="px-4 py-3">Published On</th>
                      <th className="px-4 py-3 text-right">Size</th>
                      <th className="px-6 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPayslips.map((slip) => (
                      <tr key={slip.id} className="hover:bg-slate-50/70">
                        <td className="px-6 py-4">
                          <div className="font-semibold text-slate-900">
                            {getMonthLabel(slip.payslipMonth)}
                            {slip.isDemo && (
                              <span className="ml-2 text-xs font-medium text-amber-700">
                                · DEMO DATA
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500">
                            Version {slip.version}
                          </div>
                        </td>
                        <td className="px-4 py-4 font-mono text-sm text-slate-700">
                          {slip.financialYear}
                        </td>
                        <td className="px-4 py-4 text-xs tabular-nums text-slate-600 whitespace-nowrap">
                          {formatDateOnly(slip.updatedAt)}
                        </td>
                        <td className="px-4 py-4 text-right font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                          {formatBytes(slip.fileSizeBytes)}
                        </td>
                        <td className="px-6 py-4 text-right">
                          <div className="flex items-center justify-end gap-3 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => void handlePreview(slip)}
                              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              <span>View</span>
                            </button>
                            <button
                              type="button"
                              disabled={downloadingId === slip.id}
                              onClick={() => void handleDownload(slip)}
                              className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-60"
                            >
                              <Download className="h-3.5 w-3.5" />
                              <span>
                                {downloadingId === slip.id ? 'Downloading...' : 'Download PDF'}
                              </span>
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
        </div>
      )}

      {activeNav === 'security' && (
        <ChangePasswordPanel user={user} onPasswordChanged={onUserUpdated} />
      )}

      {/* Secure PDF Preview Modal */}
      <Modal
        open={Boolean(previewSlip)}
        onClose={closePreview}
        title={
          previewSlip
            ? `${getMonthLabel(previewSlip.payslipMonth)} · FY ${previewSlip.financialYear}`
            : 'Payslip Preview'
        }
        description="Private document preview loaded securely for your account only."
        maxWidthClass="max-w-4xl"
      >
        {loadingPreview ? (
          <div className="flex h-96 items-center justify-center text-sm text-slate-500">
            Loading secure PDF preview...
          </div>
        ) : previewBlobUrl ? (
          <div className="space-y-4">
            <iframe
              src={previewBlobUrl}
              title="Payslip PDF preview"
              className="h-[68vh] w-full rounded-md border border-slate-200 bg-slate-100"
            />
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={closePreview}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
              {previewSlip && (
                <button
                  type="button"
                  onClick={() => void handleDownload(previewSlip)}
                  className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
                >
                  <Download className="h-4 w-4" />
                  <span>Download PDF</span>
                </button>
              )}
            </div>
          </div>
        ) : null}
      </Modal>
    </PortalShell>
  );
}
