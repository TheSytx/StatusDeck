import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Mail, Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { ALERT_EVENT_TYPES, type AlertChannelType } from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';
import { notify } from '@/lib/toast';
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
import { Switch } from '@/components/ui/switch';

interface AlertChannelRow {
  id: string;
  name: string;
  type: AlertChannelType;
  enabled: boolean;
  isDefault: boolean;
  events: string[];
  configPreview: Record<string, unknown>;
}

const DEFAULT_EVENTS = [
  'monitor.down',
  'monitor.up',
  'tls.expiring',
  'incident.created',
  'incident.resolved',
];

const EVENT_LABELS: Record<string, { label: string; group: string }> = {
  'monitor.down': { label: 'Monitor Down', group: 'Monitor Events' },
  'monitor.up': { label: 'Monitor Recovered (Up)', group: 'Monitor Events' },
  'monitor.degraded': { label: 'Monitor Degraded', group: 'Monitor Events' },
  'tls.expiring': { label: 'TLS Certificate Expiring', group: 'Monitor Events' },
  'incident.created': { label: 'Incident Created', group: 'Incident & Maintenance' },
  'incident.updated': { label: 'Incident Updated', group: 'Incident & Maintenance' },
  'incident.resolved': { label: 'Incident Resolved', group: 'Incident & Maintenance' },
  'maintenance.scheduled': { label: 'Maintenance Scheduled', group: 'Incident & Maintenance' },
};

