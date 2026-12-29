import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Building2,
  KeyRound,
  LayoutDashboard,
  Plus,
  Search,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiJson } from '../../lib/api.ts';
import { formatDateOnly, formatDateTime, getMonthShort } from '../../shared/constants.ts';
import type {
  CompanyAdminRecord,
  CompanySummary,
  PortalUser,
  SuperAdminOverview,
} from '../../shared/types.ts';
import { ChangePasswordPanel } from '../ChangePasswordPanel.tsx';
import { Modal } from '../Modal.tsx';
import { PortalShell, type NavItem } from '../PortalShell.tsx';
import { StatusText } from '../StatusText.tsx';

interface SuperAdminDashboardProps {
  user: PortalUser;
  onLogout: () => void;
  onUserUpdated: () => void;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'companies', label: 'Companies', icon: Building2 },
  { id: 'security', label: 'Password & Security', icon: KeyRound },
];

export function SuperAdminDashboard({ user, onLogout, onUserUpdated }: SuperAdminDashboardProps) {
  const [activeNav, setActiveNav] = useState('overview');
  const [overview, setOverview] = useState<SuperAdminOverview | null>(null);
  const [companies, setCompanies] = useState<CompanySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  // Add Company Modal
  const [showAddCompany, setShowAddCompany] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [initAdminName, setInitAdminName] = useState('');
  const [initAdminEmail, setInitAdminEmail] = useState('');
  const [initAdminPassword, setInitAdminPassword] = useState('');
  const [savingCompany, setSavingCompany] = useState(false);
  const [companyFormError, setCompanyFormError] = useState<string | null>(null);

  // Edit Company Modal
  const [editingCompany, setEditingCompany] = useState<CompanySummary | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Manage Admins Modal
  const [adminsCompany, setAdminsCompany] = useState<CompanySummary | null>(null);
  const [adminsList, setAdminsList] = useState<CompanyAdminRecord[]>([]);
  const [loadingAdmins, setLoadingAdmins] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [savingAdmin, setSavingAdmin] = useState(false);
  const [resetAdminId, setResetAdminId] = useState<number | null>(null);
  const [resetAdminPassword, setResetAdminPassword] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ovData, compData] = await Promise.all([
        apiJson<SuperAdminOverview>('/api/super-admin/overview'),
        apiJson<{ companies: CompanySummary[] }>('/api/super-admin/companies'),
      ]);
      setOverview(ovData);
      setCompanies(compData.companies);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredCompanies = useMemo(() => {
    const q = search.trim().toLowerCase();
    return companies.filter((c) => {
      if (statusFilter === 'active' && !c.isActive) return false;
      if (statusFilter === 'inactive' && c.isActive) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        (c.contactEmail ?? '').toLowerCase().includes(q)
      );
    });
  }, [companies, search, statusFilter]);

  async function handleCreateCompany(e: FormEvent) {
    e.preventDefault();
    setCompanyFormError(null);
    setSavingCompany(true);
    try {
      await apiJson('/api/super-admin/companies', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          code: newCode.trim(),
          contactEmail: newEmail.trim(),
          initialAdminName: initAdminName.trim(),
          initialAdminEmail: initAdminEmail.trim(),
          initialAdminPassword: initAdminPassword,
        }),
      });
      setShowAddCompany(false);
      setNewName('');
      setNewCode('');
      setNewEmail('');
      setInitAdminName('');
      setInitAdminEmail('');
      setInitAdminPassword('');
      await loadData();
    } catch (err) {
      setCompanyFormError(err instanceof Error ? err.message : 'Failed to register company.');
    } finally {
      setSavingCompany(false);
    }
  }

  function openEditModal(company: CompanySummary) {
    setEditingCompany(company);
    setEditName(company.name);
    setEditEmail(company.contactEmail ?? '');
    setCompanyFormError(null);
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingCompany) return;
    setSavingEdit(true);
    setCompanyFormError(null);
    try {
      await apiJson(`/api/super-admin/companies/${editingCompany.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          contactEmail: editEmail.trim(),
        }),
      });
      setEditingCompany(null);
      await loadData();
    } catch (err) {
      setCompanyFormError(err instanceof Error ? err.message : 'Failed to update company.');
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleToggleCompany(company: CompanySummary) {
    try {
      await apiJson(`/api/super-admin/companies/${company.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !company.isActive }),
      });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update company status.');
    }
  }

  async function openAdminsModal(company: CompanySummary) {
    setAdminsCompany(company);
    setAdminError(null);
    setAdminName('');
    setAdminEmail('');
    setAdminPassword('');
    setResetAdminId(null);
    setResetAdminPassword('');
    setLoadingAdmins(true);
    try {
      const data = await apiJson<{ admins: CompanyAdminRecord[] }>(
        `/api/super-admin/companies/${company.id}/admins`,
      );
      setAdminsList(data.admins);
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Failed to load company admins.');
    } finally {
      setLoadingAdmins(false);
    }
  }

  async function handleCreateAdmin(e: FormEvent) {
    e.preventDefault();
    if (!adminsCompany) return;
    setSavingAdmin(true);
    setAdminError(null);
    try {
      const data = await apiJson<{ admin: CompanyAdminRecord }>(
        `/api/super-admin/companies/${adminsCompany.id}/admins`,
        {
          method: 'POST',
          body: JSON.stringify({
            fullName: adminName.trim(),
            email: adminEmail.trim(),
            password: adminPassword,
          }),
        },
      );
      setAdminsList((prev) => [data.admin, ...prev]);
      setAdminName('');
      setAdminEmail('');
      setAdminPassword('');
      await loadData();
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Failed to add company admin.');
    } finally {
      setSavingAdmin(false);
    }
  }

  async function handleToggleAdmin(admin: CompanyAdminRecord) {
    if (!adminsCompany) return;
    setAdminError(null);
    try {
      const data = await apiJson<{ admin: CompanyAdminRecord }>(
        `/api/super-admin/companies/${adminsCompany.id}/admins/${admin.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isActive: !admin.isActive }),
        },
      );
      setAdminsList((prev) => prev.map((a) => (a.id === admin.id ? data.admin : a)));
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Failed to update admin status.');
    }
  }

  async function handleResetAdminPassword(adminId: number) {
    if (!adminsCompany || resetAdminPassword.length < 8) {
      setAdminError('New password must be at least 8 characters long.');
      return;
    }
    setAdminError(null);
    try {
      await apiJson(`/api/super-admin/companies/${adminsCompany.id}/admins/${adminId}`, {
        method: 'PATCH',
        body: JSON.stringify({ newPassword: resetAdminPassword }),
      });
      setResetAdminId(null);
      setResetAdminPassword('');
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Failed to reset admin password.');
    }
  }

  const pageTitle =
    activeNav === 'overview'
      ? 'Platform Overview'
      : activeNav === 'companies'
        ? 'Registered Companies'
        : 'Password & Security';

  return (
    <PortalShell
      user={user}
      roleLabel="KNACA Super Admin"
      contextSubtitle="Multi-Company Administration"
      navItems={NAV_ITEMS}
      activeNav={activeNav}
      onSelectNav={setActiveNav}
      pageTitle={pageTitle}
      onLogout={onLogout}
      headerAction={
        activeNav === 'companies' || activeNav === 'overview' ? (
          <button
            type="button"
            onClick={() => {
              setCompanyFormError(null);
              setShowAddCompany(true);
            }}
            className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            <Plus className="h-4 w-4" />
            <span>Add Company</span>
          </button>
        ) : undefined
      }
    >
      {error && (
        <div className="mb-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {activeNav === 'overview' && (
        <div className="space-y-8">
          {/* Flat KPI strip */}
          <div className="grid grid-cols-2 divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white lg:grid-cols-4 lg:divide-x lg:divide-y-0">
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">Registered companies</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                {loading ? '—' : (overview?.totalCompanies ?? 0)}
              </p>
              <p className="mt-1 text-xs text-slate-500 tabular-nums">
                {overview?.activeCompanies ?? 0} active
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">Total employees</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                {loading ? '—' : (overview?.totalEmployees ?? 0)}
              </p>
              <p className="mt-1 text-xs text-slate-500">Across all companies</p>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">Published payslips</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                {loading ? '—' : (overview?.totalPayslips ?? 0)}
              </p>
              <p className="mt-1 text-xs text-slate-500">Stored privately</p>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-slate-500">ZIP upload batches</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                {loading ? '—' : (overview?.totalBatches ?? 0)}
              </p>
              <p className="mt-1 text-xs text-slate-500">Processed archives</p>
            </div>
          </div>

          {/* Recent Uploads Table */}
          <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Recent payslip uploads</h2>
                <p className="mt-0.5 text-sm text-slate-500">
                  Latest bulk ZIP upload activity across registered companies.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveNav('companies')}
                className="text-sm font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
              >
                Manage companies
              </button>
            </div>

            {loading ? (
              <div className="p-6 space-y-3">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-10 animate-pulse rounded bg-slate-100" />
                ))}
              </div>
            ) : (overview?.recentBatches.length ?? 0) === 0 ? (
              <div className="px-6 py-12 text-center">
                <p className="text-sm font-medium text-slate-900">No payslip uploads yet</p>
                <p className="mt-1 text-sm text-slate-500">
                  Register a company and create a Company Admin account so they can begin uploading
                  payslip ZIP archives.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <th className="px-6 py-3">Company</th>
                      <th className="px-4 py-3">Archive</th>
                      <th className="px-4 py-3">Period</th>
                      <th className="px-4 py-3 text-right">Files</th>
                      <th className="px-4 py-3 text-right">Published</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-6 py-3 text-right">Uploaded</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {overview!.recentBatches.map((b) => (
                      <tr key={b.id} className="hover:bg-slate-50/70">
                        <td className="px-6 py-3">
                          <div className="font-medium text-slate-900">
                            {b.companyName}
                            {b.isDemo && (
                              <span className="ml-2 text-xs font-medium text-amber-700">
                                · DEMO DATA
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-xs text-slate-500">{b.companyCode}</div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-700">
                          {b.originalFilename}
                        </td>
                        <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                          {getMonthShort(b.payslipMonth)} · FY {b.financialYear}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                          {b.totalFiles}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900">
                          {b.publishedCount}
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
                        <td className="px-6 py-3 text-right text-xs tabular-nums text-slate-500 whitespace-nowrap">
                          {formatDateTime(b.createdAt)}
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

      {activeNav === 'companies' && (
        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search company or code..."
                className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>

            <div className="flex items-center gap-1 self-start rounded-md bg-slate-100 p-1">
              {(['all', 'active', 'inactive'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                    statusFilter === st
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="p-6 space-y-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-12 animate-pulse rounded bg-slate-100" />
              ))}
            </div>
          ) : filteredCompanies.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="text-sm font-medium text-slate-900">
                {companies.length === 0 ? 'No companies registered yet' : 'No matching companies'}
              </p>
              <p className="mt-1 text-sm text-slate-500">
                {companies.length === 0
                  ? 'Add your first client company to start isolating employees and payslips.'
                  : 'Adjust your search query or status filter.'}
              </p>
              {companies.length === 0 && (
                <button
                  type="button"
                  onClick={() => setShowAddCompany(true)}
                  className="mt-4 inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
                >
                  <Plus className="h-4 w-4" />
                  <span>Add Company</span>
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="px-6 py-3">Company</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Admins</th>
                    <th className="px-4 py-3 text-right">Employees</th>
                    <th className="px-4 py-3 text-right">Payslips</th>
                    <th className="px-4 py-3 text-right">Registered</th>
                    <th className="px-6 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCompanies.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="px-6 py-3.5">
                        <div className="font-semibold text-slate-900">
                          {c.name}
                          {c.isDemo && (
                            <span className="ml-2 text-xs font-medium text-amber-700">
                              · DEMO DATA
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
                          <span className="font-mono">{c.code}</span>
                          {c.contactEmail && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{c.contactEmail}</span>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <StatusText
                          tone={c.isActive ? 'success' : 'danger'}
                          label={c.isActive ? 'Active' : 'Inactive'}
                        />
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700">
                        {c.adminCount}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700">
                        {c.employeeCount}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-900">
                        {c.payslipCount}
                      </td>
                      <td className="px-4 py-3.5 text-right text-xs tabular-nums text-slate-500 whitespace-nowrap">
                        {formatDateOnly(c.createdAt)}
                      </td>
                      <td className="px-6 py-3.5 text-right">
                        <div className="flex items-center justify-end gap-3 text-xs font-medium whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => void openAdminsModal(c)}
                            className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-800 hover:underline"
                          >
                            <Users className="h-3.5 w-3.5" />
                            <span>Admins</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(c)}
                            className="text-slate-700 hover:text-slate-900 hover:underline"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleCompany(c)}
                            className={
                              c.isActive
                                ? 'text-red-700 hover:text-red-800 hover:underline'
                                : 'text-emerald-700 hover:text-emerald-800 hover:underline'
                            }
                          >
                            {c.isActive ? 'Deactivate' : 'Activate'}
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

      {activeNav === 'security' && (
        <ChangePasswordPanel user={user} onPasswordChanged={onUserUpdated} />
      )}

      {/* Add Company Modal */}
      <Modal
        open={showAddCompany}
        onClose={() => setShowAddCompany(false)}
        title="Register New Company"
        description="Each company gets completely isolated employee records, storage folders, and admin accounts."
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={handleCreateCompany} className="space-y-4">
          {companyFormError && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
              {companyFormError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-slate-700">Company name</label>
              <input
                type="text"
                required
                placeholder="Acme Manufacturing Pvt Ltd"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Company code</label>
              <input
                type="text"
                required
                placeholder="ACME"
                value={newCode}
                onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm uppercase focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700">
              Contact email (optional)
            </label>
            <input
              type="email"
              placeholder="hr@acme.com"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          <div className="border-t border-slate-200 pt-4">
            <h4 className="text-sm font-semibold text-slate-900">
              Initial Company Admin (optional)
            </h4>
            <p className="mt-0.5 text-xs text-slate-500">
              Create the first administrator login right away, or add admins later.
            </p>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input
                type="text"
                placeholder="Admin full name"
                value={initAdminName}
                onChange={(e) => setInitAdminName(e.target.value)}
                className="rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
              <input
                type="email"
                placeholder="admin@acme.com"
                value={initAdminEmail}
                onChange={(e) => setInitAdminEmail(e.target.value)}
                className="rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
            <input
              type="password"
              placeholder="Initial admin password (min 8 characters)"
              minLength={initAdminEmail ? 8 : undefined}
              value={initAdminPassword}
              onChange={(e) => setInitAdminPassword(e.target.value)}
              className="mt-3 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowAddCompany(false)}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingCompany}
              className="rounded-md bg-blue-700 px-5 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60"
            >
              {savingCompany ? 'Saving...' : 'Create Company'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Company Modal */}
      <Modal
        open={Boolean(editingCompany)}
        onClose={() => setEditingCompany(null)}
        title="Edit Company"
        description={editingCompany ? `Company code: ${editingCompany.code}` : undefined}
      >
        <form onSubmit={handleSaveEdit} className="space-y-4">
          {companyFormError && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
              {companyFormError}
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-slate-700">Company name</label>
            <input
              type="text"
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">Contact email</label>
            <input
              type="email"
              value={editEmail}
              onChange={(e) => setEditEmail(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setEditingCompany(null)}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingEdit}
              className="rounded-md bg-blue-700 px-5 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60"
            >
              {savingEdit ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Manage Company Admins Modal */}
      <Modal
        open={Boolean(adminsCompany)}
        onClose={() => setAdminsCompany(null)}
        title={adminsCompany ? `Company Admins — ${adminsCompany.name}` : 'Company Admins'}
        description="Company administrators can import employees, upload payslip ZIP archives, and publish payslips."
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-6">
          {adminError && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
              {adminError}
            </div>
          )}

          <form onSubmit={handleCreateAdmin} className="space-y-3 border-b border-slate-200 pb-5">
            <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <UserPlus className="h-4 w-4 text-slate-500" />
              <span>Add administrator account</span>
            </h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <input
                type="text"
                required
                placeholder="Full name"
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                className="rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
              <input
                type="email"
                required
                placeholder="admin@company.com"
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                className="rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
              <input
                type="password"
                required
                minLength={8}
                placeholder="Password (min 8)"
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                className="rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingAdmin}
                className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60"
              >
                {savingAdmin ? 'Creating...' : 'Create Admin Account'}
              </button>
            </div>
          </form>

          <div>
            <h4 className="mb-3 text-sm font-semibold text-slate-900">Existing administrators</h4>
            {loadingAdmins ? (
              <div className="space-y-2">
                <div className="h-10 animate-pulse rounded bg-slate-100" />
                <div className="h-10 animate-pulse rounded bg-slate-100" />
              </div>
            ) : adminsList.length === 0 ? (
              <p className="text-sm text-slate-500">
                No administrator accounts assigned to this company yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 border-y border-slate-200">
                {adminsList.map((adm) => (
                  <div key={adm.id} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium text-slate-900">
                          {adm.fullName}
                          {adm.isDemo && (
                            <span className="ml-2 text-xs font-medium text-amber-700">
                              · DEMO DATA
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-slate-500 font-mono">
                          {adm.loginId ? `${adm.loginId} · ` : ''}
                          {adm.email ?? ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-4 text-xs font-medium">
                        <StatusText
                          tone={adm.isActive ? 'success' : 'danger'}
                          label={adm.isActive ? 'Active' : 'Inactive'}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setResetAdminId(resetAdminId === adm.id ? null : adm.id);
                            setResetAdminPassword('');
                          }}
                          className="text-blue-700 hover:underline"
                        >
                          Reset password
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleAdmin(adm)}
                          className={
                            adm.isActive
                              ? 'text-red-700 hover:underline'
                              : 'text-emerald-700 hover:underline'
                          }
                        >
                          {adm.isActive ? 'Deactivate' : 'Activate'}
                        </button>
                      </div>
                    </div>
                    {resetAdminId === adm.id && (
                      <div className="mt-3 flex items-center gap-2">
                        <input
                          type="password"
                          minLength={8}
                          placeholder="New password (min 8 characters)"
                          value={resetAdminPassword}
                          onChange={(e) => setResetAdminPassword(e.target.value)}
                          className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                        />
                        <button
                          type="button"
                          onClick={() => void handleResetAdminPassword(adm.id)}
                          className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                        >
                          Save
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Modal>
    </PortalShell>
  );
}
