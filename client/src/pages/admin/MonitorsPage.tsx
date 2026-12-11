import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowUpDown,
  Check,
  Minus,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { ACTIVE_MONITOR_TYPES, type MonitorSummary, type MonitorType } from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';
import { formatRelativeTime, formatUptime } from '@/lib/format';
import { notify } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { FormToggleField } from '@/components/ui/form-toggle';
import { Input, Label } from '@/components/ui/input';
import { MultiSelectDropdown, type MultiSelectOption } from '@/components/ui/multi-select';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge } from '@/components/ui/status-badge';
import { Switch } from '@/components/ui/switch';
import { MonitorFormDialog } from '@/components/admin/MonitorFormDialog';

const MONITOR_TYPE_LABELS: Record<MonitorType, string> = {
  http: 'HTTP',
  tcp: 'TCP',
  dns: 'DNS',
  ping: 'Ping',
  docker: 'Docker',
  postgres: 'PostgreSQL',
  mysql: 'MySQL',
  redis: 'Redis',
  mongodb: 'MongoDB',
  mssql: 'MSSQL',
  mqtt: 'MQTT',
  grpc: 'gRPC',
  push: 'Push',
  webhook: 'Webhook',
  agent_docker: 'Docker (Agent)',
  agent_systemd: 'systemd',
};

type MonitorSortMode =
  | 'name_asc'
  | 'status_down'
  | 'latency_desc'
  | 'uptime_asc'
  | 'last_checked';

interface BulkActionResponse {
  ok: boolean;
  action: 'check' | 'pause' | 'resume' | 'delete' | 'update';
  affected: number;
  skipped: number;
}

interface AlertChannelLite {
  id: string;
  name: string;
  type: string;
}

function statusSortWeight(m: MonitorSummary): number {
  if (m.paused) return 5;
  switch (m.status) {
    case 'down':
      return 0;
    case 'degraded':
      return 1;
    case 'maintenance':
      return 2;
    case 'pending':
      return 3;
    case 'up':
    default:
      return 4;
  }
}