export function AlertChannelsPage() {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<AlertChannelRow | null>(null);
  const [name, setName] = useState('');
  const [type, setType] = useState<AlertChannelType>('discord');
  const [isDefault, setIsDefault] = useState(true);
  const [events, setEvents] = useState<string[]>(DEFAULT_EVENTS);
  const [cfg, setCfg] = useState<Record<string, string>>({});
  const [useGlobalSmtp, setUseGlobalSmtp] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AlertChannelRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['alert-channels'],
    queryFn: () => apiRequest<{ alertChannels: AlertChannelRow[] }>('/api/alert-channels'),
  });

  const { data: settingsData } = useQuery({
    queryKey: ['settings'],
    queryFn: () =>
      apiRequest<{
        settings: {
          smtpHost?: string;
          smtpPort?: number;
          smtpUser?: string;
          smtpFrom?: string;
          smtpSecure?: boolean;
        };
      }>('/api/settings'),
  });

  const globalSmtp = settingsData?.settings;
  const hasGlobalSmtp = Boolean(globalSmtp?.smtpHost?.trim());
  const channels = data?.alertChannels ?? [];

  const eventOptions = useMemo<MultiSelectOption[]>(
    () =>
      ALERT_EVENT_TYPES.map((ev) => ({
        value: ev,
        label: EVENT_LABELS[ev]?.label ?? ev,
        group: EVENT_LABELS[ev]?.group ?? 'Events',
      })),
    [],
  );

  const openCreate = () => {
    setEditing(null);
    setName('');
    setType('discord');
    setIsDefault(true);
    setEvents(DEFAULT_EVENTS);
    setCfg({});
    setUseGlobalSmtp(hasGlobalSmtp);
    setDialogOpen(true);
  };

  const openEdit = (ch: AlertChannelRow) => {
    setEditing(ch);
    setName(ch.name);
    setType(ch.type);
    setIsDefault(ch.isDefault);
    setEvents(ch.events.length > 0 ? ch.events : DEFAULT_EVENTS);
    if (ch.type === 'smtp') {
      const preview = ch.configPreview ?? {};
      setUseGlobalSmtp(preview.useGlobalSmtp === true || preview.useGlobalSmtp === 'true');
      const nextCfg: Record<string, string> = {};
      if (typeof preview.to === 'string' && preview.to) nextCfg.to = preview.to;
      if (typeof preview.host === 'string' && preview.host) nextCfg.host = preview.host;
      if (preview.port != null && String(preview.port)) nextCfg.port = String(preview.port);
      if (typeof preview.user === 'string' && preview.user) nextCfg.user = preview.user;
      if (typeof preview.from === 'string' && preview.from) nextCfg.from = preview.from;
      setCfg(nextCfg);
    } else {
      setUseGlobalSmtp(false);
      setCfg({});
    }
    setDialogOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || events.length === 0) return;

    const payloadConfig: Record<string, unknown> =
      type === 'smtp'
        ? useGlobalSmtp
          ? {
              useGlobalSmtp: true,
              ...(cfg.to?.trim() ? { to: cfg.to.trim() } : {}),
            }
          : {
              ...cfg,
              useGlobalSmtp: false,
            }
        : cfg;

    setSubmitting(true);
    try {
      if (editing) {
        await apiRequest(`/api/alert-channels/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: name.trim(),
            type,
            isDefault,
            events,
            ...(Object.keys(payloadConfig).length > 0 ? { config: payloadConfig } : {}),
          }),
        });
        notify.success('Alert channel updated');
      } else {
        await apiRequest('/api/alert-channels', {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim(),
            type,
            isDefault,
            events,
            config: payloadConfig,
          }),
        });
        notify.success('Alert channel created');
      }
      await queryClient.invalidateQueries({ queryKey: ['alert-channels'] });
      setDialogOpen(false);
      setEditing(null);
      setName('');
      setCfg({});
      setUseGlobalSmtp(false);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to save channel');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTest = async (id: string) => {
    setTestingId(id);
    try {
      await apiRequest(`/api/alert-channels/${id}/test`, { method: 'POST' });
      notify.success('Test notification delivered');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Test delivery failed');
    } finally {
      setTestingId(null);
    }
  };

  const handleToggleEnabled = async (ch: AlertChannelRow) => {
    try {
      await apiRequest(`/api/alert-channels/${ch.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !ch.enabled }),
      });
      await queryClient.invalidateQueries({ queryKey: ['alert-channels'] });
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/alert-channels/${deleteTarget.id}`, { method: 'DELETE' });
      await queryClient.invalidateQueries({ queryKey: ['alert-channels'] });
      notify.success('Alert channel deleted');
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
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">Alert Channels</h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            Encrypted Discord, Telegram, Slack, SMTP, and HMAC-signed Generic Webhooks.
          </p>
        </div>
        {channels.length > 0 && (
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add Channel
          </Button>
        )}
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-14">
          <Spinner className="text-[#05d7a0]" />
        </div>
      ) : channels.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-[#222226] bg-[#111113] px-4 py-14 text-center">
          <Bell className="h-8 w-8 text-zinc-600" />
          <h3 className="mt-3 text-sm font-medium text-zinc-200">No alert channels configured</h3>
          <p className="mt-1 max-w-sm text-xs text-zinc-500">
            Connect Discord, Telegram, Slack, SMTP Email, or a Generic Webhook to receive instant outage alerts.
          </p>
          <Button className="mt-4" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add Alert Channel
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {channels.map((ch) => (
            <div
              key={ch.id}
              className="space-y-3 rounded-lg border border-[#222226] bg-[#111113] p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-zinc-100">{ch.name}</h2>
                    <span className="rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.5 font-mono text-[10px] uppercase text-zinc-300">
                      {ch.type}
                    </span>
                    {ch.type === 'smtp' &&
                      (ch.configPreview?.useGlobalSmtp === true ||
                        ch.configPreview?.useGlobalSmtp === 'true') && (
                        <span className="rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.5 text-[10px] text-zinc-300">
                          Global SMTP
                        </span>
                      )}
                    {ch.isDefault && (
                      <span className="rounded border border-[#222226] bg-[#18181b] px-1.5 py-0.5 text-[10px] text-[#05d7a0]">
                        Default
                      </span>
                    )}
                  </div>
                  {ch.type === 'smtp' && typeof ch.configPreview?.to === 'string' && ch.configPreview.to && (
                    <div className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-zinc-400">
                      <Mail className="h-3 w-3 shrink-0 text-zinc-500" />
                      <span className="truncate">{ch.configPreview.to}</span>
                    </div>
                  )}
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {ch.events.map((ev) => (
                      <span
                        key={ev}
                        className="rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400"
                      >
                        {ev}
                      </span>
                    ))}
                  </div>
                </div>
                <Switch
                  checked={ch.enabled}
                  onCheckedChange={() => void handleToggleEnabled(ch)}
                />
              </div>

              <div className="flex items-center justify-between border-t border-[#222226] pt-3">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={testingId === ch.id}
                  onClick={() => void handleTest(ch.id)}
                >
                  {testingId === ch.id ? <Spinner /> : <Send className="h-3.5 w-3.5" />}
                  Test Notification
                </Button>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Edit alert channel"
                    onClick={() => openEdit(ch)}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Delete alert channel"
                    className="text-zinc-500 hover:text-[#ef4444]"
                    onClick={() => setDeleteTarget(ch)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add / Edit Alert Channel Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit Alert Channel' : 'Add Alert Channel'}</DialogTitle>
            <DialogDescription>
              Credentials and webhook URLs are encrypted at rest with AES-256-GCM.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <DialogBody>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Channel Name</Label>
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ops Discord"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Provider</Label>
                  <Select
                    value={type}
                    onValueChange={(v) => {
                      const nextType = v as AlertChannelType;
                      setType(nextType);
                      setCfg({});
                      setUseGlobalSmtp(nextType === 'smtp' ? hasGlobalSmtp : false);
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="discord">Discord Webhook</SelectItem>
                      <SelectItem value="telegram">Telegram Bot</SelectItem>
                      <SelectItem value="slack">Slack Webhook</SelectItem>
                      <SelectItem value="smtp">SMTP Email</SelectItem>
                      <SelectItem value="webhook">Generic Webhook (HMAC-SHA256)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {type === 'discord' && (
                <div className="space-y-1.5">
                  <Label>Discord Webhook URL</Label>
                  <Input
                    value={cfg.webhookUrl || ''}
                    onChange={(e) => setCfg({ ...cfg, webhookUrl: e.target.value })}
                    placeholder={
                      editing
                        ? 'Leave empty to keep existing webhook URL'
                        : 'https://discord.com/api/webhooks/...'
                    }
                    required={!editing}
                  />
                </div>
              )}

              {type === 'slack' && (
                <div className="space-y-1.5">
                  <Label>Slack Incoming Webhook URL</Label>
                  <Input
                    value={cfg.webhookUrl || ''}
                    onChange={(e) => setCfg({ ...cfg, webhookUrl: e.target.value })}
                    placeholder={
                      editing
                        ? 'Leave empty to keep existing webhook URL'
                        : 'https://hooks.slack.com/services/...'
                    }
                    required={!editing}
                  />
                </div>
              )}

              {type === 'telegram' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>Bot Token</Label>
                    <Input
                      value={cfg.botToken || ''}
                      onChange={(e) => setCfg({ ...cfg, botToken: e.target.value })}
                      placeholder={editing ? 'Leave empty to keep existing' : '123456:ABC-DEF...'}
                      required={!editing}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Chat ID</Label>
                    <Input
                      value={cfg.chatId || ''}
                      onChange={(e) => setCfg({ ...cfg, chatId: e.target.value })}
                      placeholder={editing ? 'Leave empty to keep existing' : '-1001234567890'}
                      required={!editing}
                    />
                  </div>
                </div>
              )}

              {type === 'smtp' && (
                <div className="space-y-3">
                  <FormToggleField
                    label="Use Global SMTP from Settings"
                    checked={useGlobalSmtp}
                    onCheckedChange={setUseGlobalSmtp}
                    helpText="Reuse the SMTP server configured in Settings -> Email & SMTP so you only need a recipient email."
                  />

                  {useGlobalSmtp ? (
                    <>
                      {hasGlobalSmtp ? (
                        <div className="flex items-center justify-between gap-2 rounded-md border border-[#222226] bg-[#09090b] px-3 py-2 text-xs">
                          <span className="truncate font-mono text-zinc-300">
                            {globalSmtp?.smtpHost}:{globalSmtp?.smtpPort || 587}
                            {globalSmtp?.smtpFrom ? ` · ${globalSmtp.smtpFrom}` : ''}
                          </span>
                          <span className="shrink-0 text-[11px] text-[#05d7a0]">Ready</span>
                        </div>
                      ) : (
                        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                          Global SMTP is not configured yet. Set it up in{' '}
                          <Link
                            to="/settings/email"
                            onClick={() => setDialogOpen(false)}
                            className="font-medium underline underline-offset-2 hover:text-amber-200"
                          >
                            Settings → Email & SMTP
                          </Link>{' '}
                          before sending alerts.
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <Label>Recipient Email</Label>
                        <Input
                          type="email"
                          value={cfg.to || ''}
                          onChange={(e) => setCfg({ ...cfg, to: e.target.value })}
                          placeholder="ops@example.com"
                          required
                        />
                      </div>
                    </>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label>SMTP Host</Label>
                        <Input
                          value={cfg.host || ''}
                          onChange={(e) => setCfg({ ...cfg, host: e.target.value })}
                          placeholder="smtp.example.com"
                          required={!editing || Boolean(editing.configPreview?.useGlobalSmtp)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>SMTP Port</Label>
                        <Input
                          type="number"
                          value={cfg.port || '587'}
                          onChange={(e) => setCfg({ ...cfg, port: e.target.value })}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Username</Label>
                        <Input
                          value={cfg.user || ''}
                          onChange={(e) => setCfg({ ...cfg, user: e.target.value })}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Password</Label>
                        <Input
                          type="password"
                          value={cfg.pass || ''}
                          onChange={(e) => setCfg({ ...cfg, pass: e.target.value })}
                          placeholder={
                            editing ? 'Leave empty to keep existing password' : 'Enter SMTP password'
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>From Address</Label>
                        <Input
                          value={cfg.from || ''}
                          onChange={(e) => setCfg({ ...cfg, from: e.target.value })}
                          placeholder="alerts@example.com"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Recipient Email</Label>
                        <Input
                          type="email"
                          value={cfg.to || ''}
                          onChange={(e) => setCfg({ ...cfg, to: e.target.value })}
                          placeholder="ops@example.com"
                          required={!editing}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {type === 'webhook' && (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label>Webhook URL</Label>
                    <Input
                      value={cfg.url || ''}
                      onChange={(e) => setCfg({ ...cfg, url: e.target.value })}
                      placeholder="https://example.com/webhooks/statusdeck"
                      required={!editing}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Signing Secret (HMAC-SHA256, optional)</Label>
                    <Input
                      type="password"
                      value={cfg.secret || ''}
                      onChange={(e) => setCfg({ ...cfg, secret: e.target.value })}
                      placeholder={editing ? 'Leave empty to keep existing secret' : 'whsec_...'}
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Trigger Events</Label>
                  <MultiSelectDropdown
                    options={eventOptions}
                    selected={events}
                    onChange={setEvents}
                    placeholder="Select trigger events..."
                    searchPlaceholder="Search events..."
                  />
                </div>

                <FormToggleField
                  label="Default Channel"
                  checked={isDefault}
                  onCheckedChange={setIsDefault}
                  helpText="Receive alerts for all monitors without explicit channel overrides."
                />
              </div>
            </DialogBody>

            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!name.trim() || events.length === 0 || submitting}>
                {submitting && <Spinner />}
                {editing ? 'Save Channel' : 'Create Channel'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Delete Alert Channel"
        description={`Delete "${deleteTarget?.name}"?`}
        confirmLabel="Delete Channel"
        loading={deleting}
        onConfirm={handleDelete}
      />
    </div>
  );
}
