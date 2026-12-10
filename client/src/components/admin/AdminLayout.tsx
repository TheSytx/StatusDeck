import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Globe,
  LayoutDashboard,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Server,
  Settings,
  Users,
  Wrench,
} from 'lucide-react';
import {
  ACTIVE_MONITOR_TYPES,
  APP_VERSION,
  type MonitorSummary,
  type VersionCheckResponse,
} from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';
import { useAdminSSE } from '@/lib/sse';
import { notify } from '@/lib/toast';
import { cn } from '@/lib/utils';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { BrandLogoMark } from '@/components/brand-logo';
import { CommandPalette } from './CommandPalette';
import { MonitorFormDialog } from './MonitorFormDialog';
import { Topbar } from './Topbar';

interface AdminUser {
  id: string;
  name: string;
  email: string;
}

export interface AdminOutletContext {
  openAddMonitor: () => void;
}

const WORKSPACE_NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/monitors', label: 'Monitors', icon: Activity },
  { to: '/agents', label: 'Agents', icon: Server },
  { to: '/status-pages', label: 'Status Pages', icon: Globe },
  { to: '/incidents', label: 'Incidents', icon: AlertTriangle },
  { to: '/maintenance', label: 'Maintenance', icon: Wrench },
  { to: '/analytics', label: 'Analytics', icon: BarChart3 },
];

