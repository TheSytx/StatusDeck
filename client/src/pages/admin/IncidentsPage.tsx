import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  Check,
  CheckCircle2,
  ChevronRight,
  MessageSquarePlus,
  Minus,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type { IncidentImpact, IncidentStatus } from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';
import { formatDateTime, formatDuration } from '@/lib/format';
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
import { IncidentTimeline } from '@/components/ui/incident-timeline';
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

interface IncidentUpdateRow {
  id: string;
  status: IncidentStatus;
  message: string;
  createdAt: number;
}

interface IncidentRow {
  id: string;
  statusPageId: string;
  statusPageName: string;
  statusPageSlug: string;
  title: string;
  status: IncidentStatus;
  impact: IncidentImpact;
  isAuto: boolean;
  startedAt: number;
  resolvedAt: number | null;
  downtimeSeconds: number | null;
  affectedComponents: Array<{ id: string; name: string }>;
  updates: IncidentUpdateRow[];
}

interface PageDetailForSelect {
  groups: Array<{ id: string; name: string }>;
  components: Array<{ id: string; name: string; groupId: string | null }>;
}

interface BulkIncidentResponse {
  ok: boolean;
  action: 'resolve' | 'update' | 'delete';
  affected: number;
  skipped: number;
}

type IncidentStatusFilter = 'all' | 'active' | IncidentStatus;
type IncidentImpactFilter = 'all' | IncidentImpact;
type IncidentSourceFilter = 'all' | 'auto' | 'manual';
type IncidentSortMode =
  | 'newest'
  | 'oldest'
  | 'status_active'
  | 'impact_highest'
  | 'duration_longest';

function incidentStatusWeight(st: IncidentStatus): number {
  switch (st) {
    case 'investigating':
      return 0;
    case 'identified':
      return 1;
    case 'monitoring':
      return 2;
    case 'resolved':
    default:
      return 3;
  }
}

function incidentImpactWeight(imp: IncidentImpact): number {
  switch (imp) {
    case 'critical':
      return 0;
    case 'major':
      return 1;
    case 'minor':
    default:
      return 2;
  }
}

function effectiveDurationSeconds(inc: IncidentRow, nowMs: number): number {
  if (inc.downtimeSeconds !== null) return inc.downtimeSeconds;
  if (inc.status === 'resolved' && inc.resolvedAt !== null) {
    return Math.max(0, Math.round((inc.resolvedAt - inc.startedAt) / 1000));
  }
  return Math.max(0, Math.round((nowMs - inc.startedAt) / 1000));
}

