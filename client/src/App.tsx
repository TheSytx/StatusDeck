import { BrowserRouter, Navigate, Route, Routes, useLocation, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { apiRequest } from '@/lib/api';
import { Spinner } from '@/components/ui/spinner';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { SetupPage } from '@/pages/auth/SetupPage';
import { LoginPage } from '@/pages/auth/LoginPage';
import { DashboardPage } from '@/pages/admin/DashboardPage';
import { MonitorsPage } from '@/pages/admin/MonitorsPage';
import { MonitorDetailPage } from '@/pages/admin/MonitorDetailPage';
import { AgentsPage } from '@/pages/admin/AgentsPage';
import { AgentDetailPage } from '@/pages/admin/AgentDetailPage';
import { StatusPagesPage } from '@/pages/admin/StatusPagesPage';
import { StatusPageDetailPage } from '@/pages/admin/StatusPageDetailPage';
import { IncidentsPage } from '@/pages/admin/IncidentsPage';
import { MaintenancePage } from '@/pages/admin/MaintenancePage';
import { AnalyticsPage } from '@/pages/admin/AnalyticsPage';
import { SubscribersPage } from '@/pages/admin/SubscribersPage';
import { AlertChannelsPage } from '@/pages/admin/AlertChannelsPage';
import { SettingsPage } from '@/pages/admin/SettingsPage';
import { PublicStatusPage } from '@/pages/public/PublicStatusPage';
import { PublicIncidentDetailPage } from '@/pages/public/PublicIncidentDetailPage';

interface AuthMeResponse {
  setupRequired: boolean;
  user: { id: string; name: string; email: string } | null;
}

interface ResolveHostResponse {
  customDomainSlug: string | null;
  isPrivate?: boolean;
  authenticated?: boolean;
}

function resolveSafeNext(raw: string | null | undefined, fallback = '/'): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/login')) {
    return fallback;
  }
  return trimmed;
}

function AdminAppRoutes() {
  const [searchParams] = useSearchParams();
  const safeNext = resolveSafeNext(searchParams.get('next'), '/');
  const { data, isLoading } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiRequest<AuthMeResponse>('/api/auth/me'),
    retry: false,
  });

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#09090b]">
        <Spinner className="h-6 w-6 text-[#05d7a0]" />
      </div>
    );
  }

  const setupRequired = data?.setupRequired ?? false;
  const user = data?.user ?? null;

  return (
    <Routes>
      <Route path="/s/:slug" element={<PublicStatusPage />} />
      <Route path="/s/:slug/history" element={<PublicStatusPage historyMode />} />
      <Route path="/s/:slug/history/:period" element={<PublicStatusPage historyMode />} />
      <Route path="/s/:slug/incidents/:incidentId" element={<PublicIncidentDetailPage />} />

      <Route
        path="/setup"
        element={setupRequired ? <SetupPage /> : <Navigate to={user ? '/' : '/login'} replace />}
      />
      <Route
        path="/login"
        element={
          setupRequired ? (
            <Navigate to="/setup" replace />
          ) : user ? (
            <Navigate to={safeNext} replace />
          ) : (
            <LoginPage />
          )
        }
      />

      {setupRequired ? (
        <Route path="*" element={<Navigate to="/setup" replace />} />
      ) : !user ? (
        <Route path="*" element={<Navigate to="/login" replace />} />
      ) : (
        <Route element={<AdminLayout user={user} />}>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/monitors" element={<MonitorsPage />} />
          <Route path="/monitors/:id" element={<MonitorDetailPage />} />
          <Route path="/agents" element={<AgentsPage />} />
          <Route path="/agents/:id" element={<AgentDetailPage />} />
          <Route path="/status-pages" element={<StatusPagesPage />} />
          <Route path="/status-pages/:id/*" element={<StatusPageDetailPage />} />
          <Route path="/incidents" element={<IncidentsPage />} />
          <Route path="/maintenance" element={<MaintenancePage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/subscribers" element={<SubscribersPage />} />
          <Route path="/alert-channels" element={<AlertChannelsPage />} />
          <Route path="/settings/*" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      )}
    </Routes>
  );
}

function CustomDomainRoutes({
  customSlug,
  isPrivate,
  authenticated,
}: {
  customSlug: string;
  isPrivate: boolean;
  authenticated: boolean;
}) {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const safeNext = resolveSafeNext(searchParams.get('next'), '/');
  const needsAuth = isPrivate && !authenticated;
  const loginRedirectUrl = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;

  if (needsAuth) {
    return (
      <Routes>
        <Route
          path="/login"
          element={
            <LoginPage
              redirectTo="/"
              privateNotice="This status page is private. Sign in with your administrator account to view it."
            />
          }
        />
        <Route path="*" element={<Navigate to={loginRedirectUrl} replace />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route path="/login" element={<Navigate to={safeNext} replace />} />
      <Route path="/" element={<PublicStatusPage forcedSlug={customSlug} />} />
      <Route path="/history" element={<PublicStatusPage forcedSlug={customSlug} historyMode />} />
      <Route
        path="/history/:period"
        element={<PublicStatusPage forcedSlug={customSlug} historyMode />}
      />
      <Route
        path="/incidents/:incidentId"
        element={<PublicIncidentDetailPage forcedSlug={customSlug} />}
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export function App() {
  const { data: hostData, isLoading } = useQuery({
    queryKey: ['resolve-host'],
    queryFn: () => apiRequest<ResolveHostResponse>('/api/v1/public/resolve-host'),
    staleTime: 10_000,
    retry: false,
  });

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#09090b]">
        <Spinner className="h-6 w-6 text-[#05d7a0]" />
      </div>
    );
  }

  const customSlug = hostData?.customDomainSlug;

  return (
    <BrowserRouter>
      {customSlug ? (
        <CustomDomainRoutes
          customSlug={customSlug}
          isPrivate={Boolean(hostData?.isPrivate)}
          authenticated={Boolean(hostData?.authenticated)}
        />
      ) : (
        <AdminAppRoutes />
      )}

      <Toaster
        position="bottom-right"
        theme="dark"
        expand={false}
        visibleToasts={4}
        toastOptions={{
          style: {
            background: '#111113',
            border: '1px solid #222226',
            color: '#f4f4f5',
          },
        }}
      />
    </BrowserRouter>
  );
}
