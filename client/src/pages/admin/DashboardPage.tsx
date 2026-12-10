import { Link, useOutletContext } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Clock,
  ExternalLink,
  Globe,
  Plus,
  Wrench,
} from 'lucide-react';
import type { MonitorSummary } from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';
import { formatRelativeTime, formatUptime } from '@/lib/format';
import type { AdminOutletContext } from '@/components/admin/AdminLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/status-badge';

export function DashboardPage() {
  const { openAddMonitor } = useOutletContext<AdminOutletContext>();

  const { data: monitorsData, isLoading: loadingMonitors } = useQuery({
    queryKey: ['monitors'],
    queryFn: () => apiRequest<{ monitors: MonitorSummary[] }>('/api/monitors'),
  });

  const { data: incidentsData } = useQuery({
    queryKey: ['incidents'],
    queryFn: () =>
      apiRequest<{
        incidents: Array<{
          id: string;
          title: string;
          status: string;
          impact: string;
          statusPageName: string;
          startedAt: number;
        }>;
      }>('/api/incidents'),
  });

  const { data: pagesData } = useQuery({
    queryKey: ['status-pages'],
    queryFn: () =>
      apiRequest<{
        statusPages: Array<{
          id: string;
          name: string;
          slug: string;
          customDomain: string | null;
          brandColor: string;
          language: string;
          theme: string;
          componentCount: number;
          subscriberCount: number;
        }>;
      }>('/api/status-pages'),
  });

  const { data: maintData } = useQuery({
    queryKey: ['maintenances'],
    queryFn: () =>
      apiRequest<{
        maintenances: Array<{
          id: string;
          title: string;
          status: string;
          statusPageName: string;
          scheduledStart: number;
          scheduledEnd: number;
        }>;
      }>('/api/maintenances'),
  });

  if (loadingMonitors) {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-24 animate-pulse rounded-lg border border-[#222226] bg-[#111113]"
            />
          ))}
        </div>
        <div className="h-64 animate-pulse rounded-lg border border-[#222226] bg-[#111113]" />
      </div>
    );
  }

  const monitors = monitorsData?.monitors ?? [];
  const statusPages = pagesData?.statusPages ?? [];
  const upCount = monitors.filter((m) => m.status === 'up').length;
  const downCount = monitors.filter((m) => m.status === 'down').length;
  const degradedCount = monitors.filter((m) => m.status === 'degraded').length;
  const activeIncidents = (incidentsData?.incidents ?? []).filter(
    (i) => i.status !== 'resolved',
  );
  const activeMaint = (maintData?.maintenances ?? []).filter(
    (m) => m.status !== 'completed',
  );

  const avgLatencyValues = monitors
    .map((m) => m.lastResponseTimeMs)
    .filter((v): v is number => v !== null && v > 0);
  const avgLatency =
    avgLatencyValues.length > 0
      ? Math.round(avgLatencyValues.reduce((a, b) => a + b, 0) / avgLatencyValues.length)
      : null;

  return (
    <div className="space-y-5">
      {/* Page Title */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
            Dashboard
          </h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            Real-time uptime overview across HTTP, TCP, DNS, heartbeat, and webhook monitors.
          </p>
        </div>
        {downCount > 0 && (
          <span className="rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] font-medium text-red-400">
            {downCount} monitor{downCount === 1 ? '' : 's'} currently down
          </span>
        )}
      </div>

      {/* KPI Strip — identical spacing, top-right icon, tabular-nums mono figure */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-400">
                Monitors Online
              </span>
              <Activity className="h-4 w-4 text-[#05d7a0]" />
            </div>
            <div className="mt-2 flex items-baseline gap-2.5">
              <span className="font-mono text-2xl font-bold tabular-nums text-zinc-100">
                {upCount}/{monitors.length}
              </span>
              {downCount > 0 ? (
                <span className="text-xs text-red-400">{downCount} down</span>
              ) : degradedCount > 0 ? (
                <span className="text-xs text-amber-400">{degradedCount} degraded</span>
              ) : (
                <span className="text-xs text-zinc-500">
                  {monitors.length === 0 ? 'no monitors' : 'healthy'}
                </span>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-400">
                Active Incidents
              </span>
              <AlertTriangle
                className={`h-4 w-4 ${activeIncidents.length > 0 ? 'text-[#ef4444]' : 'text-zinc-400'}`}
              />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold tabular-nums text-zinc-100">
                {activeIncidents.length}
              </span>
              <span className="text-xs text-zinc-500">open</span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-400">
                Avg Response Time
              </span>
              <Clock className="h-4 w-4 text-zinc-400" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold tabular-nums text-zinc-100">
                {avgLatency !== null ? `${avgLatency}` : '—'}
              </span>
              {avgLatency !== null && (
                <span className="text-xs text-zinc-500">ms</span>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-400">
                Status Pages
              </span>
              <Globe className="h-4 w-4 text-zinc-400" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold tabular-nums text-zinc-100">
                {statusPages.length}
              </span>
              <span
                className={`text-xs ${statusPages.length > 0 ? 'text-[#05d7a0]' : 'text-zinc-500'}`}
              >
                published
              </span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Onboarding Banner when 0 monitors (single primary CTA on page) */}
      {monitors.length === 0 && (
        <Card className="border-[#10b981]/30">
          <CardContent className="flex flex-col items-start justify-between gap-4 p-5 sm:flex-row sm:items-center">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-zinc-100">
                Add your first uptime monitor in 30 seconds
              </h2>
              <p className="text-xs text-zinc-400">
                Track HTTP/HTTPS endpoints, TCP ports, DNS records, Push heartbeats, or Incoming Webhooks with automatic incident timelines.
              </p>
            </div>
            <Button onClick={openAddMonitor}>
              <Plus className="h-4 w-4" />
              Add Monitor
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Main Asymmetric Grid: 2/3 Monitor Health + 1/3 Status Pages */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Monitor Health</CardTitle>
            <Link
              to="/monitors"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#05d7a0] hover:underline"
            >
              View all
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <div className="divide-y divide-[#222226]">
            {monitors.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <Activity className="h-8 w-8 text-zinc-600" />
                <p className="mt-2 text-xs font-medium text-zinc-300">
                  No monitors configured yet
                </p>
                <p className="mt-1 text-[11px] text-zinc-500">
                  Create a monitor to start collecting live response times and 90-day uptime bars.
                </p>
              </div>
            ) : (
              monitors.slice(0, 8).map((m) => (
                <Link
                  key={m.id}
                  to={`/monitors/${m.id}`}
                  className="flex items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-[#18181b]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-xs font-semibold text-zinc-100">
                        {m.name}
                      </span>
                      <span className="rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.5 font-mono text-[10px] uppercase text-zinc-400">
                        {m.type}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-zinc-500">
                      {m.url || (m.host ? `${m.host}${m.port ? `:${m.port}` : ''}` : m.type)}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-4">
                    <div className="hidden text-right sm:block">
                      <div className="font-mono text-xs tabular-nums text-zinc-200">
                        {m.lastResponseTimeMs !== null ? `${m.lastResponseTimeMs} ms` : '—'}
                      </div>
                      <div className="text-[11px] text-zinc-500">
                        {formatRelativeTime(m.lastCheckedAt)}
                      </div>
                    </div>
                    <div className="hidden w-16 text-right md:block">
                      <div className="font-mono text-xs tabular-nums text-zinc-200">
                        {formatUptime(m.uptime24h)}
                      </div>
                      <div className="text-[11px] text-zinc-500">24h</div>
                    </div>
                    <StatusBadge status={m.paused ? 'paused' : m.status} />
                  </div>
                </Link>
              ))
            )}
          </div>
        </Card>

        {/* Right 1/3: Status Pages Summary */}
        <Card>
          <CardHeader>
            <CardTitle>Status Pages</CardTitle>
            <Link
              to="/status-pages"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#05d7a0] hover:underline"
            >
              Manage
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <div className="divide-y divide-[#222226]">
            {statusPages.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
                <Globe className="h-8 w-8 text-zinc-600" />
                <p className="mt-2 text-xs font-medium text-zinc-300">
                  No status pages yet
                </p>
                <p className="mt-1 text-[11px] text-zinc-500">
                  Publish a branded public page with custom domain support.
                </p>
              </div>
            ) : (
              statusPages.slice(0, 6).map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[#18181b]"
                >
                  <Link to={`/status-pages/${p.id}`} className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: p.brandColor }}
                      />
                      <span className="truncate text-xs font-semibold text-zinc-100">
                        {p.name}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-zinc-500">
                      {p.customDomain || `/s/${p.slug}`} · {p.componentCount} comp
                    </p>
                  </Link>
                  <a
                    href={p.customDomain?.trim() ? `https://${p.customDomain.trim()}` : `/s/${p.slug}`}
                    target="_blank"
                    rel="noreferrer"
                    title="Open public status page"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-[#222226] hover:text-zinc-200"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>

      {/* Bottom Split: Active Incidents & Scheduled Maintenance */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-zinc-400" />
              <CardTitle>Active Incidents</CardTitle>
            </div>
            <Link
              to="/incidents"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#05d7a0] hover:underline"
            >
              Manage
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <div className="divide-y divide-[#222226]">
            {activeIncidents.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-zinc-500">
                No active incidents at the moment.
              </div>
            ) : (
              activeIncidents.slice(0, 5).map((inc) => (
                <div
                  key={inc.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[#18181b]"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-zinc-100">
                      {inc.title}
                    </div>
                    <div className="mt-0.5 text-[11px] text-zinc-500">
                      {inc.statusPageName} · {formatRelativeTime(inc.startedAt)}
                    </div>
                  </div>
                  <StatusBadge status={inc.status as 'investigating'} />
                </div>
              ))
            )}
          </div>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Wrench className="h-4 w-4 text-zinc-400" />
              <CardTitle>Scheduled Maintenance</CardTitle>
            </div>
            <Link
              to="/maintenance"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#05d7a0] hover:underline"
            >
              Manage
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <div className="divide-y divide-[#222226]">
            {activeMaint.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-zinc-500">
                No active or upcoming maintenance windows.
              </div>
            ) : (
              activeMaint.slice(0, 5).map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[#18181b]"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-zinc-100">
                      {m.title}
                    </div>
                    <div className="mt-0.5 text-[11px] text-zinc-500">
                      {m.statusPageName} · {new Date(m.scheduledStart).toLocaleString()}
                    </div>
                  </div>
                  <StatusBadge status={m.status as 'scheduled'} />
                </div>
              ))
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
