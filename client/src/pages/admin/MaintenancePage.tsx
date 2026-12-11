import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  ArrowUpDown,
  BellOff,
  BellRing,
  Check,
  CheckCircle2,
  Minus,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type { MaintenanceStatus, MonitorSummary } from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { notify } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DateTimePicker } from '@/components/ui/date-time-picker';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormToggleField } from '@/components/ui/form-toggle';
import { Input, Label, Textarea } from '@/components/ui/input';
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
import { usePersistedViewMode, ViewModeToggle } from '@/components/ui/view-mode-toggle';

interface MaintenanceRow {
  id: string;
  statusPageId: string;
  statusPageName: string;
  title: string;
  description: string;
  status: MaintenanceStatus;
  scheduledStart: number;
  scheduledEnd: number;
  suppressAlerts: boolean;
  monitorIds: string[];
  monitorNames: string[];
}

interface BulkMaintenanceResponse {
  ok: boolean;
  action: 'complete' | 'update' | 'delete';
  affected: number;
  skipped: number;
}

type MaintenanceStatusFilter = 'all' | MaintenanceStatus;
type MaintenanceAlertsFilter = 'all' | 'suppressed' | 'active';
type MaintenanceSortMode = 'start_newest' | 'start_oldest' | 'status_active' | 'title_asc';

function maintenanceStatusWeight(st: MaintenanceStatus): number {
  switch (st) {
    case 'in_progress':
      return 0;
    case 'scheduled':
      return 1;
    case 'completed':
    default:
      return 2;
  }
}

