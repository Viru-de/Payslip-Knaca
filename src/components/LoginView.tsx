import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, Building2, FileLock2, ShieldCheck, UserCircle2 } from 'lucide-react';
import { apiJson, setMemorySessionToken } from '../lib/api.ts';
import { signInWithGoogle, signOutFirebase } from '../lib/firebase.ts';
import type { PortalUser, SetupStatus } from '../shared/types.ts';

type LoginTab = 'employee' | 'company_admin' | 'super_admin';

interface LoginViewProps {
  onAuthenticated: (user: PortalUser) => void;
}

const ARCH_IMAGE = '/src/assets/images/knaca_portal_architecture_1798550007045.jpg';

export function LoginView({ onAuthenticated }: LoginViewProps) {
  const [tab, setTab] = useState<LoginTab>('employee');
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  // Employee login fields
  const [companyCode, setCompanyCode] = useState('');
  const [employeeCode, setEmployeeCode] = useState('');
  const [empPassword, setEmpPassword] = useState('');

  // Admin login fields
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');

  // First-run Super Admin setup fields
  const [setupName, setSetupName] = useState('KNACA Super Admin');
  const [setupEmail, setSetupEmail] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [showSetupForm, setShowSetupForm] = useState(false);

  const [loading, setLoading] = useState(false);
  const [demoLoadingRole, setDemoLoadingRole] = useState<LoginTab | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/auth/setup-status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: SetupStatus | null) => {
        if (data) {
          setSetupStatus(data);
          setSetupEmail(data.superAdminEmailHint || '');
        }
      })
      .catch(() => {});
  }, []);

  function switchTab(next: LoginTab) {
    setTab(next);
    setError(null);
    setShowSetupForm(false);
  }

  async function handleEmployeeSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const data = await apiJson<{ token: string; user: PortalUser }>('/api/auth/login/employee', {
        method: 'POST',
        body: JSON.stringify({
          companyCode: companyCode.trim(),
          employeeCode: employeeCode.trim(),
          password: empPassword,
        }),
      });
      setMemorySessionToken(data.token);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  }

  async function handleAdminSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const data = await apiJson<{ token: string; user: PortalUser }>('/api/auth/login/admin', {
        method: 'POST',
        body: JSON.stringify({
          identifier: adminEmail.trim(),
          password: adminPassword,
          expectedRole: tab,
        }),
      });
      setMemorySessionToken(data.token);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSuperAdminSetup(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const data = await apiJson<{ token: string; user: PortalUser }>(
        '/api/auth/bootstrap-super-admin',
        {
          method: 'POST',
          body: JSON.stringify({
            fullName: setupName.trim(),
            email: setupEmail.trim(),
            password: setupPassword,
          }),
        },
      );
      setMemorySessionToken(data.token);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete Super Admin setup.');
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleSignIn() {
    setError(null);
    setLoading(true);
    try {
      const cred = await signInWithGoogle();
      const idToken = await cred.user.getIdToken();
      const res = await fetch('/api/auth/login/firebase', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = (await res.json()) as { user?: PortalUser; error?: string };
      if (!res.ok || !data.user) {
        await signOutFirebase().catch(() => {});
        throw new Error(data.error || 'Google sign-in is not authorized for this portal.');
      }
      setMemorySessionToken(null);
      onAuthenticated(data.user);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      if (!msg.includes('popup-closed-by-user')) {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleDemoAccess(role: LoginTab) {
    setError(null);
    setShowSetupForm(false);
    setTab(role);
    setDemoLoadingRole(role);
    setLoading(true);

    // Visually populate matching role fields without exposing plaintext passwords in client bundle
    if (role === 'employee') {
      setCompanyCode('ABCTECH');
      setEmployeeCode('EMP001');
      setEmpPassword('••••••••');
    } else if (role === 'company_admin') {
      setAdminEmail('ABCADMIN');
      setAdminPassword('••••••••');
    } else {
      setAdminEmail('KNACA001');
      setAdminPassword('••••••••');
    }

    try {
      const data = await apiJson<{ token: string; user: PortalUser }>('/api/auth/login/demo', {
        method: 'POST',
        body: JSON.stringify({ role }),
      });
      setMemorySessionToken(data.token);
      onAuthenticated(data.user);
    } catch (err) {
      if (role === 'employee') {
        setEmpPassword('');
      } else {
        setAdminPassword('');
      }
      setError(err instanceof Error ? err.message : 'Unable to start demo session.');
    } finally {
      setLoading(false);
      setDemoLoadingRole(null);
    }
  }

  return (
    <div className="grid min-h-screen grid-cols-1 bg-white lg:grid-cols-12">
      {/* Left Visual Brand Column */}
      <div className="relative hidden overflow-hidden bg-slate-900 lg:col-span-5 lg:flex lg:flex-col lg:justify-between">
        {!imgFailed ? (
          <img
            src={ARCH_IMAGE}
            alt="KNACA corporate architecture"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 h-full w-full object-cover opacity-55"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-slate-900 via-slate-800 to-blue-950" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-900/55 to-slate-900/35" />

        <div className="relative z-10 flex items-center gap-3 p-10">
          <div className="flex h-9 w-9 items-center justify-center rounded-md bg-white text-xs font-bold tracking-tight text-slate-900">
            KN
          </div>
          <span className="font-display text-lg font-bold tracking-tight text-white">
            KNACA Employee Payslip Portal
          </span>
        </div>

        <div className="relative z-10 p-10 text-white">
          <h2 className="max-w-md font-display text-3xl font-semibold leading-tight tracking-tight [text-wrap:balance]">
            Private PDF payslip distribution across every company.
          </h2>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-slate-200">
            Upload existing monthly payslip archives, match files automatically by Employee ID, and
            deliver documents strictly to each authorized employee.
          </p>

          <div className="mt-8 grid grid-cols-1 gap-4 border-t border-white/20 pt-6 text-sm text-slate-100">
            <div className="flex items-start gap-3">
              <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-300" />
              <span>Strict company-wise data isolation and role-based access</span>
            </div>
            <div className="flex items-start gap-3">
              <FileLock2 className="mt-0.5 h-4 w-4 shrink-0 text-blue-300" />
              <span>Private server storage with no public PDF links</span>
            </div>
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-300" />
              <span>Verified ZIP validation and complete replacement history</span>
            </div>
          </div>
        </div>
      </div>

      {/* Right Sign-in Panel */}
      <div className="flex flex-col justify-center px-6 py-10 sm:px-12 lg:col-span-7 lg:px-16">
        <div className="mx-auto w-full max-w-xl">
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-blue-700 text-xs font-bold text-white">
              KN
            </div>
            <span className="font-display text-base font-bold text-slate-900">
              KNACA Employee Payslip Portal
            </span>
          </div>

          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Sign in to your portal
          </h1>
          <p className="mt-1.5 text-sm text-slate-500">
            Select your access type to continue.
          </p>

          {/* Segmented Role Switcher */}
          <div
            className="mt-6 grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1"
            role="tablist"
            aria-label="Login type"
          >
            {(
              [
                { id: 'employee', label: 'Employee' },
                { id: 'company_admin', label: 'Company Admin' },
                { id: 'super_admin', label: 'Super Admin' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                onClick={() => switchTab(item.id)}
                className={`rounded-md px-2 py-2 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  tab === item.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {error && (
            <div
              role="alert"
              className="mt-5 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
            >
              {error}
            </div>
          )}

          {tab === 'employee' && (
            <form onSubmit={handleEmployeeSubmit} className="mt-6 space-y-4">
              <div>
                <label
                  htmlFor="company-code"
                  className="block text-sm font-medium text-slate-700"
                >
                  Company code <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="company-code"
                  type="text"
                  placeholder="Required only if multiple companies share your ID"
                  value={companyCode}
                  onChange={(e) => setCompanyCode(e.target.value.toUpperCase())}
                  className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 font-mono text-sm uppercase text-slate-900 placeholder:normal-case placeholder:font-sans placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  autoComplete="organization"
                />
              </div>

              <div>
                <label
                  htmlFor="employee-id"
                  className="block text-sm font-medium text-slate-700"
                >
                  Employee ID
                </label>
                <input
                  id="employee-id"
                  type="text"
                  required
                  placeholder="e.g. EMP001"
                  value={employeeCode}
                  onChange={(e) => setEmployeeCode(e.target.value.toUpperCase())}
                  className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 font-mono text-sm uppercase text-slate-900 placeholder:normal-case placeholder:font-sans placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  autoComplete="username"
                />
              </div>

              <div>
                <label
                  htmlFor="employee-password"
                  className="block text-sm font-medium text-slate-700"
                >
                  Password
                </label>
                <input
                  id="employee-password"
                  type="password"
                  required
                  placeholder="Enter your password"
                  value={empPassword}
                  onChange={(e) => setEmpPassword(e.target.value)}
                  className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  autoComplete="current-password"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-md bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
              >
                {loading ? 'Signing in...' : 'Sign in as Employee'}
              </button>
            </form>
          )}

          {tab === 'company_admin' && (
            <div className="mt-6 space-y-5">
              <form onSubmit={handleAdminSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="cadmin-email"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Login ID or work email
                  </label>
                  <input
                    id="cadmin-email"
                    type="text"
                    required
                    placeholder="Enter Login ID or email"
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    autoComplete="username"
                  />
                </div>

                <div>
                  <label
                    htmlFor="cadmin-password"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Password
                  </label>
                  <input
                    id="cadmin-password"
                    type="password"
                    required
                    placeholder="Enter your password"
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    autoComplete="current-password"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-md bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
                >
                  {loading ? 'Signing in...' : 'Sign in as Company Admin'}
                </button>
              </form>

              <div className="relative flex items-center">
                <div className="flex-grow border-t border-slate-200" />
                <span className="mx-3 text-xs text-slate-400">or</span>
                <div className="flex-grow border-t border-slate-200" />
              </div>

              <button
                type="button"
                disabled={loading}
                onClick={handleGoogleSignIn}
                className="flex w-full items-center justify-center gap-2.5 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.73-2.49 1.16-4.22 1.16-3.25 0-6-2.19-6.98-5.14H1.01v3.14C3.05 21.2 7.24 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.02 14.01c-.25-.73-.39-1.52-.39-2.32s.14-1.59.39-2.32V6.23H1.01A11.98 11.98 0 0 0 0 11.69c0 1.94.46 3.77 1.01 5.46l4.01-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.24 0 3.05 2.8 1.01 6.23l4.01 3.14c.98-2.95 3.73-4.62 6.98-4.62Z"
                  />
                </svg>
                <span>Continue with Google</span>
              </button>
            </div>
          )}

          {tab === 'super_admin' && (
            <div className="mt-6 space-y-5">
              {!showSetupForm ? (
                <>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleGoogleSignIn}
                    className="flex w-full items-center justify-center gap-2.5 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-900 transition-colors hover:bg-slate-50 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  >
                    <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.73-2.49 1.16-4.22 1.16-3.25 0-6-2.19-6.98-5.14H1.01v3.14C3.05 21.2 7.24 24 12 24Z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.02 14.01c-.25-.73-.39-1.52-.39-2.32s.14-1.59.39-2.32V6.23H1.01A11.98 11.98 0 0 0 0 11.69c0 1.94.46 3.77 1.01 5.46l4.01-3.14Z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.24 0 3.05 2.8 1.01 6.23l4.01 3.14c.98-2.95 3.73-4.62 6.98-4.62Z"
                      />
                    </svg>
                    <span>Sign in with Google</span>
                  </button>

                  <div className="relative flex items-center">
                    <div className="flex-grow border-t border-slate-200" />
                    <span className="mx-3 text-xs text-slate-400">or password</span>
                    <div className="flex-grow border-t border-slate-200" />
                  </div>

                  <form onSubmit={handleAdminSubmit} className="space-y-4">
                    <div>
                      <label
                        htmlFor="sadmin-email"
                        className="block text-sm font-medium text-slate-700"
                      >
                        Login ID or administrator email
                      </label>
                      <input
                        id="sadmin-email"
                        type="text"
                        required
                        placeholder="Enter Login ID or email"
                        value={adminEmail}
                        onChange={(e) => setAdminEmail(e.target.value)}
                        className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                        autoComplete="username"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="sadmin-password"
                        className="block text-sm font-medium text-slate-700"
                      >
                        Password
                      </label>
                      <input
                        id="sadmin-password"
                        type="password"
                        required
                        placeholder="Enter password"
                        value={adminPassword}
                        onChange={(e) => setAdminPassword(e.target.value)}
                        className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                        autoComplete="current-password"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full rounded-md bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
                    >
                      {loading ? 'Signing in...' : 'Sign in as Super Admin'}
                    </button>
                  </form>

                  {setupStatus && !setupStatus.superAdminClaimed && (
                    <div className="border-t border-slate-200 pt-4 text-center">
                      <button
                        type="button"
                        onClick={() => {
                          setError(null);
                          setShowSetupForm(true);
                        }}
                        className="text-sm font-medium text-blue-700 hover:text-blue-800 hover:underline"
                      >
                        First-time setup: create Super Admin password
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <form onSubmit={handleSuperAdminSetup} className="space-y-4">
                  <div className="rounded-md border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs text-blue-800">
                    One-time portal setup. Once saved, this setup form locks permanently.
                  </div>
                  <div>
                    <label
                      htmlFor="setup-name"
                      className="block text-sm font-medium text-slate-700"
                    >
                      Full name
                    </label>
                    <input
                      id="setup-name"
                      type="text"
                      required
                      value={setupName}
                      onChange={(e) => setSetupName(e.target.value)}
                      className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="setup-email"
                      className="block text-sm font-medium text-slate-700"
                    >
                      Super Admin email
                    </label>
                    <input
                      id="setup-email"
                      type="email"
                      required
                      value={setupEmail}
                      onChange={(e) => setSetupEmail(e.target.value)}
                      className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="setup-password"
                      className="block text-sm font-medium text-slate-700"
                    >
                      Create password (min 8 chars)
                    </label>
                    <input
                      id="setup-password"
                      type="password"
                      required
                      minLength={8}
                      value={setupPassword}
                      onChange={(e) => setSetupPassword(e.target.value)}
                      className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                  </div>
                  <div className="flex items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowSetupForm(false)}
                      className="flex-1 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Back
                    </button>
                    <button
                      type="submit"
                      disabled={loading}
                      className="flex-1 rounded-md bg-blue-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60"
                    >
                      {loading ? 'Saving...' : 'Save & sign in'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* Explore Demo Access Section */}
          <section
            aria-labelledby="demo-access-heading"
            className="mt-8 border-t border-slate-200 pt-6"
          >
            <div className="mb-4 flex items-baseline justify-between gap-2">
              <h2
                id="demo-access-heading"
                className="font-display text-sm font-semibold text-slate-900"
              >
                Explore Demo Access
              </h2>
              <span className="text-xs font-medium text-amber-700">DEMO DATA</span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {(
                [
                  {
                    role: 'super_admin' as const,
                    title: 'Super Admin',
                    loginId: 'KNACA001',
                    subtitle: 'KNACA portal admin',
                    icon: ShieldCheck,
                  },
                  {
                    role: 'company_admin' as const,
                    title: 'Company Admin',
                    loginId: 'ABCADMIN',
                    subtitle: 'ABC Technologies',
                    icon: Building2,
                  },
                  {
                    role: 'employee' as const,
                    title: 'Employee',
                    loginId: 'EMP001',
                    subtitle: 'Rahul Sharma',
                    icon: UserCircle2,
                  },
                ] as const
              ).map((demo) => {
                const Icon = demo.icon;
                const isBusy = demoLoadingRole === demo.role;
                return (
                  <button
                    key={demo.role}
                    type="button"
                    disabled={loading}
                    onClick={() => void handleDemoAccess(demo.role)}
                    className="group flex flex-col items-start rounded-lg border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-blue-400 hover:bg-blue-50/40 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <Icon className="h-4 w-4 shrink-0 text-blue-700" />
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-blue-700" />
                    </div>
                    <span className="mt-2.5 text-sm font-semibold text-slate-900 whitespace-nowrap">
                      {demo.title}
                    </span>
                    <span className="mt-0.5 font-mono text-xs text-slate-500">
                      {demo.loginId}
                    </span>
                    <span className="mt-1 truncate text-xs text-slate-500 w-full">
                      {isBusy ? 'Signing in...' : demo.subtitle}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <p className="mt-6 text-xs text-slate-400">
            KNACA Employee Payslip Portal · Authorized access only
          </p>
        </div>
      </div>
    </div>
  );
}
