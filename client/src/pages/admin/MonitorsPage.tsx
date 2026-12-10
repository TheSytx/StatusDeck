import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { ACTIVE_MONITOR_TYPES, type MonitorSummary } from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';
import { formatRelativeTime, formatUptime } from '@/lib/format';
import { notify } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge } from '@/components/ui/status-badge';
import { MonitorFormDialog } from '@/components/admin/MonitorFormDialog';

export function MonitorsPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<MonitorSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MonitorSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['monitors'],
    queryFn: () => apiRequest<{ monitors: MonitorSummary[] }>('/api/monitors'),
  });

  const monitors = data?.monitors ?? [];
  const filtered = monitors.filter((m) => {
    if (typeFilter !== 'all' && m.type !== typeFilter) return false;
    if (statusFilter !== 'all') {
      const effective = m.paused ? 'paused' : m.status;
      if (effective !== statusFilter) return false;
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      const target = `${m.name} ${m.url ?? ''} ${m.host ?? ''}`.toLowerCase();
      if (!target.includes(q)) return false;
    }
    return true;
  });

  const handleTogglePause = async (m: MonitorSummary) => {
    try {
      await apiRequest(`/api/monitors/${m.id}/pause`, { method: 'POST' });
      await queryClient.invalidateQueries({ queryKey: ['monitors'] });
      notify.success(m.paused ? 'Monitor resumed' : 'Monitor paused');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Action failed');
    }
  };

  const handleCheckNow = async (m: MonitorSummary) => {
    try {
      await apiRequest(`/api/monitors/${m.id}/check-now`, { method: 'POST' });
      await queryClient.invalidateQueries({ queryKey: ['monitors'] });
      notify.success('Check completed');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Check failed');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/monitors/${deleteTarget.id}`, { method: 'DELETE' });
      await queryClient.invalidateQueries({ queryKey: ['monitors'] });
      notify.success('Monitor deleted');
      setDeleteTarget(null);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">Monitors</h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            HTTP/HTTPS, TCP, DNS, ICMP Ping, Docker, Databases, MQTT, gRPC, Push, and Incoming Webhooks.
          </p>
        </div>
      </div>

      {/* Standardized h-9 Toolbar */}
      {monitors.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search monitors..."
              className="pl-9"
            />
          </div>

          <div className="w-36">
            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger>
                <SelectValue placeholder="All Types" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Types</SelectItem>
                <SelectItem value="http">HTTP / HTTPS</SelectItem>
                <SelectItem value="tcp">TCP Port</SelectItem>
                <SelectItem value="dns">DNS Record</SelectItem>
                <SelectItem value="ping">ICMP Ping</SelectItem>
                <SelectItem value="docker">Docker Container</SelectItem>
                <SelectItem value="postgres">PostgreSQL</SelectItem>
                <SelectItem value="mysql">MySQL / MariaDB</SelectItem>
                <SelectItem value="redis">Redis</SelectItem>
                <SelectItem value="mongodb">MongoDB</SelectItem>
                <SelectItem value="mssql">MSSQL</SelectItem>
                <SelectItem value="mqtt">MQTT Broker</SelectItem>
                <SelectItem value="grpc">gRPC Health</SelectItem>
                <SelectItem value="push">Push Heartbeat</SelectItem>
                <SelectItem value="webhook">Incoming Webhook</SelectItem>
                <SelectItem value="agent_docker">Agent Docker</SelectItem>
                <SelectItem value="agent_systemd">Agent systemd</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="w-36">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger>
                <SelectValue placeholder="All Statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="up">Up</SelectItem>
                <SelectItem value="degraded">Degraded</SelectItem>
                <SelectItem value="down">Down</SelectItem>
                <SelectItem value="maintenance">Maintenance</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="paused">Paused</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      )}

      {/* List */}
      <div className="rounded-lg border border-[#222226] bg-[#111113] overflow-hidden">
        {isLoading ? (
          <div className="flex items-center justify-center py-14">
            <Spinner className="text-[#05d7a0]" />
          </div>
        ) : monitors.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-14 px-4 text-center">
            <Activity className="h-8 w-8 text-zinc-600" />
            <h3 className="mt-3 text-sm font-medium text-zinc-200">No monitors yet</h3>
            <p className="mt-1 max-w-sm text-xs text-zinc-500">
              Start monitoring your APIs, servers, DNS records, or cron jobs in seconds.
            </p>
            <Button
              className="mt-4"
              onClick={() => {
                setEditing(null);
                setDialogOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              Add Monitor
            </Button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center text-sm text-zinc-500">
            No monitors match your filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#222226] text-[10px] uppercase tracking-wider text-zinc-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Name</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Type</th>
                  <th className="px-4 py-2.5 font-medium">Latency</th>
                  <th className="px-4 py-2.5 font-medium">24h Uptime</th>
                  <th className="px-4 py-2.5 font-medium">Last Check</th>
                  <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222226]">
                {filtered.map((m) => (
                  <tr key={m.id} className="transition-colors hover:bg-[#18181b]">
                    <td className="px-4 py-3">
                      <Link
                        to={`/monitors/${m.id}`}
                        className="font-medium text-zinc-100 hover:text-[#05d7a0]"
                      >
                        {m.name}
                      </Link>
                      <div className="max-w-xs truncate font-mono text-xs text-zinc-500">
                        {m.url ||
                          (m.type === 'agent_docker'
                            ? `agent://${m.config?.agentName || m.host || 'agent'}/docker/${m.config?.serviceName || m.config?.containerName || m.name}`
                            : m.type === 'agent_systemd'
                              ? `agent://${m.config?.agentName || m.host || 'agent'}/systemd/${m.config?.serviceName || m.name}`
                              : m.type === 'docker'
                                ? `docker://${m.config?.containerName || m.host || 'container'}`
                                : m.host
                                  ? `${m.host}${m.port ? `:${m.port}` : ''}`
                                  : m.config?.hasConnectionString
                                    ? 'Encrypted connection string'
                                    : 'Passive endpoint')}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={m.paused ? 'paused' : m.status} />
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.5 font-mono text-[11px] uppercase text-zinc-300">
                        {m.type}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-zinc-300">
                      {m.lastResponseTimeMs !== null ? `${m.lastResponseTimeMs} ms` : '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-zinc-300">
                      {formatUptime(m.uptime24h)}
                    </td>
                    <td className="px-4 py-3 text-xs text-zinc-400">
                      {formatRelativeTime(m.lastCheckedAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" aria-label="Monitor actions">
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {(ACTIVE_MONITOR_TYPES as readonly string[]).includes(m.type) && (
                            <DropdownMenuItem onSelect={() => void handleCheckNow(m)}>
                              <RefreshCw className="h-3.5 w-3.5" />
                              Check Now
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem onSelect={() => void handleTogglePause(m)}>
                            {m.paused ? (
                              <>
                                <Play className="h-3.5 w-3.5" />
                                Resume
                              </>
                            ) : (
                              <>
                                <Pause className="h-3.5 w-3.5" />
                                Pause
                              </>
                            )}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => {
                              setEditing(m);
                              setDialogOpen(true);
                            }}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="text-[#ef4444] focus:text-[#ef4444]"
                            onSelect={() => setDeleteTarget(m)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <MonitorFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        editMonitor={editing}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Delete Monitor"
        description={`Are you sure you want to permanently delete "${deleteTarget?.name}" and all of its check history?`}
        confirmLabel="Delete Monitor"
        destructive
        loading={deleting}
        onConfirm={handleDelete}
      />
    </div>
  );
}