export function MaintenancePage() {
  const queryClient = useQueryClient();

  // Filter, Sort & View Mode
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<MaintenanceStatusFilter>('all');
  const [alertsFilter, setAlertsFilter] = useState<MaintenanceAlertsFilter>('all');
  const [sortBy, setSortBy] = useState<MaintenanceSortMode>('start_newest');
  const [viewMode, setViewMode] = usePersistedViewMode('statusdeck:view:maintenance', 'cards');

  // Multi-select & Bulk state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const lastClickedIdRef = useRef<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState<'complete' | 'update' | 'delete' | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [applyBulkStatus, setApplyBulkStatus] = useState(false);
  const [bulkStatus, setBulkStatus] = useState<MaintenanceStatus>('scheduled');
  const [applyBulkSuppress, setApplyBulkSuppress] = useState(false);
  const [bulkSuppressAlerts, setBulkSuppressAlerts] = useState(true);
  const [barShouldRender, setBarShouldRender] = useState(false);
  const [barVisible, setBarVisible] = useState(false);

  // Create / Edit Dialog
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<MaintenanceRow | null>(null);
  const [statusPageId, setStatusPageId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<MaintenanceStatus>('scheduled');
  const [startMs, setStartMs] = useState<number | null>(null);
  const [endMs, setEndMs] = useState<number | null>(null);
  const [suppressAlerts, setSuppressAlerts] = useState(true);
  const [selectedMonitors, setSelectedMonitors] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<MaintenanceRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['maintenances'],
    queryFn: () => apiRequest<{ maintenances: MaintenanceRow[] }>('/api/maintenances'),
  });

  const { data: pagesData } = useQuery({
    queryKey: ['status-pages'],
    queryFn: () =>
      apiRequest<{ statusPages: Array<{ id: string; name: string }> }>('/api/status-pages'),
  });

  const { data: monitorsData } = useQuery({
    queryKey: ['monitors'],
    queryFn: () => apiRequest<{ monitors: MonitorSummary[] }>('/api/monitors'),
  });

  const { data: selectedPageDetail } = useQuery({
    queryKey: ['status-page', statusPageId],
    queryFn: () =>
      apiRequest<{
        groups: Array<{ id: string; name: string }>;
        components: Array<{
          id: string;
          name: string;
          groupId: string | null;
          monitorId: string | null;
        }>;
      }>(`/api/status-pages/${statusPageId}`),
    enabled: formOpen && Boolean(statusPageId),
  });

  const list = data?.maintenances ?? [];
  const pages = pagesData?.statusPages ?? [];
  const monitors = monitorsData?.monitors ?? [];

  useEffect(() => {
    if (formOpen && !editing && !statusPageId && pages.length > 0) {
      setStatusPageId(pages[0].id);
    }
  }, [formOpen, editing, statusPageId, pages]);

  // Prune selection when items disappear
  useEffect(() => {
    if (selectedIds.size === 0) return;
    const valid = new Set(list.map((m) => m.id));
    let changed = false;
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (valid.has(id)) next.add(id);
      else changed = true;
    }
    if (changed) setSelectedIds(next);
  }, [list, selectedIds]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = list.filter((m) => {
      if (statusFilter !== 'all' && m.status !== statusFilter) return false;
      if (alertsFilter === 'suppressed' && !m.suppressAlerts) return false;
      if (alertsFilter === 'active' && m.suppressAlerts) return false;
      if (q) {
        const hay = `${m.title} ${m.description} ${m.statusPageName} ${m.monitorNames.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...matched].sort((a, b) => {
      switch (sortBy) {
        case 'start_oldest':
          return a.scheduledStart - b.scheduledStart;
        case 'status_active': {
          const wa = maintenanceStatusWeight(a.status);
          const wb = maintenanceStatusWeight(b.status);
          if (wa !== wb) return wa - wb;
          return b.scheduledStart - a.scheduledStart;
        }
        case 'title_asc':
          return a.title.localeCompare(b.title);
        case 'start_newest':
        default:
          return b.scheduledStart - a.scheduledStart;
      }
    });
  }, [list, search, statusFilter, alertsFilter, sortBy]);

  const selectedItems = useMemo(
    () => list.filter((m) => selectedIds.has(m.id)),
    [list, selectedIds],
  );
  const selectedCount = selectedItems.length;
  const incompleteSelectedCount = selectedItems.filter((m) => m.status !== 'completed').length;

  const visibleSelectedCount = useMemo(
    () => filtered.reduce((acc, m) => acc + (selectedIds.has(m.id) ? 1 : 0), 0),
    [filtered, selectedIds],
  );
  const allVisibleSelected = filtered.length > 0 && visibleSelectedCount === filtered.length;
  const someVisibleSelected = visibleSelectedCount > 0 && visibleSelectedCount < filtered.length;
  const activeFilteredCount = filtered.filter((m) => m.status !== 'completed').length;

  // Smooth mount/unmount for sticky Bulk Action Bar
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
        !formOpen &&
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
  }, [selectedCount, formOpen, bulkEditOpen, bulkDeleteOpen, deleteTarget]);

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

  const handleItemCheckboxClick = (e: MouseEvent, itemId: string, idx: number) => {
    e.stopPropagation();
    const anchorId = lastClickedIdRef.current;
    if (e.shiftKey && anchorId) {
      const anchorIdx = filtered.findIndex((m) => m.id === anchorId);
      if (anchorIdx !== -1) {
        const start = Math.min(anchorIdx, idx);
        const end = Math.max(anchorIdx, idx);
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (let i = start; i <= end; i++) {
            next.add(filtered[i].id);
          }
          return next;
        });
        lastClickedIdRef.current = itemId;
        return;
      }
    }

    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
    lastClickedIdRef.current = itemId;
  };

  const monitorOptions = useMemo<MultiSelectOption[]>(() => {
    const groupMap = new Map((selectedPageDetail?.groups ?? []).map((g) => [g.id, g.name]));
    const monitorMap = new Map(monitors.map((m) => [m.id, m]));
    const seenMonitorIds = new Set<string>();
    const options: MultiSelectOption[] = [];

    for (const comp of selectedPageDetail?.components ?? []) {
      if (!comp.monitorId || seenMonitorIds.has(comp.monitorId)) continue;
      if (!monitorMap.has(comp.monitorId)) continue;
      seenMonitorIds.add(comp.monitorId);
      options.push({
        value: comp.monitorId,
        label: comp.name,
        group: comp.groupId ? (groupMap.get(comp.groupId) ?? 'Standalone') : 'Standalone',
      });
    }

    for (const m of monitors) {
      if (seenMonitorIds.has(m.id)) continue;
      options.push({
        value: m.id,
        label: m.name,
        group: 'Standalone',
      });
    }

    return options;
  }, [monitors, selectedPageDetail]);

  const openCreate = () => {
    setEditing(null);
    setStatusPageId(pages[0]?.id ?? '');
    setTitle('');
    setDescription('');
    setStatus('scheduled');
    setStartMs(null);
    setEndMs(null);
    setSuppressAlerts(true);
    setSelectedMonitors([]);
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (m: MaintenanceRow) => {
    setEditing(m);
    setStatusPageId(m.statusPageId);
    setTitle(m.title);
    setDescription(m.description);
    setStatus(m.status);
    setStartMs(m.scheduledStart);
    setEndMs(m.scheduledEnd);
    setSuppressAlerts(m.suppressAlerts);
    setSelectedMonitors(m.monitorIds || []);
    setFormError(null);
    setFormOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!statusPageId) {
      setFormError('Status page is required.');
      return;
    }
    if (!title.trim() || !description.trim()) {
      setFormError('Title and description are required.');
      return;
    }
    if (!startMs || !endMs) {
      setFormError('Start and end times are required.');
      return;
    }
    if (endMs <= startMs) {
      setFormError('End time must be after start time.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        statusPageId,
        title: title.trim(),
        description: description.trim(),
        status,
        scheduledStart: startMs,
        scheduledEnd: endMs,
        suppressAlerts,
        monitorIds: selectedMonitors,
      };
      if (editing) {
        await apiRequest(`/api/maintenances/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify.success('Maintenance window updated');
      } else {
        await apiRequest('/api/maintenances', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify.success('Maintenance window scheduled');
      }
      await queryClient.invalidateQueries({ queryKey: ['maintenances'] });
      setFormOpen(false);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Failed to save maintenance';
      setFormError(errMsg);
      notify.error(errMsg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/maintenances/${deleteTarget.id}`, { method: 'DELETE' });
      await queryClient.invalidateQueries({ queryKey: ['maintenances'] });
      notify.success('Maintenance window deleted');
      setDeleteTarget(null);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  const runBulkAction = async (action: 'complete' | 'delete') => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkBusy(action);
    try {
      const res = await apiRequest<BulkMaintenanceResponse>('/api/maintenances/bulk', {
        method: 'POST',
        body: JSON.stringify({ ids, action }),
      });
      await queryClient.invalidateQueries({ queryKey: ['maintenances'] });
      if (action === 'complete') {
        if (res.affected === 0 && res.skipped > 0) {
          notify.info(`All ${res.skipped} selected window(s) were already completed`);
        } else if (res.skipped > 0) {
          notify.success(
            `Completed ${res.affected} maintenance window${res.affected === 1 ? '' : 's'} (${res.skipped} already completed)`,
          );
        } else {
          notify.success(
            `Completed ${res.affected} maintenance window${res.affected === 1 ? '' : 's'}`,
          );
        }
      } else {
        notify.success(
          `Deleted ${res.affected} maintenance window${res.affected === 1 ? '' : 's'}`,
        );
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
    setApplyBulkStatus(false);
    setBulkStatus('scheduled');
    setApplyBulkSuppress(false);
    setBulkSuppressAlerts(true);
    setBulkEditOpen(true);
  };

  const handleBulkEditSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;

    const payload: { status?: MaintenanceStatus; suppressAlerts?: boolean } = {};
    if (applyBulkStatus) payload.status = bulkStatus;
    if (applyBulkSuppress) payload.suppressAlerts = bulkSuppressAlerts;

    if (Object.keys(payload).length === 0) {
      notify.info('Enable at least one setting to apply');
      return;
    }

    setBulkBusy('update');
    try {
      const res = await apiRequest<BulkMaintenanceResponse>('/api/maintenances/bulk', {
        method: 'POST',
        body: JSON.stringify({ ids, action: 'update', payload }),
      });
      await queryClient.invalidateQueries({ queryKey: ['maintenances'] });
      notify.success(
        `Updated ${res.affected} maintenance window${res.affected === 1 ? '' : 's'}`,
      );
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
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">Maintenance</h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            Schedule maintenance windows to suppress false downtime alerts and notify status page visitors.
          </p>
        </div>
        {list.length > 0 && (
          <Button onClick={openCreate} disabled={pages.length === 0}>
            <Plus className="h-4 w-4" />
            Schedule Maintenance
          </Button>
        )}
      </div>

      {/* Unified h-9 Filter, Sort & View Mode Toolbar */}
      {list.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search maintenance windows..."
              className="h-9 pl-9 text-xs"
            />
          </div>

          <div className="w-36">
            <Select
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v as MaintenanceStatusFilter)}
            >
              <SelectTrigger>
                <SelectValue placeholder="All Statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="scheduled">Scheduled</SelectItem>
                <SelectItem value="in_progress">In Progress</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="w-40">
            <Select
              value={alertsFilter}
              onValueChange={(v) => setAlertsFilter(v as MaintenanceAlertsFilter)}
            >
              <SelectTrigger>
                <SelectValue placeholder="All Alerts" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Alerts</SelectItem>
                <SelectItem value="suppressed">Alerts Suppressed</SelectItem>
                <SelectItem value="active">Alerts Active</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="w-52">
            <Select value={sortBy} onValueChange={(v) => setSortBy(v as MaintenanceSortMode)}>
              <SelectTrigger className="gap-2">
                <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                  <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  <SelectValue />
                </span>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="start_newest">Sort: Start Time (Newest)</SelectItem>
                <SelectItem value="start_oldest">Sort: Start Time (Oldest)</SelectItem>
                <SelectItem value="status_active">Sort: Status (Active First)</SelectItem>
                <SelectItem value="title_asc">Sort: Title (A–Z)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <ViewModeToggle value={viewMode} onChange={setViewMode} />
        </div>
      )}

      {isLoading ? (
        <div className="flex items-center justify-center py-14">
          <Spinner className="text-[#05d7a0]" />
        </div>
      ) : list.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-[#222226] bg-[#111113] px-4 py-14 text-center">
          <Wrench className="h-8 w-8 text-zinc-600" />
          <h3 className="mt-3 text-sm font-medium text-zinc-200">No maintenance windows</h3>
          <p className="mt-1 max-w-sm text-xs text-zinc-500">
            Plan upcoming server upgrades or migrations without triggering outage alerts.
          </p>
          {pages.length === 0 ? (
            <Button asChild variant="secondary" className="mt-4">
              <Link to="/status-pages">
                Go to Status Pages
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          ) : (
            <Button className="mt-4" onClick={openCreate}>
              <Plus className="h-4 w-4" />
              Schedule Maintenance
            </Button>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-[#222226] bg-[#111113] py-12 text-center text-sm text-zinc-500">
          No maintenance windows match your filters.
        </div>
      ) : viewMode === 'cards' ? (
        <div className="space-y-3">
          {/* Card View Select-All & Summary Row */}
          <div className="flex items-center justify-between px-1 text-xs text-zinc-400">
            <button
              type="button"
              onClick={handleToggleAllVisible}
              className="inline-flex items-center gap-2 text-xs text-zinc-400 transition-colors hover:text-zinc-200"
            >
              <span
                className={cn(
                  'flex h-4 w-4 items-center justify-center rounded border transition-colors',
                  allVisibleSelected || someVisibleSelected
                    ? 'border-[#10b981] bg-[#10b981] text-zinc-950'
                    : 'border-[#2e2e34] bg-[#09090b]',
                )}
              >
                {allVisibleSelected ? (
                  <Check className="h-3 w-3 stroke-[2.5]" />
                ) : someVisibleSelected ? (
                  <Minus className="h-3 w-3 stroke-[2.5]" />
                ) : null}
              </span>
              <span>Select all ({filtered.length})</span>
            </button>
            <span className="font-mono text-[11px] text-zinc-500">
              {activeFilteredCount} upcoming/active · {filtered.length} total
            </span>
          </div>

          <div className="space-y-3">
            {filtered.map((m, idx) => {
              const isSelected = selectedIds.has(m.id);
              return (
                <div
                  key={m.id}
                  className={cn(
                    'flex flex-wrap items-start justify-between gap-4 rounded-lg border p-4 transition-colors',
                    isSelected
                      ? 'border-[#05d7a0]/40 bg-[#05d7a0]/[0.04]'
                      : 'border-[#222226] bg-[#111113]',
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <button
                      type="button"
                      role="checkbox"
                      aria-label={`Select ${m.title}`}
                      aria-checked={isSelected}
                      onClick={(e) => handleItemCheckboxClick(e, m.id, idx)}
                      className={cn(
                        'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#05d7a0]',
                        isSelected
                          ? 'border-[#10b981] bg-[#10b981] text-zinc-950'
                          : 'border-[#2e2e34] bg-[#09090b] hover:border-zinc-500',
                      )}
                    >
                      {isSelected && <Check className="h-3 w-3 stroke-[2.5]" />}
                    </button>

                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-semibold text-zinc-100">{m.title}</h2>
                        <StatusBadge status={m.status} />
                        {m.suppressAlerts && (
                          <span className="rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.5 text-[10px] text-zinc-400">
                            Alerts suppressed
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-400">{m.description}</p>
                      <div className="text-xs text-zinc-500">
                        {m.statusPageName} · {formatDateTime(m.scheduledStart)} →{' '}
                        {formatDateTime(m.scheduledEnd)}
                      </div>
                      {m.monitorNames.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {m.monitorNames.map((mn) => (
                            <span
                              key={mn}
                              className="rounded border border-[#222226] bg-[#09090b] px-2 py-0.5 text-[11px] text-zinc-300"
                            >
                              {mn}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Edit maintenance"
                      onClick={() => openEdit(m)}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Delete maintenance"
                      className="text-zinc-500 hover:text-[#ef4444]"
                      onClick={() => setDeleteTarget(m)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* Compact List (Table) View */
        <div className="overflow-hidden rounded-lg border border-[#222226] bg-[#111113]">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#222226] text-[10px] uppercase tracking-wider text-zinc-500">
                <tr>
                  <th className="w-10 px-3 py-2.5">
                    <button
                      type="button"
                      role="checkbox"
                      aria-label={
                        allVisibleSelected
                          ? 'Deselect all visible maintenance windows'
                          : 'Select all visible maintenance windows'
                      }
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
                  <th className="px-4 py-2.5 font-medium">Maintenance</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Schedule</th>
                  <th className="px-4 py-2.5 font-medium">Alerts</th>
                  <th className="px-4 py-2.5 font-medium">Affected</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222226]">
                {filtered.map((m, idx) => {
                  const isSelected = selectedIds.has(m.id);
                  const shownMonitors = m.monitorNames.slice(0, 2);
                  const extraMonitors = m.monitorNames.length - shownMonitors.length;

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
                          aria-label={`Select ${m.title}`}
                          aria-checked={isSelected}
                          onClick={(e) => handleItemCheckboxClick(e, m.id, idx)}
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
                      <td className="max-w-xs px-4 py-3">
                        <div className="truncate font-medium text-zinc-100">{m.title}</div>
                        <div className="truncate text-[11px] text-zinc-400" title={m.description}>
                          {m.description}
                        </div>
                        <div className="text-[11px] text-zinc-500">{m.statusPageName}</div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={m.status} />
                      </td>
                      <td className="px-4 py-3 text-zinc-300">
                        <div>{formatDateTime(m.scheduledStart)}</div>
                        <div className="text-[11px] text-zinc-500">
                          → {formatDateTime(m.scheduledEnd)}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {m.suppressAlerts ? (
                          <span className="inline-flex items-center gap-1 rounded border border-[#222226] bg-[#09090b] px-2 py-0.5 text-[10px] text-zinc-400">
                            <BellOff className="h-3 w-3" />
                            Suppressed
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-300">
                            <BellRing className="h-3 w-3" />
                            Active
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {m.monitorNames.length === 0 ? (
                          <span className="text-zinc-500">—</span>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1">
                            {shownMonitors.map((mn) => (
                              <span
                                key={mn}
                                className="rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.5 text-[10px] text-zinc-300"
                              >
                                {mn}
                              </span>
                            ))}
                            {extraMonitors > 0 && (
                              <span className="rounded border border-[#222226] bg-[#18181b] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                                +{extraMonitors}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            title="Edit maintenance"
                            aria-label="Edit maintenance"
                            onClick={() => openEdit(m)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            title="Delete maintenance"
                            aria-label="Delete maintenance"
                            className="text-zinc-500 hover:text-[#ef4444]"
                            onClick={() => setDeleteTarget(m)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sticky Bottom Bulk Action Bar */}
      {barShouldRender && (
        <div
          role="region"
          aria-label="Bulk maintenance actions"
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
              {incompleteSelectedCount > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={bulkBusy !== null}
                  onClick={() => void runBulkAction('complete')}
                  className="h-9"
                >
                  {bulkBusy === 'complete' ? (
                    <Spinner />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#05d7a0]" />
                  )}
                  Mark Completed ({incompleteSelectedCount})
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

      {/* Bulk Edit Maintenance Dialog */}
      <Dialog open={bulkEditOpen} onOpenChange={setBulkEditOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Bulk Edit ({selectedCount} maintenance windows)</DialogTitle>
            <DialogDescription>
              Toggle only the fields you want to update. Unchecked fields preserve existing settings.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleBulkEditSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <DialogBody>
              <div className="space-y-4">
                <div className="space-y-2.5 rounded-lg border border-[#222226] bg-[#09090b] p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-zinc-200">Update Status</span>
                    <Switch checked={applyBulkStatus} onCheckedChange={setApplyBulkStatus} />
                  </div>
                  {applyBulkStatus && (
                    <Select
                      value={bulkStatus}
                      onValueChange={(v) => setBulkStatus(v as MaintenanceStatus)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="scheduled">Scheduled</SelectItem>
                        <SelectItem value="in_progress">In Progress</SelectItem>
                        <SelectItem value="completed">Completed</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </div>

                <div className="space-y-2.5 rounded-lg border border-[#222226] bg-[#09090b] p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-zinc-200">
                      Update Alert Suppression
                    </span>
                    <Switch checked={applyBulkSuppress} onCheckedChange={setApplyBulkSuppress} />
                  </div>
                  {applyBulkSuppress && (
                    <FormToggleField
                      label="Suppress Outage Alerts"
                      checked={bulkSuppressAlerts}
                      onCheckedChange={setBulkSuppressAlerts}
                      helpText="Prevent false-positive downtime alerts on affected monitors during maintenance."
                      onLabel="Suppressed"
                      offLabel="Active alerts"
                    />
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
                disabled={bulkBusy === 'update' || (!applyBulkStatus && !applyBulkSuppress)}
              >
                {bulkBusy === 'update' && <Spinner />}
                Apply to {selectedCount} Window{selectedCount === 1 ? '' : 's'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Schedule / Edit Maintenance Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editing ? 'Edit Maintenance Window' : 'Schedule Maintenance'}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSave} className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <DialogBody>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Status Page</Label>
                  <Select
                    value={statusPageId}
                    onValueChange={(next) => {
                      setStatusPageId(next);
                      if (!editing) setSelectedMonitors([]);
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select a status page" />
                    </SelectTrigger>
                    <SelectContent>
                      {pages.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {editing && (
                  <div className="space-y-1.5">
                    <Label>Status</Label>
                    <Select
                      value={status}
                      onValueChange={(v) => setStatus(v as MaintenanceStatus)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="scheduled">Scheduled</SelectItem>
                        <SelectItem value="in_progress">In Progress</SelectItem>
                        <SelectItem value="completed">Completed</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <Label>Affected Components / Monitors</Label>
                <MultiSelectDropdown
                  options={monitorOptions}
                  selected={selectedMonitors}
                  onChange={setSelectedMonitors}
                  placeholder="Select affected monitors..."
                  emptyOptionsText="No monitors configured yet."
                  searchPlaceholder="Search monitors..."
                />
              </div>

              <div className="space-y-1.5">
                <Label>Title</Label>
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Database upgrade"
                />
              </div>

              <div className="space-y-1.5">
                <Label>Description</Label>
                <Textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Brief downtime expected while upgrading primary storage nodes."
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Start Time</Label>
                  <DateTimePicker
                    value={startMs}
                    onChange={(ts) => {
                      setStartMs(ts);
                      if (!endMs || endMs <= ts) {
                        setEndMs(ts + 60 * 60 * 1000);
                      }
                    }}
                    placeholder="Select start date & time"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>End Time</Label>
                  <DateTimePicker
                    value={endMs}
                    onChange={setEndMs}
                    placeholder="Select end date & time"
                  />
                </div>
              </div>

              <FormToggleField
                label="Suppress Outage Alerts"
                checked={suppressAlerts}
                onCheckedChange={setSuppressAlerts}
                helpText="Prevent false-positive downtime alerts on affected monitors during maintenance."
                onLabel="Suppressed"
                offLabel="Active alerts"
              />

              {formError && <p className="text-xs text-[#ef4444]">{formError}</p>}
            </DialogBody>

            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting && <Spinner />}
                {editing ? 'Save Maintenance' : 'Schedule Window'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Delete Maintenance Window"
        description={`Delete "${deleteTarget?.title}"?`}
        confirmLabel="Delete"
        loading={deleting}
        onConfirm={handleDelete}
      />

      <ConfirmDialog
        open={bulkDeleteOpen}
        onOpenChange={setBulkDeleteOpen}
        title={`Delete ${selectedCount} maintenance window${selectedCount === 1 ? '' : 's'}?`}
        description={`This permanently deletes ${selectedCount} selected maintenance window${selectedCount === 1 ? '' : 's'}. This action cannot be undone.`}
        confirmLabel={`Delete ${selectedCount} Window${selectedCount === 1 ? '' : 's'}`}
        destructive
        loading={bulkBusy === 'delete'}
        onConfirm={() => void runBulkAction('delete')}
      />
    </div>
  );
}
