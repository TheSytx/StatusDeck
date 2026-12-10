import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  MessageSquarePlus,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import type { IncidentImpact, IncidentStatus } from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';
import { formatDateTime, formatDuration } from '@/lib/format';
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

export function IncidentsPage() {
  const queryClient = useQueryClient();

  // Create / Edit Incident dialog
  const [formOpen, setFormOpen] = useState(false);
  const [editingIncident, setEditingIncident] = useState<IncidentRow | null>(null);
  const [statusPageId, setStatusPageId] = useState('');
  const [selectedComponentIds, setSelectedComponentIds] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [status, setStatus] = useState<IncidentStatus>('investigating');
  const [impact, setImpact] = useState<IncidentImpact>('major');
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [resolvedAt, setResolvedAt] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Post / Edit Update dialog
  const [updateIncident, setUpdateIncident] = useState<IncidentRow | null>(null);
  const [editingUpdate, setEditingUpdate] = useState<IncidentUpdateRow | null>(null);
  const [updateStatus, setUpdateStatus] = useState<IncidentStatus>('identified');
  const [updateMessage, setUpdateMessage] = useState('');
  const [updateCreatedAt, setUpdateCreatedAt] = useState<number | null>(null);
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

  const componentOptions = useMemo<MultiSelectOption[]>(() => {
    const groupMap = new Map((selectedPageDetail?.groups ?? []).map((g) => [g.id, g.name]));
    return (selectedPageDetail?.components ?? []).map((c) => ({
      value: c.id,
      label: c.name,
      group: c.groupId ? (groupMap.get(c.groupId) ?? 'Components') : 'Standalone',
    }));
  }, [selectedPageDetail]);

  const openCreateIncident = () => {
    const now = new Date();
    now.setSeconds(0, 0);
    setEditingIncident(null);
    setStatusPageId(pages[0]?.id ?? '');
    setSelectedComponentIds([]);
    setTitle('');
    setStatus('investigating');
    setImpact('major');
    setStartedAt(now.getTime());
    setResolvedAt(null);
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
    setResolvedAt(inc.resolvedAt);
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
            ...(startedAt !== null ? { startedAt } : {}),
            ...(status === 'resolved' && resolvedAt !== null ? { resolvedAt } : {}),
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
            ...(startedAt !== null ? { startedAt } : {}),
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
    const now = new Date();
    now.setSeconds(0, 0);
    setUpdateIncident(inc);
    setEditingUpdate(null);
    setUpdateStatus(inc.status === 'resolved' ? 'resolved' : 'monitoring');
    setUpdateMessage('');
    setUpdateCreatedAt(now.getTime());
    setUpdateError(null);
  };

  const openEditUpdate = (inc: IncidentRow, upd: IncidentUpdateRow) => {
    setUpdateIncident(inc);
    setEditingUpdate(upd);
    setUpdateStatus(upd.status);
    setUpdateMessage(upd.message);
    setUpdateCreatedAt(upd.createdAt);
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
            ...(updateCreatedAt !== null ? { createdAt: updateCreatedAt } : {}),
          }),
        });
        notify.success('Timeline update saved');
      } else {
        await apiRequest(`/api/incidents/${updateIncident.id}/updates`, {
          method: 'POST',
          body: JSON.stringify({
            status: updateStatus,
            message: trimmed,
            ...(updateCreatedAt !== null ? { createdAt: updateCreatedAt } : {}),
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

  return (
    <div className="space-y-5">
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
      ) : (
        <div className="space-y-4">
          {incidentsList.map((inc) => (
            <div
              key={inc.id}
              className="space-y-4 rounded-lg border border-[#222226] bg-[#111113] p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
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
                    onClick={() => setDeleteIncidentTarget(inc)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-zinc-500 hover:text-[#ef4444]" />
                  </Button>
                </div>
              </div>

              {/* Unified Pixel-Centered Vertical Timeline */}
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
                        onClick={() =>
                          setDeleteUpdateTarget({ incidentId: inc.id, updateId: upd.id })
                        }
                        aria-label="Delete update"
                        className="flex h-6 w-6 items-center justify-center rounded text-zinc-500 transition-colors hover:bg-[#18181b] hover:text-[#ef4444]"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </>
                )}
              />
            </div>
          ))}
        </div>
      )}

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
                        const now = new Date();
                        now.setSeconds(0, 0);
                        setResolvedAt(Math.max(startedAt ?? now.getTime(), now.getTime()));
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
                    onChange={setUpdateCreatedAt}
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
    </div>
  );
}
