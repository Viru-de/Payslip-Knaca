import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { LoginView } from './components/LoginView.tsx';
import { CompanyAdminDashboard } from './components/dashboards/CompanyAdminDashboard.tsx';
import { EmployeeDashboard } from './components/dashboards/EmployeeDashboard.tsx';
import { SuperAdminDashboard } from './components/dashboards/SuperAdminDashboard.tsx';
import { apiFetch, apiJson, clearAllAuthState, getMemorySessionToken } from './lib/api.ts';
import { auth } from './lib/firebase.ts';
import type { PortalUser } from './shared/types.ts';

export default function App() {
  const [user, setUser] = useState<PortalUser | null>(null);
  const [booting, setBooting] = useState(true);

  const refreshCurrentUser = useCallback(async () => {
    try {
      const data = await apiJson<{ user: PortalUser }>('/api/auth/me');
      setUser(data.user);
    } catch {
      setUser(null);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      // If a custom portal session token is already active in memory, keep it
      if (getMemorySessionToken()) {
        setBooting(false);
        return;
      }

      if (!fbUser) {
        setUser(null);
        setBooting(false);
        return;
      }

      try {
        const idToken = await fbUser.getIdToken();
        const res = await fetch('/api/auth/login/firebase', {
          method: 'POST',
          headers: { Authorization: `Bearer ${idToken}` },
        });
        if (res.ok) {
          const data = (await res.json()) as { user: PortalUser };
          setUser(data.user);
        } else {
          setUser(null);
        }
      } catch {
        setUser(null);
      } finally {
        setBooting(false);
      }
    });

    return () => unsubscribe();
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      if (getMemorySessionToken()) {
        await apiFetch('/api/auth/logout', { method: 'POST' });
      }
    } catch {
      // Ignore logout network error and still clear local auth state
    } finally {
      await clearAllAuthState();
      setUser(null);
    }
  }, []);

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="flex items-center gap-3 text-sm font-medium text-slate-600">
          <div className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-blue-700" />
          <span>Loading KNACA Portal...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginView onAuthenticated={setUser} />;
  }

  if (user.role === 'super_admin') {
    return (
      <SuperAdminDashboard
        user={user}
        onLogout={() => void handleLogout()}
        onUserUpdated={() => void refreshCurrentUser()}
      />
    );
  }

  if (user.role === 'company_admin') {
    return (
      <CompanyAdminDashboard
        user={user}
        onLogout={() => void handleLogout()}
        onUserUpdated={() => void refreshCurrentUser()}
      />
    );
  }

  return (
    <EmployeeDashboard
      user={user}
      onLogout={() => void handleLogout()}
      onUserUpdated={() => void refreshCurrentUser()}
    />
  );
}