export function IncidentsPage() {
  const queryClient = useQueryClient();

  // Filter, Sort & View Mode
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<IncidentStatusFilter>('all');
  const [impactFilter, setImpactFilter] = useState<IncidentImpactFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<IncidentSourceFilter>('all');
  const [pageFilter, setPageFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<IncidentSortMode>('newest');
  const [viewMode, setViewMode] = usePersistedViewMode('statusdeck:view:incidents', 'cards');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  // Multi-select & Bulk state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const lastClickedIdRef = useRef<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState<'resolve' | 'update' | 'delete' | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [applyBulkStatus, setApplyBulkStatus] = useState(false);
  const [bulkStatus, setBulkStatus] = useState<IncidentStatus>('monitoring');
  const [applyBulkImpact, setApplyBulkImpact] = useState(false);
  const [bulkImpact, setBulkImpact] = useState<IncidentImpact>('major');
  const [bulkMessage, setBulkMessage] = useState('');
  const [barShouldRender, setBarShouldRender] = useState(false);
  const [barVisible, setBarVisible] = useState(false);

  // Create / Edit Incident dialog
  const [formOpen, setFormOpen] = useState(false);
  const [editingIncident, setEditingIncident] = useState<IncidentRow | null>(null);
  const [statusPageId, setStatusPageId] = useState('');
  const [selectedComponentIds, setSelectedComponentIds] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [status, setStatus] = useState<IncidentStatus>('investigating');
  const [impact, setImpact] = useState<IncidentImpact>('major');
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [startedAtTouched, setStartedAtTouched] = useState(false);
  const [resolvedAt, setResolvedAt] = useState<number | null>(null);
  const [resolvedAtTouched, setResolvedAtTouched] = useState(false);
  const [message, setMessage] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Post / Edit Update dialog
  const [updateIncident, setUpdateIncident] = useState<IncidentRow | null>(null);
  const [editingUpdate, setEditingUpdate] = useState<IncidentUpdateRow | null>(null);
  const [updateStatus, setUpdateStatus] = useState<IncidentStatus>('identified');
  const [updateMessage, setUpdateMessage] = useState('');
  const [updateCreatedAt, setUpdateCreatedAt] = useState<number | null>(null);
  const [updateCreatedAtTouched, setUpdateCreatedAtTouched] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [savingUpdate, setSavingUpdate] = useState(false);

  // Delete confirmations
  const [deleteIncidentTarget, setDeleteIncidentTarget] = useState<IncidentRow | null>(null);
  const [deleteUpdateTarget, setDeleteUpdateTarget] = useState<{
    incidentId: string;
    updateId: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['incidents'],
    queryFn: () => apiRequest<{ incidents: IncidentRow[] }>('/api/incidents'),
  });

  const { data: pagesData } = useQuery({
    queryKey: ['status-pages'],
    queryFn: () =>
      apiRequest<{ statusPages: Array<{ id: string; name: string }> }>('/api/status-pages'),
  });

  const { data: selectedPageDetail } = useQuery({
    queryKey: ['status-page', statusPageId],
    queryFn: () => apiRequest<PageDetailForSelect>(`/api/status-pages/${statusPageId}`),
    enabled: formOpen && Boolean(statusPageId),
  });

  const incidentsList = data?.incidents ?? [];
  const pages = pagesData?.statusPages ?? [];

  useEffect(() => {
    if (formOpen && !editingIncident && !statusPageId && pages.length > 0) {
      setStatusPageId(pages[0].id);
    }
  }, [formOpen, editingIncident, statusPageId, pages]);

  // Prune selection when incidents disappear
  useEffect(() => {
    if (selectedIds.size === 0) return;
    const valid = new Set(incidentsList.map((i) => i.id));
    let changed = false;
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (valid.has(id)) next.add(id);
      else changed = true;
    }
    if (changed) setSelectedIds(next);
  }, [incidentsList, selectedIds]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const nowMs = Date.now();
    const list = incidentsList.filter((inc) => {
      if (statusFilter === 'active' && inc.status === 'resolved') return false;
      if (statusFilter !== 'all' && statusFilter !== 'active' && inc.status !== statusFilter) {
        return false;
      }
      if (impactFilter !== 'all' && inc.impact !== impactFilter) return false;
      if (sourceFilter === 'auto' && !inc.isAuto) return false;
      if (sourceFilter === 'manual' && inc.isAuto) return false;
      if (pageFilter !== 'all' && inc.statusPageId !== pageFilter) return false;
      if (q) {
        const compNames = inc.affectedComponents.map((c) => c.name).join(' ');
        const updateMsgs = inc.updates.map((u) => u.message).join(' ');
        const hay = `${inc.title} ${inc.statusPageName} ${compNames} ${updateMsgs}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'oldest':
          return a.startedAt - b.startedAt;
        case 'status_active': {
          const wa = incidentStatusWeight(a.status);
          const wb = incidentStatusWeight(b.status);
          if (wa !== wb) return wa - wb;
          return b.startedAt - a.startedAt;
        }
        case 'impact_highest': {
          const wa = incidentImpactWeight(a.impact);
          const wb = incidentImpactWeight(b.impact);
          if (wa !== wb) return wa - wb;
          return b.startedAt - a.startedAt;
        }
        case 'duration_longest': {
          const da = effectiveDurationSeconds(a, nowMs);
          const db = effectiveDurationSeconds(b, nowMs);
          if (da !== db) return db - da;
          return b.startedAt - a.startedAt;
        }
        case 'newest':
        default:
          return b.startedAt - a.startedAt;
      }
    });
  }, [incidentsList, search, statusFilter, impactFilter, sourceFilter, pageFilter, sortBy]);

  const selectedIncidents = useMemo(
    () => incidentsList.filter((i) => selectedIds.has(i.id)),
    [incidentsList, selectedIds],
  );
  const selectedCount = selectedIncidents.length;
  const openSelectedCount = selectedIncidents.filter((i) => i.status !== 'resolved').length;

  const visibleSelectedCount = useMemo(
    () => filtered.reduce((acc, inc) => acc + (selectedIds.has(inc.id) ? 1 : 0), 0),
    [filtered, selectedIds],
  );
  const allVisibleSelected = filtered.length > 0 && visibleSelectedCount === filtered.length;
  const someVisibleSelected = visibleSelectedCount > 0 && visibleSelectedCount < filtered.length;
  const activeFilteredCount = filtered.filter((i) => i.status !== 'resolved').length;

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
        !updateIncident &&
        !bulkEditOpen &&
        !bulkDeleteOpen &&
        !deleteIncidentTarget &&
        !deleteUpdateTarget
      ) {
        setSelectedIds(new Set());
        lastClickedIdRef.current = null;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    selectedCount,
    formOpen,
    updateIncident,
    bulkEditOpen,
    bulkDeleteOpen,
    deleteIncidentTarget,
    deleteUpdateTarget,
  ]);

  const clearSelection = () => {
    setSelectedIds(new Set());
    lastClickedIdRef.current = null;
  };

  const handleToggleAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const inc of filtered) next.delete(inc.id);
      } else {
        for (const inc of filtered) next.add(inc.id);
      }
      return next;
    });
    lastClickedIdRef.current = null;
  };

  const handleItemCheckboxClick = (e: MouseEvent, incidentId: string, idx: number) => {
    e.stopPropagation();
    const anchorId = lastClickedIdRef.current;
    if (e.shiftKey && anchorId) {
      const anchorIdx = filtered.findIndex((i) => i.id === anchorId);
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
        lastClickedIdRef.current = incidentId;
        return;
      }
    }

    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(incidentId)) next.delete(incidentId);
      else next.add(incidentId);
      return next;
    });
    lastClickedIdRef.current = incidentId;
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const componentOptions = useMemo<MultiSelectOption[]>(() => {
    const groupMap = new Map((selectedPageDetail?.groups ?? []).map((g) => [g.id, g.name]));
    return (selectedPageDetail?.components ?? []).map((c) => ({
      value: c.id,
      label: c.name,
      group: c.groupId ? (groupMap.get(c.groupId) ?? 'Components') : 'Standalone',
    }));
  }, [selectedPageDetail]);

  const openCreateIncident = () => {
    setEditingIncident(null);
    setStatusPageId(pages[0]?.id ?? '');
    setSelectedComponentIds([]);
    setTitle('');
    setStatus('investigating');
    setImpact('major');
    setStartedAt(Date.now());
    setStartedAtTouched(false);
    setResolvedAt(null);
    setResolvedAtTouched(false);
    setMessage('');
    setFormError(null);
    setFormOpen(true);
  };

  const openEditIncident = (inc: IncidentRow) => {
    setEditingIncident(inc);
    setStatusPageId(inc.statusPageId);
    setSelectedComponentIds(inc.affectedComponents.map((c) => c.id));
    setTitle(inc.title);
    setStatus(inc.status);
    setImpact(inc.impact);
    setStartedAt(inc.startedAt);
    setStartedAtTouched(false);
    setResolvedAt(inc.resolvedAt);
    setResolvedAtTouched(false);
    setMessage('');
    setFormError(null);
    setFormOpen(true);
  };

  const handleSaveIncident = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!title.trim()) {
      setFormError('Title is required.');
      return;
    }
    if (!editingIncident && !message.trim()) {
      setFormError('Initial update message is required.');
      return;
    }
    if (!statusPageId) {
      setFormError('Please select a status page.');
      return;
    }
    if (
      editingIncident &&
      status === 'resolved' &&
      startedAt !== null &&
      resolvedAt !== null &&
      resolvedAt < startedAt
    ) {
      setFormError('Resolved At cannot be earlier than Started At.');
      return;
    }

    setSubmitting(true);
    try {
      if (editingIncident) {
        await apiRequest(`/api/incidents/${editingIncident.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: title.trim(),
            status,
            impact,
            componentIds: selectedComponentIds,
            ...(startedAtTouched && startedAt !== null ? { startedAt } : {}),
            ...(status === 'resolved' && resolvedAtTouched && resolvedAt !== null
              ? { resolvedAt }
              : {}),
          }),
        });
        notify.success('Incident updated');
      } else {
        await apiRequest('/api/incidents', {
          method: 'POST',
          body: JSON.stringify({
            statusPageId,
            title: title.trim(),
            status,
            impact,
            message: message.trim(),
            componentIds: selectedComponentIds,
            ...(startedAtTouched && startedAt !== null ? { startedAt } : {}),
          }),
        });
        notify.success('Incident created');
      }
      await queryClient.invalidateQueries({ queryKey: ['incidents'] });
      setFormOpen(false);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Failed to save incident';
      setFormError(errMsg);
      notify.error(errMsg);
    } finally {
      setSubmitting(false);
    }
  };

  const openPostUpdate = (inc: IncidentRow) => {
    setUpdateIncident(inc);
    setEditingUpdate(null);
    setUpdateStatus(inc.status === 'resolved' ? 'resolved' : 'monitoring');
    setUpdateMessage('');
    setUpdateCreatedAt(Date.now());
    setUpdateCreatedAtTouched(false);
    setUpdateError(null);
  };

  const openEditUpdate = (inc: IncidentRow, upd: IncidentUpdateRow) => {
    setUpdateIncident(inc);
    setEditingUpdate(upd);
    setUpdateStatus(upd.status);
    setUpdateMessage(upd.message);
    setUpdateCreatedAt(upd.createdAt);
    setUpdateCreatedAtTouched(false);
    setUpdateError(null);
  };

  const handleSaveUpdate = async (e: FormEvent) => {
    e.preventDefault();
    setUpdateError(null);
    const trimmed = updateMessage.trim();
    if (!updateIncident) return;
    if (trimmed.length === 0) {
      setUpdateError('Message is required.');
      return;
    }

    setSavingUpdate(true);
    try {
      if (editingUpdate) {
        await apiRequest(`/api/incidents/${updateIncident.id}/updates/${editingUpdate.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: updateStatus,
            message: trimmed,
            ...(updateCreatedAtTouched && updateCreatedAt !== null
              ? { createdAt: updateCreatedAt }
              : {}),
          }),
        });
        notify.success('Timeline update saved');
      } else {
        await apiRequest(`/api/incidents/${updateIncident.id}/updates`, {
          method: 'POST',
          body: JSON.stringify({
            status: updateStatus,
            message: trimmed,
            ...(updateCreatedAtTouched && updateCreatedAt !== null
              ? { createdAt: updateCreatedAt }
              : {}),
          }),
        });
        notify.success('Incident update posted');
      }
      await queryClient.invalidateQueries({ queryKey: ['incidents'] });
      setUpdateIncident(null);
      setEditingUpdate(null);
      setUpdateMessage('');
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Failed to save update';
      setUpdateError(errMsg);
      notify.error(errMsg);
    } finally {
      setSavingUpdate(false);
    }
  };

  const handleConfirmDeleteIncident = async () => {
    if (!deleteIncidentTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/incidents/${deleteIncidentTarget.id}`, { method: 'DELETE' });
      await queryClient.invalidateQueries({ queryKey: ['incidents'] });
      notify.success('Incident deleted');
      setDeleteIncidentTarget(null);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmDeleteUpdate = async () => {
    if (!deleteUpdateTarget) return;
    setDeleting(true);
    try {
      await apiRequest(
        `/api/incidents/${deleteUpdateTarget.incidentId}/updates/${deleteUpdateTarget.updateId}`,
        { method: 'DELETE' },
      );
      await queryClient.invalidateQueries({ queryKey: ['incidents'] });
      notify.success('Timeline update deleted');
      setDeleteUpdateTarget(null);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  const runBulkAction = async (action: 'resolve' | 'delete') => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkBusy(action);
    try {
      const res = await apiRequest<BulkIncidentResponse>('/api/incidents/bulk', {
        method: 'POST',
        body: JSON.stringify({ ids, action }),
      });
      await queryClient.invalidateQueries({ queryKey: ['incidents'] });
      if (action === 'resolve') {
        if (res.affected === 0 && res.skipped > 0) {
          notify.info(`All ${res.skipped} selected incident(s) were already resolved`);
        } else if (res.skipped > 0) {
          notify.success(
            `Resolved ${res.affected} incident${res.affected === 1 ? '' : 's'} (${res.skipped} already resolved)`,
          );
        } else {
          notify.success(`Resolved ${res.affected} incident${res.affected === 1 ? '' : 's'}`);
        }
      } else {
        notify.success(`Deleted ${res.affected} incident${res.affected === 1 ? '' : 's'}`);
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
    setBulkStatus('monitoring');
    setApplyBulkImpact(false);
    setBulkImpact('major');
    setBulkMessage('');
    setBulkEditOpen(true);
  };

  const handleBulkEditSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;

    const payload: {
      status?: IncidentStatus;
      impact?: IncidentImpact;
      message?: string;
    } = {};
    if (applyBulkStatus) payload.status = bulkStatus;
    if (applyBulkImpact) payload.impact = bulkImpact;
    if (bulkMessage.trim()) payload.message = bulkMessage.trim();

    if (Object.keys(payload).length === 0) {
      notify.info('Choose at least one field or message to apply');
      return;
    }

    setBulkBusy('update');
    try {
      const res = await apiRequest<BulkIncidentResponse>('/api/incidents/bulk', {
        method: 'POST',
        body: JSON.stringify({ ids, action: 'update', payload }),
      });
      await queryClient.invalidateQueries({ queryKey: ['incidents'] });
      notify.success(`Updated ${res.affected} incident${res.affected === 1 ? '' : 's'}`);
      setBulkEditOpen(false);
      clearSelection();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Bulk update failed');
    } finally {
      setBulkBusy(null);
    }
  };

  const renderTimeline = (inc: IncidentRow) => (
    <IncidentTimeline
      items={inc.updates}
      theme="dark"
      renderActions={(upd) => (
        <>
          <button
            type="button"
            onClick={() => openEditUpdate(inc, upd as IncidentUpdateRow)}
            aria-label="Edit update"
            className="flex h-6 w-6 items-center justify-center rounded text-zinc-500 transition-colors hover:bg-[#18181b] hover:text-zinc-200"
          >
            <Pencil className="h-3 w-3" />
          </button>
          {inc.updates.length > 1 && (
            <button
              type="button"
              onClick={() => setDeleteUpdateTarget({ incidentId: inc.id, updateId: upd.id })}
              aria-label="Delete update"
              className="flex h-6 w-6 items-center justify-center rounded text-zinc-500 transition-colors hover:bg-[#18181b] hover:text-[#ef4444]"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
        </>
      )}
    />
  );

  return (
    <div className="flex flex-1 flex-col space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">Incidents</h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            Track auto-detected outages and post manual incident timeline updates.
          </p>
        </div>
        {incidentsList.length > 0 && (
          <Button onClick={openCreateIncident} disabled={pages.length === 0}>
            <Plus className="h-4 w-4" />
            New Incident
          </Button>
        )}
      </div>

      {/* Unified h-9 Filter, Sort & View Mode Toolbar */}
      {incidentsList.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search incidents..."
              className="h-9 pl-9 text-xs"
            />
          </div>

          <div className="w-36">
            <Select
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v as IncidentStatusFilter)}
            >
              <SelectTrigger>
                <SelectValue placeholder="All Statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="active">Active (Open)</SelectItem>
                <SelectItem value="investigating">Investigating</SelectItem>
                <SelectItem value="identified">Identified</SelectItem>
                <SelectItem value="monitoring">Monitoring</SelectItem>
                <SelectItem value="resolved">Resolved</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="w-32">
            <Select
              value={impactFilter}
              onValueChange={(v) => setImpactFilter(v as IncidentImpactFilter)}
            >
              <SelectTrigger>
                <SelectValue placeholder="All Impacts" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Impacts</SelectItem>
                <SelectItem value="critical">Critical</SelectItem>
                <SelectItem value="major">Major</SelectItem>
                <SelectItem value="minor">Minor</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="w-36">
            <Select
              value={sourceFilter}
              onValueChange={(v) => setSourceFilter(v as IncidentSourceFilter)}
            >
              <SelectTrigger>
                <SelectValue placeholder="All Sources" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Sources</SelectItem>
                <SelectItem value="auto">Auto-detected</SelectItem>
                <SelectItem value="manual">Manual</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="w-36">
            <Select value={pageFilter} onValueChange={setPageFilter}>
              <SelectTrigger>
                <SelectValue placeholder="All Pages" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Pages</SelectItem>
                {pages.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="w-52">
            <Select value={sortBy} onValueChange={(v) => setSortBy(v as IncidentSortMode)}>
              <SelectTrigger className="gap-2">
                <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                  <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  <SelectValue />
                </span>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="newest">Sort: Newest First</SelectItem>
                <SelectItem value="oldest">Sort: Oldest First</SelectItem>
                <SelectItem value="status_active">Sort: Status (Active First)</SelectItem>
                <SelectItem value="impact_highest">Sort: Impact (Highest)</SelectItem>
                <SelectItem value="duration_longest">Sort: Duration (Longest)</SelectItem>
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
      ) : incidentsList.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-[#222226] bg-[#111113] px-4 py-14 text-center">
          <AlertTriangle className="h-8 w-8 text-zinc-600" />
          <h3 className="mt-3 text-sm font-medium text-zinc-200">No incidents recorded</h3>
          <p className="mt-1 max-w-sm text-xs text-zinc-500">
            Auto-detected outages and manual status updates will appear here.
          </p>
          {pages.length === 0 ? (
            <Button asChild variant="secondary" className="mt-4">
              <Link to="/status-pages">
                Go to Status Pages
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          ) : (
            <Button className="mt-4" onClick={openCreateIncident}>
              <Plus className="h-4 w-4" />
              Create Incident
            </Button>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-[#222226] bg-[#111113] py-12 text-center text-sm text-zinc-500">
          No incidents match your filters.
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
              {activeFilteredCount} active · {filtered.length} total
            </span>
          </div>

          <div className="space-y-4">
            {filtered.map((inc, idx) => {
              const isSelected = selectedIds.has(inc.id);
              return (
                <div
                  key={inc.id}
                  className={cn(
                    'space-y-4 rounded-lg border p-4 transition-colors',
                    isSelected
                      ? 'border-[#05d7a0]/40 bg-[#05d7a0]/[0.04]'
                      : 'border-[#222226] bg-[#111113]',
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <button
                        type="button"
                        role="checkbox"
                        aria-label={`Select ${inc.title}`}
                        aria-checked={isSelected}
                        onClick={(e) => handleItemCheckboxClick(e, inc.id, idx)}
                        className={cn(
                          'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#05d7a0]',
                          isSelected
                            ? 'border-[#10b981] bg-[#10b981] text-zinc-950'
                            : 'border-[#2e2e34] bg-[#09090b] hover:border-zinc-500',
                        )}
                      >
                        {isSelected && <Check className="h-3 w-3 stroke-[2.5]" />}
                      </button>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-sm font-semibold text-zinc-100">{inc.title}</h2>
                          <StatusBadge status={inc.status} />
                          <span className="rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.5 font-mono text-[10px] uppercase text-zinc-400">
                            {inc.impact}
                          </span>
                          {inc.isAuto && (
                            <span className="rounded border border-[#222226] bg-[#18181b] px-1.5 py-0.5 text-[10px] text-zinc-400">
                              Auto
                            </span>
                          )}
                        </div>
                        <div className="mt-1 text-xs text-zinc-500">
                          {inc.statusPageName} · Started {formatDateTime(inc.startedAt)}
                          {inc.downtimeSeconds !== null && (
                            <> · Duration {formatDuration(inc.downtimeSeconds)}</>
                          )}
                        </div>
                        {inc.affectedComponents.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {inc.affectedComponents.map((comp) => (
                              <span
                                key={comp.id}
                                className="rounded border border-[#222226] bg-[#09090b] px-2 py-0.5 text-[11px] text-zinc-300"
                              >
                                {comp.name}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <Button variant="secondary" size="sm" onClick={() => openPostUpdate(inc)}>
                        <MessageSquarePlus className="h-3.5 w-3.5" />
                        Post Update
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Edit incident"
                        onClick={() => openEditIncident(inc)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Delete incident"
                        className="text-zinc-500 hover:text-[#ef4444]"
                        onClick={() => setDeleteIncidentTarget(inc)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>

                  {/* Unified Pixel-Centered Vertical Timeline */}
                  {renderTimeline(inc)}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* Compact List (Table) View with Expandable Timeline Rows */
        <div className="overflow-hidden rounded-lg border border-[#222226] bg-[#111113]">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#222226] text-[10px] uppercase tracking-wider text-zinc-500">
                <tr>
                  <th className="w-10 px-3 py-2.5">
                    <button
                      type="button"
                      role="checkbox"
                      aria-label={allVisibleSelected ? 'Deselect all visible incidents' : 'Select all visible incidents'}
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
                  <th className="px-4 py-2.5 font-medium">Incident</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Impact</th>
                  <th className="px-4 py-2.5 font-medium">Affected</th>
                  <th className="px-4 py-2.5 font-medium">Started & Duration</th>
                  <th className="px-4 py-2.5 font-medium">Updates</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222226]">
                {filtered.map((inc, idx) => {
                  const isSelected = selectedIds.has(inc.id);
                  const isExpanded = expandedIds.has(inc.id);
                  const shownComps = inc.affectedComponents.slice(0, 2);
                  const extraComps = inc.affectedComponents.length - shownComps.length;

                  return (
                    <Fragment key={inc.id}>
                      <tr
                        onClick={() => toggleExpand(inc.id)}
                        className={cn(
                          'cursor-pointer transition-colors',
                          isSelected
                            ? 'bg-[#05d7a0]/[0.04] hover:bg-[#05d7a0]/[0.07]'
                            : 'hover:bg-[#18181b]',
                        )}
                      >
                        <td
                          className="w-10 px-3 py-3"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            role="checkbox"
                            aria-label={`Select ${inc.title}`}
                            aria-checked={isSelected}
                            onClick={(e) => handleItemCheckboxClick(e, inc.id, idx)}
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
                          <div className="flex items-center gap-2">
                            <ChevronRight
                              className={cn(
                                'h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform duration-150',
                                isExpanded && 'rotate-90 text-zinc-200',
                              )}
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium text-zinc-100">{inc.title}</span>
                                {inc.isAuto && (
                                  <span className="rounded border border-[#222226] bg-[#18181b] px-1.5 py-0.5 text-[10px] text-zinc-400">
                                    Auto
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-zinc-500">{inc.statusPageName}</div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={inc.status} />
                        </td>
                        <td className="px-4 py-3">
                          <span className="rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.5 font-mono text-[10px] uppercase text-zinc-300">
                            {inc.impact}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {inc.affectedComponents.length === 0 ? (
                            <span className="text-zinc-500">—</span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-1">
                              {shownComps.map((c) => (
                                <span
                                  key={c.id}
                                  className="rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.5 text-[10px] text-zinc-300"
                                >
                                  {c.name}
                                </span>
                              ))}
                              {extraComps > 0 && (
                                <span className="rounded border border-[#222226] bg-[#18181b] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                                  +{extraComps}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="text-zinc-300">{formatDateTime(inc.startedAt)}</div>
                          <div className="font-mono text-[11px] text-zinc-500">
                            {inc.downtimeSeconds !== null
                              ? formatDuration(inc.downtimeSeconds)
                              : 'Ongoing'}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-zinc-400">
                          {inc.updates.length}
                        </td>
                        <td
                          className="px-4 py-3 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              title="Post update"
                              aria-label="Post update"
                              onClick={() => openPostUpdate(inc)}
                            >
                              <MessageSquarePlus className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              title="Edit incident"
                              aria-label="Edit incident"
                              onClick={() => openEditIncident(inc)}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              title="Delete incident"
                              aria-label="Delete incident"
                              className="text-zinc-500 hover:text-[#ef4444]"
                              onClick={() => setDeleteIncidentTarget(inc)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-[#0d0d10]">
                          <td colSpan={8} className="px-6 py-4">
                            <div className="space-y-3">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                                  Timeline ({inc.updates.length})
                                </span>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => openPostUpdate(inc)}
                                >
                                  <MessageSquarePlus className="h-3.5 w-3.5" />
                                  Post Update
                                </Button>
                              </div>
                              {renderTimeline(inc)}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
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
          aria-label="Bulk incident actions"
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
              {openSelectedCount > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={bulkBusy !== null}
                  onClick={() => void runBulkAction('resolve')}
                  className="h-9"
                >
                  {bulkBusy === 'resolve' ? <Spinner /> : <CheckCircle2 className="h-3.5 w-3.5 text-[#05d7a0]" />}
                  Resolve ({openSelectedCount})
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

      {/* Bulk Edit Incidents Dialog */}
      <Dialog open={bulkEditOpen} onOpenChange={setBulkEditOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Bulk Edit ({selectedCount} incidents)</DialogTitle>
            <DialogDescription>
              Toggle only the fields you want to change. Unchecked fields keep each incident's existing values.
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
                      onValueChange={(v) => setBulkStatus(v as IncidentStatus)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="investigating">Investigating</SelectItem>
                        <SelectItem value="identified">Identified</SelectItem>
                        <SelectItem value="monitoring">Monitoring</SelectItem>
                        <SelectItem value="resolved">Resolved</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </div>

                <div className="space-y-2.5 rounded-lg border border-[#222226] bg-[#09090b] p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-zinc-200">Update Impact</span>
                    <Switch checked={applyBulkImpact} onCheckedChange={setApplyBulkImpact} />
                  </div>
                  {applyBulkImpact && (
                    <Select
                      value={bulkImpact}
                      onValueChange={(v) => setBulkImpact(v as IncidentImpact)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="minor">Minor</SelectItem>
                        <SelectItem value="major">Major</SelectItem>
                        <SelectItem value="critical">Critical</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label>Timeline Update Message (optional)</Label>
                  <Textarea
                    value={bulkMessage}
                    onChange={(e) => setBulkMessage(e.target.value)}
                    placeholder="Optional message appended to each selected incident's timeline..."
                  />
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
                  (!applyBulkStatus && !applyBulkImpact && !bulkMessage.trim())
                }
              >
                {bulkBusy === 'update' && <Spinner />}
                Apply to {selectedCount} Incident{selectedCount === 1 ? '' : 's'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Report / Edit Incident Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingIncident ? 'Edit Incident' : 'Report Incident'}</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={handleSaveIncident}
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <DialogBody>
              {!editingIncident && (
                <div className="space-y-1.5">
                  <Label>Status Page</Label>
                  <Select
                    value={statusPageId}
                    onValueChange={(next) => {
                      setStatusPageId(next);
                      setSelectedComponentIds([]);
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
              )}

              <div className="space-y-1.5">
                <Label>Affected Components</Label>
                <MultiSelectDropdown
                  options={componentOptions}
                  selected={selectedComponentIds}
                  onChange={setSelectedComponentIds}
                  placeholder="Select affected components..."
                  emptyOptionsText="No components configured on this status page."
                  searchPlaceholder="Search components..."
                />
              </div>

              <div className="space-y-1.5">
                <Label>Title</Label>
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Elevated API error rates"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>{editingIncident ? 'Current Status' : 'Initial Status'}</Label>
                  <Select
                    value={status}
                    onValueChange={(v) => {
                      const next = v as IncidentStatus;
                      setStatus(next);
                      if (next === 'resolved' && resolvedAt === null) {
                        const nowMs = Date.now();
                        setResolvedAt(Math.max(startedAt ?? nowMs, nowMs));
                      }
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="investigating">Investigating</SelectItem>
                      <SelectItem value="identified">Identified</SelectItem>
                      <SelectItem value="monitoring">Monitoring</SelectItem>
                      <SelectItem value="resolved">Resolved</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Impact</Label>
                  <Select value={impact} onValueChange={(v) => setImpact(v as IncidentImpact)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="minor">Minor</SelectItem>
                      <SelectItem value="major">Major</SelectItem>
                      <SelectItem value="critical">Critical</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div
                className={
                  editingIncident && status === 'resolved'
                    ? 'grid grid-cols-1 gap-3 sm:grid-cols-2'
                    : 'space-y-1.5'
                }
              >
                <div className="space-y-1.5">
                  <Label>{editingIncident ? 'Started At' : 'Started At (optional)'}</Label>
                  <DateTimePicker
                    value={startedAt}
                    onChange={(ts) => {
                      setStartedAt(ts);
                      setStartedAtTouched(true);
                      if (formError) setFormError(null);
                    }}
                    placeholder="Select start date & time"
                  />
                </div>
                {editingIncident && status === 'resolved' && (
                  <div className="space-y-1.5">
                    <Label>Resolved At</Label>
                    <DateTimePicker
                      value={resolvedAt}
                      onChange={(ts) => {
                        setResolvedAt(ts);
                        setResolvedAtTouched(true);
                        if (formError) setFormError(null);
                      }}
                      placeholder="Select resolution time"
                    />
                  </div>
                )}
              </div>

              {!editingIncident && (
                <div className="space-y-1.5">
                  <Label>Message</Label>
                  <Textarea
                    value={message}
                    onChange={(e) => {
                      setMessage(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    placeholder="We are investigating increased latency across EU endpoints..."
                  />
                </div>
              )}

              {formError && <p className="text-xs text-[#ef4444]">{formError}</p>}
            </DialogBody>

            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting && <Spinner />}
                {editingIncident ? 'Save Incident' : 'Publish Incident'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Post / Edit Timeline Update Dialog */}
      <Dialog
        open={Boolean(updateIncident)}
        onOpenChange={(o) => {
          if (!o) {
            setUpdateIncident(null);
            setEditingUpdate(null);
            setUpdateError(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingUpdate ? 'Edit Timeline Update' : `Update: ${updateIncident?.title}`}
            </DialogTitle>
          </DialogHeader>
          <form
            onSubmit={handleSaveUpdate}
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <DialogBody>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Status</Label>
                  <Select
                    value={updateStatus}
                    onValueChange={(v) => setUpdateStatus(v as IncidentStatus)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="investigating">Investigating</SelectItem>
                      <SelectItem value="identified">Identified</SelectItem>
                      <SelectItem value="monitoring">Monitoring</SelectItem>
                      <SelectItem value="resolved">Resolved</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>{editingUpdate ? 'Timestamp' : 'Timestamp (optional)'}</Label>
                  <DateTimePicker
                    value={updateCreatedAt}
                    onChange={(ts) => {
                      setUpdateCreatedAt(ts);
                      setUpdateCreatedAtTouched(true);
                    }}
                    placeholder="Select timestamp"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Update Message</Label>
                <Textarea
                  value={updateMessage}
                  onChange={(e) => {
                    setUpdateMessage(e.target.value);
                    if (updateError) setUpdateError(null);
                  }}
                  placeholder="A fix has been deployed and we are monitoring recovery."
                />
                {updateError && <p className="text-xs text-[#ef4444]">{updateError}</p>}
              </div>
            </DialogBody>
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setUpdateIncident(null);
                  setEditingUpdate(null);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={savingUpdate}>
                {savingUpdate && <Spinner />}
                {editingUpdate ? 'Save Update' : 'Post Update'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteIncidentTarget)}
        onOpenChange={(o) => !o && setDeleteIncidentTarget(null)}
        title="Delete Incident"
        description={`Permanently delete "${deleteIncidentTarget?.title}"?`}
        confirmLabel="Delete Incident"
        loading={deleting}
        onConfirm={handleConfirmDeleteIncident}
      />

      <ConfirmDialog
        open={Boolean(deleteUpdateTarget)}
        onOpenChange={(o) => !o && setDeleteUpdateTarget(null)}
        title="Delete Timeline Update"
        description="Remove this update entry from the incident timeline?"
        confirmLabel="Delete Update"
        loading={deleting}
        onConfirm={handleConfirmDeleteUpdate}
      />

      <ConfirmDialog
        open={bulkDeleteOpen}
        onOpenChange={setBulkDeleteOpen}
        title={`Delete ${selectedCount} incident${selectedCount === 1 ? '' : 's'}?`}
        description={`This permanently deletes ${selectedCount} selected incident${selectedCount === 1 ? '' : 's'} and all of their timeline updates. This action cannot be undone.`}
        confirmLabel={`Delete ${selectedCount} Incident${selectedCount === 1 ? '' : 's'}`}
        destructive
        loading={bulkBusy === 'delete'}
        onConfirm={() => void runBulkAction('delete')}
      />
    </div>
  );
}
