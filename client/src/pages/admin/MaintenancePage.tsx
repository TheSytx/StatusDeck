import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Pencil, Plus, Trash2, Wrench } from 'lucide-react';
import type { MaintenanceStatus, MonitorSummary } from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { notify } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DateTimePicker } from '@/components/ui/date-time-picker';
import {
  Dialog,
  DialogBody,
  DialogContent,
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

export function MaintenancePage() {
  const queryClient = useQueryClient();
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

  return (
    <div className="space-y-5">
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
      ) : (
        <div className="space-y-3">
          {list.map((m) => (
            <div
              key={m.id}
              className="flex flex-wrap items-start justify-between gap-4 rounded-lg border border-[#222226] bg-[#111113] p-4"
            >
              <div className="space-y-1.5">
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
                  onClick={() => setDeleteTarget(m)}
                >
                  <Trash2 className="h-3.5 w-3.5 text-zinc-500 hover:text-[#ef4444]" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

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
    </div>
  );
}
