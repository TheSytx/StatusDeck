import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Copy,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ACTIVE_MONITOR_TYPES, type DailyStatBar, type MonitorSummary } from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';
import { formatDateTime, formatRelativeTime, formatUptime } from '@/lib/format';
import { notify } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge } from '@/components/ui/status-badge';
import { MonitorFormDialog } from '@/components/admin/MonitorFormDialog';
import { UptimeBar90d } from '@/components/public/UptimeBar90d';

export function MonitorDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [checkingNow, setCheckingNow] = useState(false);
  const [uptimeOverlayActive, setUptimeOverlayActive] = useState(false);
  const [badgeTheme, setBadgeTheme] = useState<'light' | 'dark'>('light');
  const [badgeSize, setBadgeSize] = useState<'sm' | 'md' | 'lg'>('sm');

  const { data: monData, isLoading } = useQuery({
    queryKey: ['monitor', id],
    queryFn: () => apiRequest<{ monitor: MonitorSummary }>(`/api/monitors/${id}`),
    enabled: Boolean(id),
  });

  const { data: dailyData } = useQuery({
    queryKey: ['monitor-daily', id],
    queryFn: () => apiRequest<{ dailyBars: DailyStatBar[] }>(`/api/monitors/${id}/daily-stats`),
    enabled: Boolean(id),
  });

  const { data: checksData } = useQuery({
    queryKey: ['monitor-checks', id],
    queryFn: () =>
      apiRequest<{
        checks: Array<{
          id: number;
          status: string;
          statusCode: number | null;
          responseTimeMs: number | null;
          errorMessage: string | null;
          checkedAt: number;
        }>;
      }>(`/api/monitors/${id}/checks?limit=60`),
    enabled: Boolean(id),
  });

  const monitor = monData?.monitor;
  const checks = checksData?.checks ?? [];
  const chartData = [...checks]
    .reverse()
    .map((c) => ({
      time: new Date(c.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      ms: c.responseTimeMs ?? 0,
    }));

  const handleCheckNow = async () => {
    if (!id) return;
    setCheckingNow(true);
    try {
      await apiRequest(`/api/monitors/${id}/check-now`, { method: 'POST' });
      await queryClient.invalidateQueries({ queryKey: ['monitor', id] });
      await queryClient.invalidateQueries({ queryKey: ['monitor-checks', id] });
      await queryClient.invalidateQueries({ queryKey: ['monitor-daily', id] });
      notify.success('Manual check completed');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Check failed');
    } finally {
      setCheckingNow(false);
    }
  };

  const handleTogglePause = async () => {
    if (!id || !monitor) return;
    try {
      await apiRequest(`/api/monitors/${id}/pause`, { method: 'POST' });
      await queryClient.invalidateQueries({ queryKey: ['monitor', id] });
      notify.success(monitor.paused ? 'Monitor resumed' : 'Monitor paused');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Action failed');
    }
  };

  const handleDelete = async () => {
    if (!id) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/monitors/${id}`, { method: 'DELETE' });
      await queryClient.invalidateQueries({ queryKey: ['monitors'] });
      notify.success('Monitor deleted');
      navigate('/monitors', { replace: true });
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  const copyText = (text: string) => {
    void navigator.clipboard.writeText(text);
    notify.success('Copied to clipboard');
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner className="text-[#05d7a0]" />
      </div>
    );
  }

  if (!monitor) {
    return (
      <div className="space-y-4">
        <Link to="/monitors" className="inline-flex items-center gap-1.5 text-sm text-zinc-400 hover:text-zinc-100">
          <ArrowLeft className="h-4 w-4" />
          Back to Monitors
        </Link>
        <div className="rounded-lg border border-[#222226] bg-[#111113] p-8 text-center text-sm text-zinc-400">
          Monitor not found.
        </div>
      </div>
    );
  }

  const endpointUrl = monitor.pushToken
    ? `${window.location.origin}/api/${monitor.type === 'push' ? 'push' : 'webhook'}/${monitor.pushToken}`
    : null;

  const tlsDays = monitor.tlsExpiresAt
    ? Math.floor((monitor.tlsExpiresAt - Date.now()) / 86_400_000)
    : null;

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/monitors"
          className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Monitors
        </Link>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-semibold text-zinc-100">{monitor.name}</h1>
            <StatusBadge status={monitor.paused ? 'paused' : monitor.status} />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(ACTIVE_MONITOR_TYPES as readonly string[]).includes(monitor.type) && (
              <Button variant="secondary" onClick={handleCheckNow} disabled={checkingNow}>
                {checkingNow ? <Spinner /> : <RefreshCw className="h-4 w-4" />}
                Check Now
              </Button>
            )}
            <Button variant="secondary" onClick={handleTogglePause}>
              {monitor.paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
              {monitor.paused ? 'Resume' : 'Pause'}
            </Button>
            <Button variant="secondary" onClick={() => setEditOpen(true)}>
              <Pencil className="h-4 w-4" />
              Edit
            </Button>
            <Button variant="destructive" onClick={() => setDeleteOpen(true)}>
              <Trash2 className="h-4 w-4" />
              Delete
            </Button>
          </div>
        </div>
      </div>

      {/* Push / Incoming Webhook URL Banner */}
      {endpointUrl && (
        <div className="rounded-lg border border-[#222226] bg-[#111113] p-4">
          <div className="text-xs font-medium text-zinc-300">
            {monitor.type === 'push' ? 'Heartbeat Push URL' : 'Incoming Webhook Endpoint'}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <code className="flex-1 truncate rounded-md border border-[#222226] bg-[#09090b] px-3 py-2 font-mono text-xs text-[#05d7a0]">
              {endpointUrl}
            </code>
            <Button variant="secondary" onClick={() => copyText(endpointUrl)}>
              <Copy className="h-4 w-4" />
              Copy
            </Button>
          </div>
          {monitor.type === 'webhook' && (
            <p className="mt-2 font-mono text-[11px] text-zinc-500">
              POST JSON: {'{"status": "up" | "degraded" | "down", "message": "optional", "responseTimeMs": 120}'}
            </p>
          )}
        </div>
      )}

      {/* Key Metrics */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-lg border border-[#222226] bg-[#111113] p-4">
          <div className="text-xs text-zinc-400">Current Latency</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-zinc-100">
            {monitor.lastResponseTimeMs !== null ? `${monitor.lastResponseTimeMs} ms` : '—'}
          </div>
        </div>
        <div className="rounded-lg border border-[#222226] bg-[#111113] p-4">
          <div className="text-xs text-zinc-400">24h Uptime</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-zinc-100">
            {formatUptime(monitor.uptime24h)}
          </div>
        </div>
        <div className="rounded-lg border border-[#222226] bg-[#111113] p-4">
          <div className="text-xs text-zinc-400">90d Uptime</div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-zinc-100">
            {formatUptime(monitor.uptime90d)}
          </div>
        </div>
        <div className="rounded-lg border border-[#222226] bg-[#111113] p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>{tlsDays !== null ? 'TLS Certificate' : 'Last Check'}</span>
            {tlsDays !== null && <ShieldCheck className="h-4 w-4 text-[#05d7a0]" />}
          </div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-zinc-100">
            {tlsDays !== null ? `${tlsDays}d left` : formatRelativeTime(monitor.lastCheckedAt)}
          </div>
        </div>
      </div>

      {/* 90-day Bar (overflow-visible + dynamic z-40 so floating Day Detail Panel overlays cleanly) */}
      {dailyData?.dailyBars && (
        <div
          className={`relative overflow-visible rounded-lg border border-[#222226] bg-[#111113] p-4 ${
            uptimeOverlayActive ? 'z-40' : 'z-0'
          }`}
        >
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-medium text-zinc-100">90-Day Uptime History</h2>
            <span
              className={`font-mono text-xs font-medium ${
                monitor.uptime90d !== null ? 'text-[#05d7a0]' : 'text-zinc-500'
              }`}
            >
              {formatUptime(monitor.uptime90d)}
            </span>
          </div>
          <UptimeBar90d
            bars={dailyData.dailyBars}
            theme="dark"
            onActiveChange={setUptimeOverlayActive}
          />
        </div>
      )}

      {/* Latency Chart */}
      <div className="rounded-lg border border-[#222226] bg-[#111113] p-4">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-medium text-zinc-100">Recent Response Time (ms)</h2>
          <span className="text-xs text-zinc-500">Last {chartData.length} checks</span>
        </div>
        {chartData.length === 0 ? (
          <div className="py-10 text-center text-xs text-zinc-500">
            Waiting for initial check data.
          </div>
        ) : (
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <CartesianGrid stroke="#222226" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="time" stroke="#71717a" fontSize={11} tickLine={false} />
                <YAxis stroke="#71717a" fontSize={11} tickLine={false} width={44} />
                <RechartsTooltip
                  contentStyle={{
                    backgroundColor: '#111113',
                    border: '1px solid #222226',
                    borderRadius: '6px',
                    fontSize: '12px',
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="ms"
                  name="Response (ms)"
                  stroke="#05d7a0"
                  strokeWidth={2}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Embeddable Modern Pill SVG Badges */}
      <div className="space-y-4 rounded-xl border border-[#222226] bg-[#111113] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-medium text-zinc-100">Embeddable SVG Badges</h2>
            <p className="text-xs text-zinc-500">
              Modern pill SVG badges for READMEs, documentation, and internal dashboards.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-[#222226] bg-[#09090b] p-1">
              {(
                [
                  { value: 'light', label: 'Light' },
                  { value: 'dark', label: 'Dark' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setBadgeTheme(opt.value)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    badgeTheme === opt.value
                      ? 'border-[#2e2e36] bg-[#1c1c21] text-zinc-100'
                      : 'border-transparent text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-[#222226] bg-[#09090b] p-1">
              {(
                [
                  { value: 'sm', label: 'Small' },
                  { value: 'md', label: 'Medium' },
                  { value: 'lg', label: 'Large' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setBadgeSize(opt.value)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    badgeSize === opt.value
                      ? 'border-[#2e2e36] bg-[#1c1c21] text-zinc-100'
                      : 'border-transparent text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {[
            {
              title: 'Status',
              url: `${window.location.origin}/api/v1/public/monitors/${monitor.id}/badge/status.svg?theme=${badgeTheme}&size=${badgeSize}`,
            },
            {
              title: 'Uptime (24h)',
              url: `${window.location.origin}/api/v1/public/monitors/${monitor.id}/badge/uptime.svg?window=24h&theme=${badgeTheme}&size=${badgeSize}`,
            },
            {
              title: 'Uptime (90d)',
              url: `${window.location.origin}/api/v1/public/monitors/${monitor.id}/badge/uptime.svg?window=90d&theme=${badgeTheme}&size=${badgeSize}`,
            },
            {
              title: 'Latency',
              url: `${window.location.origin}/api/v1/public/monitors/${monitor.id}/badge/latency.svg?theme=${badgeTheme}&size=${badgeSize}`,
            },
          ].map((badge) => (
            <div
              key={badge.title}
              className="flex flex-col justify-between gap-2.5 rounded-lg border border-[#222226] bg-[#09090b] p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-300">{badge.title}</span>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => copyText(badge.url)}
                  >
                    <Copy className="h-3 w-3" />
                    URL
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => copyText(`![${monitor.name} ${badge.title}](${badge.url})`)}
                  >
                    <Copy className="h-3 w-3" />
                    MD
                  </Button>
                </div>
              </div>
              <div
                className={`flex min-h-[58px] items-center justify-center rounded-md border border-[#222226] px-3 py-2 ${
                  badgeTheme === 'light' ? 'bg-[#ffffff]' : 'bg-[#09090b]'
                }`}
              >
                <img
                  key={badge.url}
                  src={badge.url}
                  alt={`${monitor.name} ${badge.title}`}
                  style={{ height: badgeSize === 'lg' ? '46px' : badgeSize === 'md' ? '40px' : '34px' }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Recent Checks Table */}
      <div className="rounded-lg border border-[#222226] bg-[#111113] overflow-hidden">
        <div className="border-b border-[#222226] px-4 py-3 text-sm font-medium text-zinc-100">
          Recent Checks
        </div>
        {checks.length === 0 ? (
          <div className="py-8 text-center text-xs text-zinc-500">No checks recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#222226] bg-[#09090b] text-zinc-400">
                <tr>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">HTTP Code</th>
                  <th className="px-4 py-2.5">Latency</th>
                  <th className="px-4 py-2.5">Message</th>
                  <th className="px-4 py-2.5 text-right">Checked At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222226]">
                {checks.slice(0, 25).map((c) => (
                  <tr key={c.id} className="hover:bg-[#18181b]">
                    <td className="px-4 py-2.5">
                      <StatusBadge status={c.status as 'up'} />
                    </td>
                    <td className="px-4 py-2.5 font-mono text-zinc-300">{c.statusCode ?? '—'}</td>
                    <td className="px-4 py-2.5 font-mono text-zinc-300">
                      {c.responseTimeMs !== null ? `${c.responseTimeMs} ms` : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-zinc-400 max-w-md truncate">
                      {c.errorMessage || 'OK'}
                    </td>
                    <td className="px-4 py-2.5 text-right text-zinc-400">
                      {formatDateTime(c.checkedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <MonitorFormDialog open={editOpen} onOpenChange={setEditOpen} editMonitor={monitor} />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete Monitor"
        description={`Are you sure you want to delete "${monitor.name}"?`}
        confirmLabel="Delete Monitor"
        loading={deleting}
        onConfirm={handleDelete}
      />
    </div>
  );
}