const MANAGE_NAV = [
  { to: '/subscribers', label: 'Subscribers', icon: Users },
  { to: '/alert-channels', label: 'Alert Channels', icon: Bell },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function AdminLayout({ user }: { user: AdminUser }) {
  const [collapsed, setCollapsed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [addMonitorOpen, setAddMonitorOpen] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { connected } = useAdminSSE(true);

  // Lock document/body scroll inside Admin Shell so portaled overlays or DnD can never scroll the viewport past the fixed sidebar
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    const prevHtmlHeight = html.style.height;
    const prevBodyHeight = body.style.height;

    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    html.style.height = '100%';
    body.style.height = '100%';
    window.scrollTo(0, 0);

    return () => {
      html.style.overflow = prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow;
      html.style.height = prevHtmlHeight;
      body.style.height = prevBodyHeight;
    };
  }, []);

  const { data: versionInfo } = useQuery({
    queryKey: ['system-version'],
    queryFn: () => apiRequest<VersionCheckResponse>('/api/system/version'),
    staleTime: 30 * 60 * 1000,
    retry: false,
  });

  const { data: monitorsData } = useQuery({
    queryKey: ['monitors'],
    queryFn: () => apiRequest<{ monitors: MonitorSummary[] }>('/api/monitors'),
  });

  const { data: incidentsData } = useQuery({
    queryKey: ['incidents'],
    queryFn: () =>
      apiRequest<{ incidents: Array<{ id: string; status: string }> }>('/api/incidents'),
  });

  const { data: statusPagesData } = useQuery({
    queryKey: ['status-pages'],
    queryFn: () =>
      apiRequest<{ statusPages: Array<{ id: string }> }>('/api/status-pages'),
  });

  const checkAllMutation = useMutation({
    mutationFn: () => apiRequest<{ checkedCount: number }>('/api/monitors/check-all', { method: 'POST' }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['monitors'] });
      if (res.checkedCount === 0) {
        notify.info('No active monitors to check');
        return;
      }
      notify.success(`Checked ${res.checkedCount} monitor(s)`);
    },
    onError: (err) => {
      notify.error(err instanceof Error ? err.message : 'Failed to check monitors');
    },
  });

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
      queryClient.clear();
      notify.success('Signed out');
      navigate('/login', { replace: true });
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to sign out');
    }
  };

  const displayVersion = versionInfo?.currentVersion
    ? `v${versionInfo.currentVersion}`
    : `v${APP_VERSION}`;
  const hasUpdate = Boolean(versionInfo?.updateAvailable && versionInfo.latestVersion);

  const allMonitors = monitorsData?.monitors ?? [];
  const checkableCount = allMonitors.filter(
    (m) => !m.paused && (ACTIVE_MONITOR_TYPES as readonly string[]).includes(m.type),
  ).length;
  const openIncidentsCount = (incidentsData?.incidents ?? []).filter(
    (i) => i.status !== 'resolved',
  ).length;

  return (
    <TooltipProvider delayDuration={150}>
      <div className="fixed inset-0 flex h-[100dvh] w-screen overflow-hidden bg-[#09090b] text-zinc-100">
        {/* Sidebar — identical obsidian palette & layout to ActionDeck / ShieldDeck */}
        <aside
          className={cn(
            'flex h-full shrink-0 flex-col border-r border-[#222226] bg-[#0b0b0d] transition-all duration-200',
            collapsed ? 'w-[60px]' : 'w-[244px]',
          )}
        >
          {/* Brand header */}
          <div className="flex h-14 items-center gap-2.5 border-b border-[#222226] px-3.5">
            <Link
              to="/"
              className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#222226] bg-[#111113] transition-colors hover:border-[#2e2e34]"
              title="StatusDeck"
            >
              <BrandLogoMark className="h-5 w-5" />
              {collapsed && hasUpdate && (
                <span
                  className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[#05d7a0] shadow-[0_0_6px_#05d7a0]"
                  aria-label="Update available"
                />
              )}
            </Link>

            {!collapsed && (
              <div className="flex min-w-0 items-center gap-2">
                <Link
                  to="/"
                  className="text-sm font-bold tracking-tight text-white"
                >
                  StatusDeck
                </Link>
                {hasUpdate ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Link
                        to="/settings"
                        className="inline-flex items-center gap-1.5 rounded px-1 py-0.5 font-mono text-[11px] text-zinc-400 transition-colors hover:bg-[#18181b] hover:text-zinc-200"
                      >
                        <span>{displayVersion}</span>
                        <span className="relative flex h-1.5 w-1.5">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#05d7a0] opacity-75" />
                          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#05d7a0] shadow-[0_0_6px_#05d7a0]" />
                        </span>
                      </Link>
                    </TooltipTrigger>
                    <TooltipContent side="right">
                      Update available:{' '}
                      <span className="font-mono text-[#05d7a0]">
                        v{versionInfo?.latestVersion}
                      </span>{' '}
                      — open Settings for details
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  <span className="font-mono text-[11px] text-zinc-500">
                    {displayVersion}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Ctrl+K Search trigger */}
          <div className="p-2.5">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className={cn(
                'flex w-full items-center rounded-md border border-[#222226] bg-[#111113] text-xs text-zinc-400 transition-colors hover:border-[#2e2e34] hover:text-zinc-200 focus-emerald',
                collapsed ? 'h-9 justify-center px-0' : 'h-8 justify-between px-2.5',
              )}
              title="Search (Ctrl+K)"
            >
              <span className="flex items-center gap-2">
                <Search className="h-3.5 w-3.5 text-zinc-500" />
                {!collapsed && <span>Search</span>}
              </span>
              {!collapsed && (
                <kbd className="rounded border border-[#26262c] bg-[#18181b] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  Ctrl+K
                </kbd>
              )}
            </button>
          </div>

          {/* Navigation groups */}
          <nav className="flex-1 space-y-5 overflow-y-auto px-2 py-1">
            <div>
              {!collapsed && (
                <p className="px-2.5 pb-1.5 text-[11px] font-medium text-zinc-500">
                  Workspace
                </p>
              )}
              <div className="space-y-0.5">
                {WORKSPACE_NAV.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      title={collapsed ? item.label : undefined}
                      className={({ isActive }) =>
                        cn(
                          'flex items-center gap-2.5 rounded-md border px-2.5 py-1.5 text-[13px] font-medium transition-colors',
                          collapsed && 'justify-center px-0',
                          isActive
                            ? 'border-[#26262b] bg-[#18181b] text-white'
                            : 'border-transparent text-zinc-400 hover:bg-[#141417] hover:text-zinc-100',
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <Icon
                            className={cn(
                              'h-4 w-4 shrink-0',
                              isActive ? 'text-[#05d7a0]' : 'text-zinc-500',
                            )}
                          />
                          {!collapsed && (
                            <span className="flex-1 truncate">{item.label}</span>
                          )}
                          {!collapsed &&
                            item.to === '/incidents' &&
                            openIncidentsCount > 0 && (
                              <span className="inline-flex h-4 min-w-[18px] items-center justify-center rounded-full bg-red-500/20 px-1.5 font-mono text-[10px] font-semibold text-red-400">
                                {openIncidentsCount}
                              </span>
                            )}
                        </>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            </div>

            <div>
              {!collapsed && (
                <p className="px-2.5 pb-1.5 text-[11px] font-medium text-zinc-500">
                  Manage
                </p>
              )}
              <div className="space-y-0.5">
                {MANAGE_NAV.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      title={collapsed ? item.label : undefined}
                      className={({ isActive }) =>
                        cn(
                          'flex items-center gap-2.5 rounded-md border px-2.5 py-1.5 text-[13px] font-medium transition-colors',
                          collapsed && 'justify-center px-0',
                          isActive
                            ? 'border-[#26262b] bg-[#18181b] text-white'
                            : 'border-transparent text-zinc-400 hover:bg-[#141417] hover:text-zinc-100',
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <Icon
                            className={cn(
                              'h-4 w-4 shrink-0',
                              isActive ? 'text-[#05d7a0]' : 'text-zinc-500',
                            )}
                          />
                          {!collapsed && (
                            <span className="truncate">{item.label}</span>
                          )}
                        </>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          </nav>

          {/* Live SSE indicator + Borderless User & Collapse Footer */}
          <div className="space-y-2 border-t border-[#222226] p-2.5">
            {!collapsed && (
              <div className="flex items-center justify-between rounded-md border border-[#222226] bg-[#111113] px-2 py-1">
                <span className="flex items-center gap-2 text-[11px] text-zinc-400">
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      connected
                        ? 'bg-[#10b981] shadow-[0_0_6px_#10b981]'
                        : 'bg-zinc-600',
                    )}
                  />
                  {connected ? 'Live stream active' : 'Reconnecting...'}
                </span>
              </div>
            )}

            <div
              className={cn(
                'flex items-center gap-2',
                collapsed ? 'flex-col' : 'justify-between',
              )}
            >
              <div className="flex min-w-0 items-center gap-2">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#27272d] bg-[#18181b] text-xs font-semibold uppercase text-zinc-200">
                  {user.name.slice(0, 1)}
                </div>
                {!collapsed && (
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-zinc-200">
                      {user.name}
                    </p>
                    <p className="text-[10px] text-zinc-500">Administrator</p>
                  </div>
                )}
              </div>

              <div
                className={cn(
                  'flex items-center gap-1',
                  collapsed && 'flex-col',
                )}
              >
                <button
                  type="button"
                  onClick={handleLogout}
                  title="Sign out"
                  aria-label="Sign out"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-[#18181b] hover:text-zinc-200"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setCollapsed((c) => !c)}
                  title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                  aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-[#18181b] hover:text-zinc-200"
                >
                  {collapsed ? (
                    <PanelLeftOpen className="h-3.5 w-3.5" />
                  ) : (
                    <PanelLeftClose className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
          </div>
        </aside>

        {/* Right Shell: Sticky Topbar + Scrollable Main Content */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <Topbar
            monitorsCount={allMonitors.length}
            checkableCount={checkableCount}
            statusPagesCount={statusPagesData?.statusPages.length ?? 0}
            checkingAll={checkAllMutation.isPending}
            onCheckAll={() => checkAllMutation.mutate()}
            onAddMonitor={() => setAddMonitorOpen(true)}
          />

          <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5">
            <div className="mx-auto flex min-h-full max-w-[1440px] flex-col">
              <Outlet
                context={
                  {
                    openAddMonitor: () => setAddMonitorOpen(true),
                  } satisfies AdminOutletContext
                }
              />
            </div>
          </main>
        </div>

        <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
        <MonitorFormDialog open={addMonitorOpen} onOpenChange={setAddMonitorOpen} />
      </div>
    </TooltipProvider>
  );
}
