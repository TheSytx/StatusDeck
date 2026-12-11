import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Globe, Plus, Settings2, Trash2 } from 'lucide-react';
import {
  DEFAULT_UPDATE_CHANNELS,
  STATUS_PAGE_THEME_OPTIONS,
  type DomainSyncResult,
  type PublicLocale,
  type StatusPageTheme,
  type UpdateChannelType,
} from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';
import { pluralize } from '@/lib/format';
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

interface StatusPageRow {
  id: string;
  name: string;
  slug: string;
  customDomain: string | null;
  theme: StatusPageTheme;
  language: PublicLocale;
  brandColor: string;
  isPublic: boolean;
  enableUpdates: boolean;
  enabledUpdateChannels: UpdateChannelType[];
  groupCount: number;
  componentCount: number;
  subscriberCount: number;
}

const UPDATE_CHANNEL_OPTIONS: MultiSelectOption[] = [
  { value: 'email', label: 'Email Subscriptions', group: 'Subscribers' },
  { value: 'webhook', label: 'Webhook Subscriptions', group: 'Subscribers' },
  { value: 'rss', label: 'RSS / Atom Feed', group: 'Feeds & API' },
  { value: 'json', label: 'JSON Status API', group: 'Feeds & API' },
];

export function StatusPagesPage() {
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [customDomain, setCustomDomain] = useState('');
  const [theme, setTheme] = useState<StatusPageTheme>('light');
  const [language, setLanguage] = useState<PublicLocale>('en');
  const [brandColor, setBrandColor] = useState('#05d7a0');
  const [enableUpdates, setEnableUpdates] = useState(true);
  const [enabledUpdateChannels, setEnabledUpdateChannels] = useState<UpdateChannelType[]>([
    ...DEFAULT_UPDATE_CHANNELS,
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<StatusPageRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['status-pages'],
    queryFn: () => apiRequest<{ statusPages: StatusPageRow[] }>('/api/status-pages'),
  });

  const pages = data?.statusPages ?? [];

  const handleNameChange = (val: string) => {
    setName(val);
    if (!slug || slug === name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')) {
      setSlug(val.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''));
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !slug.trim()) return;
    setSubmitting(true);
    try {
      const created = await apiRequest<{ domainSync?: DomainSyncResult | null }>(
        '/api/status-pages',
        {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim(),
            slug: slug.trim().toLowerCase(),
            customDomain: customDomain.trim() || null,
            theme,
            language,
            brandColor,
            enableUpdates,
            enabledUpdateChannels,
          }),
        },
      );
      await queryClient.invalidateQueries({ queryKey: ['status-pages'] });
      if (created.domainSync?.attempted) {
        if (created.domainSync.ok) {
          notify.success('Status page created', created.domainSync.message);
        } else {
          notify.error(
            'Status page created, but Cloudflare sync failed',
            created.domainSync.error || 'Check Settings → Domains',
          );
        }
      } else {
        notify.success('Status page created');
      }
      setCreateOpen(false);
      setName('');
      setSlug('');
      setCustomDomain('');
      setEnableUpdates(true);
      setEnabledUpdateChannels([...DEFAULT_UPDATE_CHANNELS]);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to create status page');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/status-pages/${deleteTarget.id}`, { method: 'DELETE' });
      await queryClient.invalidateQueries({ queryKey: ['status-pages'] });
      notify.success('Status page deleted');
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
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">Status Pages</h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            Publish branded status pages with collapsible groups, custom domains, and EN/TR localization.
          </p>
        </div>
        {pages.length > 0 && (
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            New Status Page
          </Button>
        )}
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-16">
          <Spinner className="text-[#05d7a0]" />
        </div>
      ) : pages.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-[#222226] bg-[#111113] px-4 py-14 text-center">
          <Globe className="h-8 w-8 text-zinc-600" />
          <h3 className="mt-3 text-sm font-medium text-zinc-200">No status pages yet</h3>
          <p className="mt-1 max-w-sm text-xs text-zinc-500">
            Create a public status page for each project with its own theme, language, and custom domain.
          </p>
          <Button className="mt-4" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            New Status Page
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          {pages.map((p) => {
            const updatesDisabled =
              !p.enableUpdates ||
              !Array.isArray(p.enabledUpdateChannels) ||
              p.enabledUpdateChannels.length === 0;

            return (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[#222226] bg-[#111113] p-5 transition-colors hover:border-zinc-700"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: p.brandColor }}
                    />
                    <h2 className="truncate text-sm font-semibold text-zinc-100">{p.name}</h2>
                    <span className="rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.5 font-mono text-[10px] uppercase text-zinc-400">
                      {p.language}
                    </span>
                    <span className="rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.5 font-mono text-[10px] uppercase text-zinc-400">
                      {p.theme}
                    </span>
                    <span
                      className={
                        p.isPublic
                          ? 'rounded border border-[#10b981]/30 bg-[#10b981]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#05d7a0]'
                          : 'rounded border border-[#222226] bg-[#18181b] px-1.5 py-0.5 text-[10px] font-medium text-zinc-400'
                      }
                    >
                      {p.isPublic ? 'Public' : 'Private'}
                    </span>
                    {updatesDisabled && (
                      <span className="rounded border border-[#222226] bg-[#18181b] px-1.5 py-0.5 text-[10px] font-medium text-zinc-400">
                        Updates Off
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
                    <span className="font-mono text-zinc-400">/s/{p.slug}</span>
                    {p.customDomain && (
                      <>
                        <span>·</span>
                        <span className="font-mono text-[#05d7a0]">{p.customDomain}</span>
                      </>
                    )}
                    <span>·</span>
                    <span>{pluralize(p.groupCount, 'group')}</span>
                    <span>·</span>
                    <span>{pluralize(p.componentCount, 'component')}</span>
                    <span>·</span>
                    <span>{pluralize(p.subscriberCount, 'subscriber')}</span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <Button asChild variant="secondary" size="sm">
                    <Link to={`/status-pages/${p.id}`}>
                      <Settings2 className="h-3.5 w-3.5" />
                      Configure
                    </Link>
                  </Button>
                  <Button asChild variant="ghost" size="sm">
                    <a
                      href={
                        p.customDomain?.trim() ? `https://${p.customDomain.trim()}` : `/s/${p.slug}`
                      }
                      target="_blank"
                      rel="noreferrer"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open
                    </a>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Delete status page"
                    className="text-zinc-500 hover:text-[#ef4444]"
                    onClick={() => setDeleteTarget(p)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Status Page</DialogTitle>
            <DialogDescription>
              Configure public branding, default theme, language, update channels, and optional custom domain.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <DialogBody>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="sp-name">Page Name</Label>
                  <Input
                    id="sp-name"
                    value={name}
                    onChange={(e) => handleNameChange(e.target.value)}
                    placeholder="Acme Status"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sp-slug">URL Slug</Label>
                  <Input
                    id="sp-slug"
                    value={slug}
                    onChange={(e) => setSlug(e.target.value.toLowerCase())}
                    placeholder="acme-status"
                    required
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sp-domain">Custom Domain (optional)</Label>
                <Input
                  id="sp-domain"
                  value={customDomain}
                  onChange={(e) => setCustomDomain(e.target.value)}
                  placeholder="status.example.com"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label>Default Theme</Label>
                  <Select value={theme} onValueChange={(v) => setTheme(v as StatusPageTheme)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {STATUS_PAGE_THEME_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Language</Label>
                  <Select value={language} onValueChange={(v) => setLanguage(v as PublicLocale)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="en">English (EN)</SelectItem>
                      <SelectItem value="tr">Türkçe (TR)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sp-color">Brand Color</Label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={brandColor}
                      onChange={(e) => setBrandColor(e.target.value)}
                      className="h-9 w-10 cursor-pointer rounded-md border border-[#222226] bg-[#09090b] p-1"
                    />
                    <Input
                      id="sp-color"
                      value={brandColor}
                      onChange={(e) => setBrandColor(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormToggleField
                  label="Get Updates Menu"
                  checked={enableUpdates}
                  onCheckedChange={setEnableUpdates}
                  onLabel="Enabled"
                  offLabel="Disabled"
                />
                <div className="space-y-1.5">
                  <Label>Allowed Update Channels</Label>
                  <MultiSelectDropdown
                    options={UPDATE_CHANNEL_OPTIONS}
                    selected={enabledUpdateChannels}
                    onChange={(next) => setEnabledUpdateChannels(next as UpdateChannelType[])}
                    placeholder="Select channels..."
                    searchPlaceholder="Search channels..."
                    disabled={!enableUpdates}
                  />
                </div>
              </div>
            </DialogBody>

            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!name.trim() || !slug.trim() || submitting}>
                {submitting && <Spinner />}
                Create Status Page
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Delete Status Page"
        description={`Delete "${deleteTarget?.name}" along with its component groups, incidents, and subscriber records?`}
        confirmLabel="Delete Status Page"
        loading={deleting}
        onConfirm={handleDelete}
      />
    </div>
  );
}