export function MonitorsPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState<MonitorSortMode>('status_down');

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<MonitorSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MonitorSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Multi-select & bulk state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const lastClickedIdRef = useRef<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState<'check' | 'pause' | 'resume' | 'delete' | 'update' | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);

  // Bulk Edit form state (opt-in per field so untouched fields are preserved)
  const [applyAutoIncident, setApplyAutoIncident] = useState(false);
  const [bulkAutoIncident, setBulkAutoIncident] = useState(true);
  const [applyChannels, setApplyChannels] = useState(false);
  const [bulkChannelIds, setBulkChannelIds] = useState<string[]>([]);
  const [applyInterval, setApplyInterval] = useState(false);
  const [bulkIntervalSeconds, setBulkIntervalSeconds] = useState('60');

  // Sticky Bulk Action Bar smooth mount/unmount animation (matches UnsavedChangesBar)
  const [barShouldRender, setBarShouldRender] = useState(false);
  const [barVisible, setBarVisible] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['monitors'],
    queryFn: () => apiRequest<{ monitors: MonitorSummary[] }>('/api/monitors'),
  });

  const { data: channelsData } = useQuery({
    queryKey: ['alert-channels'],
    queryFn: () => apiRequest<{ alertChannels: AlertChannelLite[] }>('/api/alert-channels'),
    enabled: bulkEditOpen,
  });

  const alertChannelOptions = useMemo<MultiSelectOption[]>(
    () =>
      (channelsData?.alertChannels ?? []).map((ch) => ({
        value: ch.id,
        label: ch.name,
        group: ch.type.toUpperCase(),
      })),
    [channelsData],
  );

  const monitors = data?.monitors ?? [];

  // Keep selection clean if monitors are deleted via SSE or another action
  useEffect(() => {
    if (selectedIds.size === 0) return;
    const valid = new Set(monitors.map((m) => m.id));
    let changed = false;
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (valid.has(id)) next.add(id);
      else changed = true;
    }
    if (changed) setSelectedIds(next);
  }, [monitors, selectedIds]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = monitors.filter((m) => {
      if (typeFilter !== 'all' && m.type !== typeFilter) return false;
      if (statusFilter !== 'all') {
        const effective = m.paused ? 'paused' : m.status;
        if (effective !== statusFilter) return false;
      }
      if (q) {
        const target = `${m.name} ${m.url ?? ''} ${m.host ?? ''} ${m.config?.serviceName ?? ''} ${m.config?.agentName ?? ''}`.toLowerCase();
        if (!target.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'name_asc':
          return a.name.localeCompare(b.name);
        case 'latency_desc': {
          const la = a.lastResponseTimeMs ?? -1;
          const lb = b.lastResponseTimeMs ?? -1;
          if (la !== lb) return lb - la;
          return a.name.localeCompare(b.name);
        }
        case 'uptime_asc': {
          const ua = a.uptime24h ?? 101;
          const ub = b.uptime24h ?? 101;
          if (ua !== ub) return ua - ub;
          return a.name.localeCompare(b.name);
        }
        case 'last_checked': {
          const ca = a.lastCheckedAt ?? 0;
          const cb = b.lastCheckedAt ?? 0;
          if (ca !== cb) return cb - ca;
          return a.name.localeCompare(b.name);
        }
        case 'status_down':
        default: {
          const wa = statusSortWeight(a);
          const wb = statusSortWeight(b);
          if (wa !== wb) return wa - wb;
          return a.name.localeCompare(b.name);
        }
      }
    });
  }, [monitors, search, typeFilter, statusFilter, sortBy]);

  const selectedMonitors = useMemo(
    () => monitors.filter((m) => selectedIds.has(m.id)),
    [monitors, selectedIds],
  );
  const selectedCount = selectedMonitors.length;

  const visibleSelectedCount = useMemo(
    () => filtered.reduce((acc, m) => acc + (selectedIds.has(m.id) ? 1 : 0), 0),
    [filtered, selectedIds],
  );
  const allVisibleSelected = filtered.length > 0 && visibleSelectedCount === filtered.length;
  const someVisibleSelected = visibleSelectedCount > 0 && visibleSelectedCount < filtered.length;

  const hasPausedSelected = selectedMonitors.some((m) => m.paused);
  const hasRunningSelected = selectedMonitors.some((m) => !m.paused);
  const selectedAgentCount = selectedMonitors.filter(
    (m) => m.type === 'agent_docker' || m.type === 'agent_systemd',
  ).length;

  // Smooth slide+fade transition for sticky Bulk Action Bar
  useEffect(() => {
    if (selectedCount > 0) {
      setBarShouldRender(true);
      const rafId = window.requestAnimationFrame(() => setBarVisible(true));
      return () => window.cancelAnimationFrame(rafId);
    }
    setBarVisible(false);
    const timer = window.setTimeout(() => setBarShouldRender(false), 200);
    return () => window.clearTimeout(timer);
  }, [selectedCount]);

  // Esc clears selection when no modal is open
  useEffect(() => {
    if (selectedCount === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !dialogOpen &&
        !bulkEditOpen &&
        !bulkDeleteOpen &&
        !deleteTarget
      ) {
        setSelectedIds(new Set());
        lastClickedIdRef.current = null;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedCount, dialogOpen, bulkEditOpen, bulkDeleteOpen, deleteTarget]);

  const clearSelection = () => {
    setSelectedIds(new Set());
    lastClickedIdRef.current = null;
  };

  const handleToggleAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const m of filtered) next.delete(m.id);
      } else {
        for (const m of filtered) next.add(m.id);
      }
      return next;
    });
    lastClickedIdRef.current = null;
  };

  const handleRowCheckboxClick = (e: MouseEvent, monitorId: string, rowIdx: number) => {
    e.stopPropagation();
    const isShift = e.shiftKey;
    const anchorId = lastClickedIdRef.current;

    if (isShift && anchorId) {
      const anchorIdx = filtered.findIndex((m) => m.id === anchorId);
      if (anchorIdx !== -1) {
        const start = Math.min(anchorIdx, rowIdx);
        const end = Math.max(anchorIdx, rowIdx);
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (let i = start; i <= end; i++) {
            next.add(filtered[i].id);
          }
          return next;
        });
        lastClickedIdRef.current = monitorId;
        return;
      }
    }

    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(monitorId)) next.delete(monitorId);
      else next.add(monitorId);
      return next;
    });
    lastClickedIdRef.current = monitorId;
  };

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
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['monitors'] }),
        queryClient.invalidateQueries({ queryKey: ['agents'] }),
      ]);
      notify.success('Monitor deleted');
      setDeleteTarget(null);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  const runBulkAction = async (
    action: 'check' | 'pause' | 'resume' | 'delete',
  ) => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkBusy(action);
    try {
      const res = await apiRequest<BulkActionResponse>('/api/monitors/bulk', {
        method: 'POST',
        body: JSON.stringify({ ids, action }),
      });

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['monitors'] }),
        ...(action === 'delete' ? [queryClient.invalidateQueries({ queryKey: ['agents'] })] : []),
      ]);

      if (action === 'check') {
        if (res.affected === 0 && res.skipped > 0) {
          notify.info(
            `Skipped ${res.skipped} monitor${res.skipped === 1 ? '' : 's'} (agent, passive, or paused)`,
          );
        } else if (res.skipped > 0) {
          notify.success(
            `Checked ${res.affected} monitor${res.affected === 1 ? '' : 's'} (${res.skipped} agent/passive skipped)`,
          );
        } else {
          notify.success(`Checked ${res.affected} monitor${res.affected === 1 ? '' : 's'}`);
        }
      } else if (action === 'pause') {
        notify.success(`Paused ${res.affected} monitor${res.affected === 1 ? '' : 's'}`);
      } else if (action === 'resume') {
        notify.success(`Resumed ${res.affected} monitor${res.affected === 1 ? '' : 's'}`);
      } else if (action === 'delete') {
        notify.success(`Deleted ${res.affected} monitor${res.affected === 1 ? '' : 's'}`);
        setBulkDeleteOpen(false);
      }

      clearSelection();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Bulk action failed');
    } finally {
      setBulkBusy(null);
    }
  };

  const openBulkEdit = () => {
    setApplyAutoIncident(false);
    setBulkAutoIncident(true);
    setApplyChannels(false);
    setBulkChannelIds([]);
    setApplyInterval(false);
    setBulkIntervalSeconds('60');
    setBulkEditOpen(true);
  };

  const handleBulkEditSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;

    const payload: {
      autoIncident?: boolean;
      alertChannelIds?: string[] | null;
      intervalSeconds?: number;
    } = {};
    if (applyAutoIncident) payload.autoIncident = bulkAutoIncident;
    if (applyChannels) payload.alertChannelIds = bulkChannelIds.length > 0 ? bulkChannelIds : null;
    if (applyInterval) {
      payload.intervalSeconds = Math.max(10, Math.min(86400, Number(bulkIntervalSeconds) || 60));
    }

    if (Object.keys(payload).length === 0) {
      notify.info('Enable at least one setting to apply');
      return;
    }

    setBulkBusy('update');
    try {
      const res = await apiRequest<BulkActionResponse>('/api/monitors/bulk', {
        method: 'POST',
        body: JSON.stringify({ ids, action: 'update', payload }),
      });
      await queryClient.invalidateQueries({ queryKey: ['monitors'] });
      if (applyInterval && res.skipped > 0) {
        notify.success(
          `Updated ${res.affected} monitor${res.affected === 1 ? '' : 's'} (interval skipped for ${res.skipped} agent monitor${res.skipped === 1 ? '' : 's'})`,
        );
      } else {
        notify.success(`Updated ${res.affected} monitor${res.affected === 1 ? '' : 's'}`);
      }
      setBulkEditOpen(false);
      clearSelection();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Bulk update failed');
    } finally {
      setBulkBusy(null);
    }
  };

  return (
    <div className="flex flex-1 flex-col space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">Monitors</h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            HTTP/HTTPS, TCP, DNS, ICMP Ping, Docker, Databases, MQTT, gRPC, Push, Incoming Webhooks, and Remote Agents.
          </p>
        </div>
      </div>

      {/* ShieldDeck-style Unified h-9 Filter & Sort Toolbar */}
      {monitors.length > 0 && (
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[220px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search monitors..."
              className="h-9 pl-9 text-xs"
            />
          </div>

          <div className="w-40">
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
                <SelectItem value="agent_docker">Docker (Agent)</SelectItem>
                <SelectItem value="agent_systemd">systemd (Agent)</SelectItem>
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

          <div className="w-52">
            <Select value={sortBy} onValueChange={(v) => setSortBy(v as MonitorSortMode)}>
              <SelectTrigger className="gap-2">
                <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                  <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  <SelectValue />
                </span>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="status_down">Sort: Status (Down First)</SelectItem>
                <SelectItem value="name_asc">Sort: Name (A–Z)</SelectItem>
                <SelectItem value="latency_desc">Sort: Latency (Slowest)</SelectItem>
                <SelectItem value="uptime_asc">Sort: 24h Uptime (Lowest)</SelectItem>
                <SelectItem value="last_checked">Sort: Last Checked</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="overflow-hidden rounded-lg border border-[#222226] bg-[#111113]">
        {isLoading ? (
          <div className="flex items-center justify-center py-14">
            <Spinner className="text-[#05d7a0]" />
          </div>
        ) : monitors.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-14 text-center">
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
                  <th className="w-10 px-3 py-2.5">
                    <button
                      type="button"
                      role="checkbox"
                      aria-label={allVisibleSelected ? 'Deselect all visible monitors' : 'Select all visible monitors'}
                      aria-checked={
                        allVisibleSelected ? true : someVisibleSelected ? 'mixed' : false
                      }
                      onClick={handleToggleAllVisible}
                      className={cn(
                        'flex h-4 w-4 items-center justify-center rounded border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#05d7a0]',
                        allVisibleSelected || someVisibleSelected
                          ? 'border-[#10b981] bg-[#10b981] text-zinc-950'
                          : 'border-[#2e2e34] bg-[#09090b] hover:border-zinc-500',
                      )}
                    >
                      {allVisibleSelected ? (
                        <Check className="h-3 w-3 stroke-[2.5]" />
                      ) : someVisibleSelected ? (
                        <Minus className="h-3 w-3 stroke-[2.5]" />
                      ) : null}
                    </button>
                  </th>
                  <th className="px-4 py-2.5 font-medium">Name</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Type</th>
                  <th className="px-4 py-2.5 font-medium">Latency</th>
                  <th className="px-4 py-2.5 font-medium">24h Uptime</th>
                  <th className="px-4 py-2.5 font-medium">Last Check</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222226]">
                {filtered.map((m, idx) => {
                  const isSelected = selectedIds.has(m.id);
                  return (
                    <tr
                      key={m.id}
                      className={cn(
                        'transition-colors',
                        isSelected
                          ? 'bg-[#05d7a0]/[0.04] hover:bg-[#05d7a0]/[0.07]'
                          : 'hover:bg-[#18181b]',
                      )}
                    >
                      <td className="w-10 px-3 py-3">
                        <button
                          type="button"
                          role="checkbox"
                          aria-label={`Select ${m.name}`}
                          aria-checked={isSelected}
                          onClick={(e) => handleRowCheckboxClick(e, m.id, idx)}
                          className={cn(
                            'flex h-4 w-4 items-center justify-center rounded border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#05d7a0]',
                            isSelected
                              ? 'border-[#10b981] bg-[#10b981] text-zinc-950'
                              : 'border-[#2e2e34] bg-[#09090b] hover:border-zinc-500',
                          )}
                        >
                          {isSelected && <Check className="h-3 w-3 stroke-[2.5]" />}
                        </button>
                      </td>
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
                        <span className="rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.5 font-mono text-[11px] text-zinc-300">
                          {MONITOR_TYPE_LABELS[m.type] ?? m.type}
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
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Sticky Bottom Bulk Action Bar (matches UnsavedChangesBar visual language) */}
      {barShouldRender && (
        <div
          role="region"
          aria-label="Bulk monitor actions"
          className={cn(
            'sticky bottom-5 z-40 !mt-auto pt-6 transition-all duration-200 ease-out',
            barVisible
              ? 'translate-y-0 opacity-100'
              : 'pointer-events-none translate-y-3 opacity-0',
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#2a2a30] bg-[#141417] px-5 py-3 shadow-2xl">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center rounded-md border border-[#05d7a0]/30 bg-[#05d7a0]/15 px-2.5 py-1 font-mono text-xs font-semibold text-[#05d7a0]">
                {selectedCount} selected
              </span>
              <button
                type="button"
                disabled={bulkBusy !== null}
                onClick={clearSelection}
                className="inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-xs font-medium text-zinc-400 transition-colors hover:bg-[#1e1e23] hover:text-zinc-100 disabled:pointer-events-none disabled:opacity-50"
              >
                <X className="h-3.5 w-3.5" />
                Clear
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={bulkBusy !== null}
                onClick={() => void runBulkAction('check')}
                className="h-9"
              >
                {bulkBusy === 'check' ? <Spinner /> : <RefreshCw className="h-3.5 w-3.5" />}
                Check Now
              </Button>

              {hasRunningSelected && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={bulkBusy !== null}
                  onClick={() => void runBulkAction('pause')}
                  className="h-9"
                >
                  {bulkBusy === 'pause' ? <Spinner /> : <Pause className="h-3.5 w-3.5" />}
                  Pause
                </Button>
              )}

              {hasPausedSelected && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={bulkBusy !== null}
                  onClick={() => void runBulkAction('resume')}
                  className="h-9"
                >
                  {bulkBusy === 'resume' ? <Spinner /> : <Play className="h-3.5 w-3.5" />}
                  Resume
                </Button>
              )}

              <Button
                type="button"
                variant="secondary"
                disabled={bulkBusy !== null}
                onClick={openBulkEdit}
                className="h-9"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Bulk Edit
              </Button>

              <Button
                type="button"
                variant="destructive"
                disabled={bulkBusy !== null}
                onClick={() => setBulkDeleteOpen(true)}
                className="h-9"
              >
                {bulkBusy === 'delete' ? <Spinner /> : <Trash2 className="h-3.5 w-3.5" />}
                Delete
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Single Monitor Create / Edit Dialog */}
      <MonitorFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        editMonitor={editing}
      />

      {/* Bulk Edit Dialog */}
      <Dialog open={bulkEditOpen} onOpenChange={setBulkEditOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Bulk Edit ({selectedCount} monitors)</DialogTitle>
            <DialogDescription>
              Toggle only the fields you want to update. Unchecked fields keep each monitor's existing settings.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleBulkEditSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <DialogBody>
              <div className="space-y-4">
                {/* Auto-create Incidents */}
                <div className="space-y-2.5 rounded-lg border border-[#222226] bg-[#09090b] p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-zinc-200">
                      Update Auto-create Incidents
                    </span>
                    <Switch
                      checked={applyAutoIncident}
                      onCheckedChange={setApplyAutoIncident}
                    />
                  </div>
                  {applyAutoIncident && (
                    <FormToggleField
                      label="Auto-create Incidents"
                      checked={bulkAutoIncident}
                      onCheckedChange={setBulkAutoIncident}
                      helpText="Automatically open and resolve linked status page incidents."
                    />
                  )}
                </div>

                {/* Alert Channels */}
                <div className="space-y-2.5 rounded-lg border border-[#222226] bg-[#09090b] p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-zinc-200">
                      Update Alert Channels
                    </span>
                    <Switch checked={applyChannels} onCheckedChange={setApplyChannels} />
                  </div>
                  {applyChannels && (
                    <div className="space-y-1.5">
                      <Label>Alert Channels</Label>
                      <MultiSelectDropdown
                        options={alertChannelOptions}
                        selected={bulkChannelIds}
                        onChange={setBulkChannelIds}
                        emptySelectionLabel="All active alert channels (default)"
                        emptyOptionsText="No alert channels configured yet."
                        searchPlaceholder="Search alert channels..."
                      />
                    </div>
                  )}
                </div>

                {/* Polling Interval */}
                <div className="space-y-2.5 rounded-lg border border-[#222226] bg-[#09090b] p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-zinc-200">
                      Update Check Interval
                    </span>
                    <Switch checked={applyInterval} onCheckedChange={setApplyInterval} />
                  </div>
                  {applyInterval && (
                    <div className="space-y-1.5">
                      <Label htmlFor="bulk-interval">Interval (sec)</Label>
                      <Input
                        id="bulk-interval"
                        type="number"
                        min={10}
                        max={86400}
                        value={bulkIntervalSeconds}
                        onChange={(e) => setBulkIntervalSeconds(e.target.value)}
                      />
                      {selectedAgentCount > 0 && (
                        <p className="text-[11px] text-zinc-500">
                          Note: Interval is skipped for {selectedAgentCount} agent-managed monitor
                          {selectedAgentCount === 1 ? '' : 's'} (controlled by their agent).
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setBulkEditOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  bulkBusy === 'update' ||
                  (!applyAutoIncident && !applyChannels && !applyInterval)
                }
              >
                {bulkBusy === 'update' && <Spinner />}
                Apply to {selectedCount} Monitor{selectedCount === 1 ? '' : 's'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Single Delete Confirm */}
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

      {/* Bulk Delete Confirm (Radix AlertDialog) */}
      <ConfirmDialog
        open={bulkDeleteOpen}
        onOpenChange={setBulkDeleteOpen}
        title={`Delete ${selectedCount} monitor${selectedCount === 1 ? '' : 's'}?`}
        description={`This permanently deletes ${selectedCount} selected monitor${selectedCount === 1 ? '' : 's'} along with their check history and agent watch links. This action cannot be undone.`}
        confirmLabel={`Delete ${selectedCount} Monitor${selectedCount === 1 ? '' : 's'}`}
        destructive
        loading={bulkBusy === 'delete'}
        onConfirm={() => void runBulkAction('delete')}
      />
    </div>
  );
}
