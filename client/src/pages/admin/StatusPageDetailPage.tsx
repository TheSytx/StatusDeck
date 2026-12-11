import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  AlertTriangle,
  ArrowLeft,
  BellRing,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  ExternalLink,
  FolderPlus,
  Globe,
  GripVertical,
  Layers,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  Rss,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DEFAULT_UPDATE_CHANNELS,
  STATUS_PAGE_THEME_OPTIONS,
  UPTIME_DATA_SOURCE_OPTIONS,
  type DateFormatOption,
  type DomainConfigSummary,
  type DomainProvider,
  type DomainSyncResult,
  type DomainVerifyResponse,
  type HistoryDepth,
  type MonitorSummary,
  type PublicLocale,
  type RecentNoticesDays,
  type ShortDateFormatOption,
  type StatusPageLayoutStyle,
  type StatusPageTheme,
  type TimeFormatOption,
  type UpdateChannelType,
  type UptimeDataSource,
  type UptimeDecimals,
} from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';
import { notify } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { DateOnlyPicker } from '@/components/ui/date-time-picker';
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
import { PageTabs, type PageTabItem } from '@/components/ui/page-tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { TimezoneSelect } from '@/components/ui/timezone-select';
import { UnsavedChangesBar } from '@/components/ui/unsaved-changes-bar';
import { StatusPageBadgesStudio } from '@/components/admin/StatusPageBadgesStudio';

interface PageDetail {
  id: string;
  name: string;
  slug: string;
  customDomain: string | null;
  description: string | null;
  logoUrl: string | null;
  logoLinkUrl: string | null;
  faviconUrl: string | null;
  brandColor: string;
  theme: StatusPageTheme;
  layoutStyle: StatusPageLayoutStyle;
  allowThemeToggle: boolean;
  uptimeDays: 30 | 60 | 90;
  uptimeDecimals: UptimeDecimals;
  uptimeDataSource: UptimeDataSource;
  recentNoticesDays: RecentNoticesDays;
  historyDepth: HistoryDepth;
  serviceStartedDate: string | null;
  dateFormat: DateFormatOption;
  shortDateFormat: ShortDateFormatOption;
  timeFormat: TimeFormatOption;
  timezone: string;
  enableUpdates: boolean;
  enabledUpdateChannels: UpdateChannelType[];
  language: PublicLocale;
  isPublic: boolean;
  showUptimePercentage: boolean;
  autoCreateIncidents: boolean;
  footerText: string | null;
}

function normalizePageDetail(sp: PageDetail): PageDetail {
  return {
    ...sp,
    name: sp.name ?? '',
    slug: sp.slug ?? '',
    customDomain: sp.customDomain ?? '',
    description: sp.description ?? '',
    logoUrl: sp.logoUrl ?? '',
    logoLinkUrl: sp.logoLinkUrl ?? '',
    faviconUrl: sp.faviconUrl ?? '',
    brandColor: sp.brandColor || '#05d7a0',
    theme: sp.theme,
    layoutStyle: sp.layoutStyle === 'boxed' ? 'boxed' : 'free',
    allowThemeToggle: Boolean(sp.allowThemeToggle),
    uptimeDays: (sp.uptimeDays ?? 90) as 30 | 60 | 90,
    uptimeDecimals: (sp.uptimeDecimals ?? 2) as UptimeDecimals,
    uptimeDataSource: sp.uptimeDataSource === 'incidents_only' ? 'incidents_only' : 'monitor_checks',
    recentNoticesDays: (sp.recentNoticesDays ?? 7) as RecentNoticesDays,
    historyDepth: (sp.historyDepth || 'all') as HistoryDepth,
    serviceStartedDate: sp.serviceStartedDate || null,
    dateFormat: (sp.dateFormat || 'MMMM DD, YYYY') as DateFormatOption,
    shortDateFormat: (sp.shortDateFormat || 'MMM DD, YYYY') as ShortDateFormatOption,
    timeFormat: (sp.timeFormat === '24h' ? '24h' : '12h') as TimeFormatOption,
    timezone: sp.timezone || 'UTC',
    enableUpdates: sp.enableUpdates ?? true,
    enabledUpdateChannels: Array.isArray(sp.enabledUpdateChannels)
      ? [...sp.enabledUpdateChannels]
      : [...DEFAULT_UPDATE_CHANNELS],
    language: sp.language,
    isPublic: Boolean(sp.isPublic),
    showUptimePercentage: Boolean(sp.showUptimePercentage),
    autoCreateIncidents: Boolean(sp.autoCreateIncidents),
    footerText: sp.footerText ?? '',
  };
}

function serializePageSnapshot(p: PageDetail): string {
  return JSON.stringify({
    name: p.name ?? '',
    slug: p.slug ?? '',
    customDomain: (p.customDomain ?? '').trim(),
    description: p.description ?? '',
    logoUrl: (p.logoUrl ?? '').trim(),
    logoLinkUrl: (p.logoLinkUrl ?? '').trim(),
    faviconUrl: (p.faviconUrl ?? '').trim(),
    brandColor: (p.brandColor || '#05d7a0').trim().toLowerCase(),
    theme: p.theme,
    layoutStyle: p.layoutStyle === 'boxed' ? 'boxed' : 'free',
    allowThemeToggle: Boolean(p.allowThemeToggle),
    uptimeDays: Number(p.uptimeDays ?? 90),
    uptimeDecimals: Number(p.uptimeDecimals ?? 2),
    uptimeDataSource: p.uptimeDataSource === 'incidents_only' ? 'incidents_only' : 'monitor_checks',
    recentNoticesDays: Number(p.recentNoticesDays ?? 7),
    historyDepth: p.historyDepth || 'all',
    serviceStartedDate: p.serviceStartedDate || null,
    dateFormat: p.dateFormat || 'MMMM DD, YYYY',
    shortDateFormat: p.shortDateFormat || 'MMM DD, YYYY',
    timeFormat: p.timeFormat === '24h' ? '24h' : '12h',
    timezone: p.timezone || 'UTC',
    enableUpdates: Boolean(p.enableUpdates),
    enabledUpdateChannels: [...(p.enabledUpdateChannels ?? [])].sort(),
    language: p.language,
    isPublic: Boolean(p.isPublic),
    showUptimePercentage: Boolean(p.showUptimePercentage),
    autoCreateIncidents: Boolean(p.autoCreateIncidents),
    footerText: p.footerText ?? '',
  });
}

const PROVIDER_LABELS: Record<DomainProvider, string> = {
  manual: 'Manual / Reverse Proxy',
  caddy_auto_tls: 'Auto-TLS Sidecar (Caddy)',
  cloudflare_tunnel: 'Cloudflare Tunnel',
  cloudflare_saas: 'Cloudflare for SaaS',
};

function extractDnsRecordHost(rawDomain: string | null | undefined): string {
  const cleaned = (rawDomain || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!cleaned) return 'status';
  const parts = cleaned.split('.').filter(Boolean);
  if (parts.length <= 2) return '@';
  return parts.slice(0, parts.length - 2).join('.');
}

const UPDATE_CHANNEL_OPTIONS: MultiSelectOption[] = [
  { value: 'email', label: 'Email Subscriptions', group: 'Subscribers' },
  { value: 'webhook', label: 'Webhook Subscriptions', group: 'Subscribers' },
  { value: 'rss', label: 'RSS / Atom Feed', group: 'Feeds & API' },
  { value: 'json', label: 'JSON Status API', group: 'Feeds & API' },
];

interface GroupRow {
  id: string;
  name: string;
  description: string | null;
  collapsedByDefault: boolean;
  sortOrder: number;
}

interface ComponentRow {
  id: string;
  groupId: string | null;
  monitorId: string | null;
  name: string;
  description: string | null;
  sortOrder: number;
}

function SortableComponentItem({
  comp,
  monitorName,
  onEdit,
  onDelete,
}: {
  comp: ComponentRow;
  monitorName: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: comp.id,
  });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.55 : 1,
      }}
      className="flex items-center justify-between gap-3 bg-[#09090b] px-3.5 py-2.5 text-sm"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Drag ${comp.name}`}
          className="flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded text-zinc-600 transition-colors hover:text-zinc-300 active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4" />
        </button>
        <div className="min-w-0">
          <div className="truncate text-zinc-200">{comp.name}</div>
          <div className="truncate text-xs text-zinc-500">Monitor: {monitorName}</div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <Button variant="ghost" size="icon-sm" aria-label="Edit component" onClick={onEdit}>
          <Pencil className="h-3.5 w-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Delete component"
          className="text-zinc-500 hover:text-[#ef4444]"
          onClick={onDelete}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

function SortableGroupCard({
  group,
  components,
  monitorNameMap,
  sensors,
  onEditGroup,
  onDeleteGroup,
  onEditComponent,
  onDeleteComponent,
  onReorderComponents,
}: {
  group: GroupRow;
  components: ComponentRow[];
  monitorNameMap: Map<string, string>;
  sensors: ReturnType<typeof useSensors>;
  onEditGroup: () => void;
  onDeleteGroup: () => void;
  onEditComponent: (c: ComponentRow) => void;
  onDeleteComponent: (c: ComponentRow) => void;
  onReorderComponents: (ordered: ComponentRow[]) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: group.id,
  });

  const handleCompDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = components.findIndex((c) => c.id === active.id);
    const newIndex = components.findIndex((c) => c.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    onReorderComponents(arrayMove(components, oldIndex, newIndex));
  };

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.6 : 1,
      }}
      className="overflow-hidden rounded-md border border-[#222226] bg-[#09090b]"
    >
      <div className="flex items-center justify-between border-b border-[#222226] bg-[#111113] px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            {...attributes}
            {...listeners}
            aria-label={`Drag group ${group.name}`}
            className="flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded text-zinc-600 transition-colors hover:text-zinc-300 active:cursor-grabbing"
          >
            <GripVertical className="h-4 w-4" />
          </button>
          <span className="truncate text-sm font-medium text-zinc-100">{group.name}</span>
          <span className="shrink-0 text-xs text-zinc-500">
            · {components.length} component{components.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button variant="ghost" size="icon-sm" aria-label="Edit group" onClick={onEditGroup}>
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Delete group"
            className="text-zinc-500 hover:text-[#ef4444]"
            onClick={onDeleteGroup}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {components.length === 0 ? (
        <div className="px-4 py-3 text-xs text-zinc-500">
          No components inside this group yet.
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleCompDragEnd}
        >
          <SortableContext
            items={components.map((c) => c.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="divide-y divide-[#222226]">
              {components.map((c) => (
                <SortableComponentItem
                  key={c.id}
                  comp={c}
                  monitorName={
                    c.monitorId ? (monitorNameMap.get(c.monitorId) ?? 'Linked') : 'Manual / Unlinked'
                  }
                  onEdit={() => onEditComponent(c)}
                  onDelete={() => onDeleteComponent(c)}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}
    </div>
  );
}

type StatusPageSection = 'general' | 'domain' | 'design' | 'components' | 'subscriptions' | 'badges';
type BadgeSubMode = 'footer' | 'svg';

export function StatusPageDetailPage() {
  const params = useParams();
  const id = params.id;
  const splat = (params['*'] || '').replace(/\/+$/, '');
  const queryClient = useQueryClient();

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const { data, isLoading } = useQuery({
    queryKey: ['status-page', id],
    queryFn: () =>
      apiRequest<{
        statusPage: PageDetail;
        groups: GroupRow[];
        components: ComponentRow[];
      }>(`/api/status-pages/${id}`),
    enabled: Boolean(id),
  });

  const { data: monitorsData } = useQuery({
    queryKey: ['monitors'],
    queryFn: () => apiRequest<{ monitors: MonitorSummary[] }>('/api/monitors'),
  });

  const { data: domainSummary } = useQuery({
    queryKey: ['domain-config-summary'],
    queryFn: () => apiRequest<DomainConfigSummary>('/api/settings/domains/summary'),
  });

  const [form, setForm] = useState<PageDetail | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<PageDetail | null>(null);
  const loadedPageIdRef = useRef<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingFavicon, setUploadingFavicon] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const faviconInputRef = useRef<HTMLInputElement | null>(null);
  const [verifyingDns, setVerifyingDns] = useState(false);
  const [syncingDomain, setSyncingDomain] = useState(false);
  const [dnsResult, setDnsResult] = useState<DomainVerifyResponse | null>(null);

  // Group dialog (create / edit)
  const [groupOpen, setGroupOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<GroupRow | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupCollapsed, setGroupCollapsed] = useState(true);
  const [savingGroup, setSavingGroup] = useState(false);

  // Component dialog (create / edit / move between groups)
  const [compOpen, setCompOpen] = useState(false);
  const [editingComp, setEditingComp] = useState<ComponentRow | null>(null);
  const [compName, setCompName] = useState('');
  const [compGroupId, setCompGroupId] = useState<string>('none');
  const [compMonitorId, setCompMonitorId] = useState<string>('none');
  const [compDesc, setCompDesc] = useState('');
  const [savingComp, setSavingComp] = useState(false);

  // Confirm delete
  const [deleteConfirm, setDeleteConfirm] = useState<{
    kind: 'group' | 'component';
    id: string;
    name: string;
  } | null>(null);
  const [deleteAutoIncidents, setDeleteAutoIncidents] = useState(false);
  const [deletingItem, setDeletingItem] = useState(false);

  const isDirty = useMemo(() => {
    if (!form || !savedSnapshot) return false;
    return serializePageSnapshot(form) !== serializePageSnapshot(savedSnapshot);
  }, [form, savedSnapshot]);

  const isDirtyRef = useRef(false);
  isDirtyRef.current = isDirty;

  useEffect(() => {
    if (data?.statusPage) {
      const normalized = normalizePageDetail(data.statusPage);
      const switchedPage = loadedPageIdRef.current !== normalized.id;
      loadedPageIdRef.current = normalized.id;
      setSavedSnapshot(normalized);
      // Preserve unsaved settings edits when groups/components trigger a query refetch
      if (switchedPage || !isDirtyRef.current) {
        setForm(normalizePageDetail(normalized));
      }
    }
  }, [data?.statusPage]);

  // Clean nested path routing (zero ?tab= query params)
  if (!id) {
    return <Navigate to="/status-pages" replace />;
  }
  if (splat === 'badges') {
    return <Navigate to={`/status-pages/${id}/badges/footer`} replace />;
  }

  let activeSection: StatusPageSection | null = null;
  let badgeMode: BadgeSubMode = 'footer';

  if (splat === 'general') {
    activeSection = 'general';
  } else if (splat === 'domain') {
    activeSection = 'domain';
  } else if (splat === 'design') {
    activeSection = 'design';
  } else if (splat === 'components') {
    activeSection = 'components';
  } else if (splat === 'subscriptions') {
    activeSection = 'subscriptions';
  } else if (splat === 'badges/footer') {
    activeSection = 'badges';
    badgeMode = 'footer';
  } else if (splat === 'badges/svg') {
    activeSection = 'badges';
    badgeMode = 'svg';
  }

  if (!activeSection) {
    return <Navigate to={`/status-pages/${id}/general`} replace />;
  }

  const handleUploadBrandAsset = async (
    file: File,
    field: 'logoUrl' | 'faviconUrl',
  ) => {
    const setBusy = field === 'logoUrl' ? setUploadingLogo : setUploadingFavicon;
    setBusy(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/uploads/brand', {
        method: 'POST',
        credentials: 'include',
        body: formData,
      });
      const json = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !json.url) {
        throw new Error(json.error || 'Upload failed');
      }
      setForm((prev) => (prev ? { ...prev, [field]: json.url! } : prev));
      notify.success(field === 'logoUrl' ? 'Logo uploaded' : 'Favicon uploaded');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDiscardSettings = () => {
    if (!savedSnapshot) return;
    setForm(normalizePageDetail(savedSnapshot));
  };

  const handleSaveSettings = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!id || !form || !isDirty) return;
    setSaving(true);
    try {
      const saveRes = await apiRequest<{
        statusPage: PageDetail | null;
        domainSync?: DomainSyncResult | null;
      }>(`/api/status-pages/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: form.name,
          slug: form.slug,
          customDomain: form.customDomain?.trim() || null,
          description: form.description || null,
          logoUrl: form.logoUrl?.trim() || null,
          logoLinkUrl: form.logoLinkUrl?.trim() || null,
          faviconUrl: form.faviconUrl?.trim() || null,
          brandColor: form.brandColor,
          theme: form.theme,
          layoutStyle: form.layoutStyle,
          allowThemeToggle: form.allowThemeToggle,
          uptimeDays: form.uptimeDays,
          uptimeDecimals: form.uptimeDecimals,
          uptimeDataSource: form.uptimeDataSource,
          recentNoticesDays: form.recentNoticesDays,
          historyDepth: form.historyDepth,
          serviceStartedDate: form.serviceStartedDate || null,
          dateFormat: form.dateFormat,
          shortDateFormat: form.shortDateFormat,
          timeFormat: form.timeFormat,
          timezone: form.timezone || 'UTC',
          enableUpdates: form.enableUpdates,
          enabledUpdateChannels: form.enabledUpdateChannels,
          language: form.language,
          isPublic: form.isPublic,
          showUptimePercentage: form.showUptimePercentage,
          autoCreateIncidents: form.autoCreateIncidents,
          footerText: form.footerText || null,
        }),
      });
      const nextSaved = normalizePageDetail(form);
      setSavedSnapshot(nextSaved);
      setForm(normalizePageDetail(nextSaved));
      isDirtyRef.current = false;
      setDnsResult(null);
      await queryClient.invalidateQueries({ queryKey: ['status-page', id] });
      await queryClient.invalidateQueries({ queryKey: ['status-pages'] });
      if (saveRes.domainSync?.attempted) {
        if (saveRes.domainSync.ok) {
          notify.success('Status page settings saved', saveRes.domainSync.message);
        } else {
          notify.error(
            'Settings saved, but Cloudflare sync failed',
            saveRes.domainSync.error || 'Check Settings → Domains',
          );
        }
      } else {
        notify.success('Status page settings saved');
      }
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleSyncDomain = async () => {
    if (!id) return;
    setSyncingDomain(true);
    try {
      const res = await apiRequest<{ sync: DomainSyncResult }>(
        `/api/status-pages/${id}/sync-domain`,
        { method: 'POST' },
      );
      notify.success('Domain synced', res.sync.message || 'Provider updated');
      void handleVerifyDns();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Cloudflare sync failed');
    } finally {
      setSyncingDomain(false);
    }
  };

  const handleVerifyDns = async () => {
    if (!id) return;
    setVerifyingDns(true);
    try {
      const res = await apiRequest<DomainVerifyResponse>(`/api/status-pages/${id}/verify-domain`, {
        method: 'POST',
      });
      setDnsResult(res);
      if (res.reachability.https && res.reachability.matchedSlug) {
        notify.success('Domain verified and live over HTTPS');
      } else if (res.resolved) {
        notify.info('DNS records found — check routing & SSL status below');
      } else {
        notify.info('No CNAME or A records found yet');
      }
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Domain verification failed');
    } finally {
      setVerifyingDns(false);
    }
  };

  const openCreateGroup = () => {
    setEditingGroup(null);
    setGroupName('');
    setGroupCollapsed(true);
    setGroupOpen(true);
  };

  const openEditGroup = (g: GroupRow) => {
    setEditingGroup(g);
    setGroupName(g.name);
    setGroupCollapsed(g.collapsedByDefault);
    setGroupOpen(true);
  };

  const handleSaveGroup = async (e: FormEvent) => {
    e.preventDefault();
    if (!id || !groupName.trim()) return;
    setSavingGroup(true);
    try {
      if (editingGroup) {
        await apiRequest(`/api/status-pages/${id}/groups/${editingGroup.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: groupName.trim(),
            collapsedByDefault: groupCollapsed,
          }),
        });
        notify.success('Component group updated');
      } else {
        await apiRequest(`/api/status-pages/${id}/groups`, {
          method: 'POST',
          body: JSON.stringify({
            name: groupName.trim(),
            collapsedByDefault: groupCollapsed,
            sortOrder: data?.groups.length ?? 0,
          }),
        });
        notify.success('Component group created');
      }
      await queryClient.invalidateQueries({ queryKey: ['status-page', id] });
      setGroupOpen(false);
      setEditingGroup(null);
      setGroupName('');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to save group');
    } finally {
      setSavingGroup(false);
    }
  };

  const openCreateComponent = () => {
    setEditingComp(null);
    setCompName('');
    setCompDesc('');
    setCompGroupId('none');
    setCompMonitorId('none');
    setCompOpen(true);
  };

  const openEditComponent = (c: ComponentRow) => {
    setEditingComp(c);
    setCompName(c.name);
    setCompDesc(c.description ?? '');
    setCompGroupId(c.groupId ?? 'none');
    setCompMonitorId(c.monitorId ?? 'none');
    setCompOpen(true);
  };

  const handleSaveComponent = async (e: FormEvent) => {
    e.preventDefault();
    if (!id || !compName.trim()) return;
    setSavingComp(true);
    try {
      const payload = {
        name: compName.trim(),
        description: compDesc.trim() || null,
        groupId: compGroupId === 'none' ? null : compGroupId,
        monitorId: compMonitorId === 'none' ? null : compMonitorId,
      };
      if (editingComp) {
        await apiRequest(`/api/status-pages/${id}/components/${editingComp.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify.success('Component updated');
      } else {
        await apiRequest(`/api/status-pages/${id}/components`, {
          method: 'POST',
          body: JSON.stringify({
            ...payload,
            sortOrder: data?.components.length ?? 0,
          }),
        });
        notify.success('Component added');
      }
      await queryClient.invalidateQueries({ queryKey: ['status-page', id] });
      setCompOpen(false);
      setEditingComp(null);
      setCompName('');
      setCompDesc('');
      setCompGroupId('none');
      setCompMonitorId('none');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to save component');
    } finally {
      setSavingComp(false);
    }
  };

  const openDeleteConfirm = (target: { kind: 'group' | 'component'; id: string; name: string }) => {
    setDeleteAutoIncidents(false);
    setDeleteConfirm(target);
  };

  const handleConfirmDelete = async () => {
    if (!id || !deleteConfirm) return;
    setDeletingItem(true);
    try {
      const path =
        deleteConfirm.kind === 'group'
          ? `/api/status-pages/${id}/groups/${deleteConfirm.id}`
          : `/api/status-pages/${id}/components/${deleteConfirm.id}${
              deleteAutoIncidents ? '?deleteAutoIncidents=true' : ''
            }`;
      const res = await apiRequest<{ ok: boolean; deletedAutoIncidents?: number }>(path, {
        method: 'DELETE',
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['status-page', id] }),
        ...(deleteConfirm.kind === 'component'
          ? [queryClient.invalidateQueries({ queryKey: ['incidents'] })]
          : []),
      ]);
      const cleaned = res.deletedAutoIncidents ?? 0;
      const wasComponent = deleteConfirm.kind === 'component';
      setDeleteConfirm(null);
      setDeleteAutoIncidents(false);
      if (wasComponent && cleaned > 0) {
        notify.success(
          `Component deleted (${cleaned} auto-detected incident${cleaned === 1 ? '' : 's'} cleaned up)`,
        );
      } else {
        notify.success(wasComponent ? 'Component deleted' : 'Group deleted');
      }
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeletingItem(false);
    }
  };

  const persistGroupOrder = async (ordered: GroupRow[]) => {
    if (!id) return;
    try {
      await apiRequest(`/api/status-pages/${id}/reorder`, {
        method: 'POST',
        body: JSON.stringify({
          groups: ordered.map((g, i) => ({ id: g.id, sortOrder: i })),
          components: [],
        }),
      });
      await queryClient.invalidateQueries({ queryKey: ['status-page', id] });
      notify.success('Group order saved');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to save order');
    }
  };

  const persistComponentOrder = async (ordered: ComponentRow[]) => {
    if (!id) return;
    try {
      await apiRequest(`/api/status-pages/${id}/reorder`, {
        method: 'POST',
        body: JSON.stringify({
          groups: [],
          components: ordered.map((c, i) => ({
            id: c.id,
            groupId: c.groupId,
            sortOrder: i,
          })),
        }),
      });
      await queryClient.invalidateQueries({ queryKey: ['status-page', id] });
      notify.success('Component order saved');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to save order');
    }
  };

  if (isLoading || !form) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner className="text-[#05d7a0]" />
      </div>
    );
  }

  const monitors = monitorsData?.monitors ?? [];
  const monitorNameMap = new Map(monitors.map((m) => [m.id, m.name]));
  const groups = data?.groups ?? [];
  const components = data?.components ?? [];
  const ungrouped = components.filter((c) => !c.groupId);

  const pageTabs: PageTabItem[] = [
    { to: `/status-pages/${id}/general`, label: 'General', icon: Settings2, end: true },
    { to: `/status-pages/${id}/domain`, label: 'Custom Domain', icon: Globe, end: true },
    { to: `/status-pages/${id}/design`, label: 'Design & Timeline', icon: Palette, end: true },
    {
      to: `/status-pages/${id}/components`,
      label: 'Components',
      icon: Layers,
      end: true,
      badge: components.length,
    },
    { to: `/status-pages/${id}/subscriptions`, label: 'Subscriptions', icon: BellRing, end: true },
    { to: `/status-pages/${id}/badges`, label: 'Badges & Widget', icon: Sparkles, end: false },
  ];

  const handleGroupDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = groups.findIndex((g) => g.id === active.id);
    const newIdx = groups.findIndex((g) => g.id === over.id);
    if (oldIdx === -1 || newIdx === -1) return;
    void persistGroupOrder(arrayMove(groups, oldIdx, newIdx));
  };

  const handleUngroupedDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = ungrouped.findIndex((c) => c.id === active.id);
    const newIdx = ungrouped.findIndex((c) => c.id === over.id);
    if (oldIdx === -1 || newIdx === -1) return;
    void persistComponentOrder(arrayMove(ungrouped, oldIdx, newIdx));
  };

  const rssEnabled = form.enableUpdates && form.enabledUpdateChannels.includes('rss');
  const jsonEnabled = form.enableUpdates && form.enabledUpdateChannels.includes('json');
  const activeCustomDomain = (savedSnapshot?.customDomain ?? form.customDomain ?? '').trim();
  const publicOrigin = activeCustomDomain ? `https://${activeCustomDomain}` : window.location.origin;
  const publicPageHref = activeCustomDomain ? `https://${activeCustomDomain}` : `/s/${form.slug}`;
  const rssUrl = `${publicOrigin}/s/${form.slug}/rss.xml`;
  const jsonUrl = `${publicOrigin}/s/${form.slug}/status.json`;

  const copyFeedUrl = (url: string, label: string) => {
    void navigator.clipboard.writeText(url);
    notify.success(`${label} URL copied`);
  };

  return (
    <div className="flex flex-1 flex-col space-y-6">
      {/* Persistent Page Header + Clean Path-Based Section Tabs */}
      <div className="space-y-4">
        <div>
          <Link
            to="/status-pages"
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Status Pages
          </Link>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold text-zinc-100">{form.name}</h1>
              <p className="font-mono text-xs text-zinc-400">
                {activeCustomDomain ? `https://${activeCustomDomain}` : `/s/${form.slug}`}
              </p>
            </div>
            <Button asChild variant="secondary">
              <a href={publicPageHref} target="_blank" rel="noreferrer">
                <ExternalLink className="h-4 w-4" />
                Open Public Page
              </a>
            </Button>
          </div>
        </div>

        <PageTabs items={pageTabs} ariaLabel="Status page configuration sections" />
      </div>

      {/* 1. GENERAL TAB */}
      {activeSection === 'general' && (
        <form
          onSubmit={handleSaveSettings}
          className="space-y-5 rounded-lg border border-[#222226] bg-[#111113] p-5"
        >
          <div className="border-b border-[#222226] pb-3">
            <h2 className="text-sm font-semibold text-zinc-100">General Settings</h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              Page identity, visibility, localization, and footer text.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1.5">
              <Label>Page Name</Label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Acme Status"
              />
            </div>

            <div className="space-y-1.5">
              <Label>URL Slug</Label>
              <Input
                value={form.slug}
                onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase() })}
                placeholder="acme-status"
              />
            </div>

            <div className="space-y-1.5">
              <Label>Public Language</Label>
              <Select
                value={form.language}
                onValueChange={(v) => setForm({ ...form, language: v as PublicLocale })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="en">English (en)</SelectItem>
                  <SelectItem value="tr">Türkçe (tr)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Footer Text (optional)</Label>
            <Input
              value={form.footerText ?? ''}
              onChange={(e) => setForm({ ...form, footerText: e.target.value })}
              placeholder="© 2026 Your Company"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormToggleField
              label="Publicly Accessible"
              checked={form.isPublic}
              onCheckedChange={(v) => setForm({ ...form, isPublic: v })}
              onLabel="Public"
              offLabel="Private"
            />
            <FormToggleField
              label="Auto Incidents"
              checked={form.autoCreateIncidents}
              onCheckedChange={(v) => setForm({ ...form, autoCreateIncidents: v })}
            />
          </div>
        </form>
      )}

      {/* 1B. CUSTOM DOMAIN TAB */}
      {activeSection === 'domain' && (
        <form
          onSubmit={handleSaveSettings}
          className="space-y-5 rounded-lg border border-[#222226] bg-[#111113] p-5"
        >
          <div className="border-b border-[#222226] pb-3">
            <h2 className="text-sm font-semibold text-zinc-100">Custom Domain</h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              Serve this public status page directly from your own hostname with automatic DNS and HTTPS verification.
            </p>
          </div>

          {/* Custom Domain + Provider-Aware DNS & HTTPS Verification */}
          {(() => {
            const activeProvider: DomainProvider = domainSummary?.provider ?? 'manual';
            const isCloudflareProvider =
              activeProvider === 'cloudflare_tunnel' || activeProvider === 'cloudflare_saas';
            const savedDomain = (savedSnapshot?.customDomain ?? '').trim().toLowerCase();
            const currentDomain = (form.customDomain ?? '').trim().toLowerCase();
            const domainHasUnsavedEdit = currentDomain !== savedDomain;
            const dnsRecordHost = extractDnsRecordHost(currentDomain);
            const fallbackHost =
              activeProvider === 'cloudflare_tunnel'
                ? '<tunnel-id>.cfargotunnel.com'
                : activeProvider === 'cloudflare_saas'
                  ? 'domains.yourdomain.com'
                  : window.location.hostname !== 'localhost' &&
                      window.location.hostname !== '127.0.0.1'
                    ? window.location.hostname
                    : 'your-server-hostname';
            const displayCnameTarget = domainSummary?.cnameTarget || fallbackHost;

            const providerHint = (() => {
              if (activeProvider === 'caddy_auto_tls') {
                return 'Add the CNAME record below — the bundled Caddy Auto-TLS sidecar automatically issues Let’s Encrypt HTTPS on the first visit.';
              }
              if (activeProvider === 'cloudflare_tunnel') {
                return domainSummary?.cloudflareConfigured
                  ? domainSummary.cfAutoDns
                    ? 'Saving automatically syncs the Cloudflare Tunnel ingress rule and creates a proxied CNAME if the zone exists in your Cloudflare account.'
                    : 'Saving automatically adds this domain to your Cloudflare Tunnel ingress. Add the CNAME record below in Cloudflare DNS.'
                  : 'Cloudflare Tunnel mode is selected. Configure your Tunnel credentials in Settings → Domains or add a Public Hostname manually in Cloudflare.';
              }
              if (activeProvider === 'cloudflare_saas') {
                return domainSummary?.cloudflareConfigured
                  ? 'Saving registers this Custom Hostname in Cloudflare for SaaS. Point a single CNAME to your target below — SSL activates automatically.'
                  : 'Cloudflare for SaaS mode is selected. Add your Zone ID and API Token in Settings → Domains to enable auto-provisioning.';
              }
              return 'Add the CNAME record below and route traffic to StatusDeck with the original Host header (Nginx, Traefik, Caddy, or Cloudflare Tunnel).';
            })();

            return (
              <div className="space-y-3.5 rounded-md border border-[#222226] bg-[#09090b] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Label className="text-zinc-200">Domain Hostname</Label>
                    <span className="inline-flex items-center gap-1 rounded-full border border-[#222226] bg-[#111113] px-2 py-0.5 text-[11px] text-zinc-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#05d7a0]" />
                      {PROVIDER_LABELS[activeProvider]}
                    </span>
                  </div>
                  <Link
                    to="/settings/domains"
                    className="text-[11px] text-[#05d7a0] hover:underline"
                  >
                    Configure domain provider →
                  </Link>
                </div>

                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-[220px] flex-1 space-y-1.5">
                    <Input
                      value={form.customDomain ?? ''}
                      onChange={(e) => setForm({ ...form, customDomain: e.target.value })}
                      placeholder="status.example.com"
                      className="font-mono text-xs"
                    />
                  </div>
                  {isCloudflareProvider && domainSummary?.cloudflareConfigured && (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={!savedDomain || domainHasUnsavedEdit || syncingDomain}
                      onClick={() => void handleSyncDomain()}
                      title={
                        domainHasUnsavedEdit
                          ? 'Save changes before syncing with Cloudflare'
                          : 'Sync hostname with Cloudflare'
                      }
                    >
                      {syncingDomain ? <Spinner /> : <Cloud className="h-4 w-4" />}
                      Sync Cloudflare
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!savedDomain || domainHasUnsavedEdit || verifyingDns}
                    onClick={() => void handleVerifyDns()}
                    title={
                      domainHasUnsavedEdit
                        ? 'Save changes before verifying'
                        : 'Verify DNS, HTTPS, and routing'
                    }
                  >
                    {verifyingDns ? <Spinner /> : <Globe className="h-4 w-4" />}
                    Verify Domain
                  </Button>
                </div>

                <p className="text-xs text-zinc-400">
                  {providerHint}
                  {domainHasUnsavedEdit && (
                    <span className="ml-1 text-[#f59e0b]">Save changes before verifying.</span>
                  )}
                </p>

                {/* Copyable DNS CNAME Record Card */}
                {currentDomain && (
                  <div className="overflow-hidden rounded border border-[#222226] bg-[#111113]">
                    <div className="grid grid-cols-[64px_minmax(0,1fr)_minmax(0,1.4fr)] border-b border-[#222226] px-3 py-1.5 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                      <span>Type</span>
                      <span>Name</span>
                      <span>Target</span>
                    </div>
                    <div className="grid grid-cols-[64px_minmax(0,1fr)_minmax(0,1.4fr)] items-center gap-2 px-3 py-2 font-mono text-xs">
                      <span className="text-[#05d7a0]">CNAME</span>
                      <button
                        type="button"
                        onClick={() => copyFeedUrl(dnsRecordHost, 'Record name')}
                        className="flex min-w-0 items-center gap-1.5 text-left text-zinc-200 hover:text-white"
                        title="Click to copy record name"
                      >
                        <span className="truncate">{dnsRecordHost}</span>
                        <Copy className="h-3 w-3 shrink-0 text-zinc-500" />
                      </button>
                      <button
                        type="button"
                        onClick={() => copyFeedUrl(displayCnameTarget, 'CNAME target')}
                        className="flex min-w-0 items-center gap-1.5 text-left text-zinc-200 hover:text-white"
                        title="Click to copy CNAME target"
                      >
                        <span className="truncate">{displayCnameTarget}</span>
                        <Copy className="h-3 w-3 shrink-0 text-zinc-500" />
                      </button>
                    </div>
                  </div>
                )}

                {/* Rich Verification Results */}
                {dnsResult && (
                  <div className="space-y-2 rounded border border-[#222226] bg-[#111113] p-3 text-xs">
                    {/* 1. DNS Check */}
                    <div className="flex items-start gap-2">
                      {dnsResult.resolved && dnsResult.matchesTarget !== false ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#10b981]" />
                      ) : (
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#f59e0b]" />
                      )}
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="font-medium text-zinc-200">
                          DNS:{' '}
                          {dnsResult.resolved
                            ? dnsResult.matchesTarget === true
                              ? 'Resolved & matches target'
                              : dnsResult.matchesTarget === false
                                ? 'Resolved, but does not match expected target'
                                : 'Resolved'
                            : 'No CNAME, A, or AAAA records detected yet'}
                        </div>
                        {dnsResult.resolved && (
                          <div className="truncate font-mono text-[11px] text-zinc-400">
                            CNAME [{dnsResult.cnameRecords.join(', ') || 'none'}] · A [
                            {dnsResult.aRecords.join(', ') || 'none'}]
                            {dnsResult.aaaaRecords.length > 0 &&
                              ` · AAAA [${dnsResult.aaaaRecords.join(', ')}]`}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* 2. Live Routing & HTTPS Check */}
                    <div className="flex items-start gap-2 border-t border-[#222226] pt-2">
                      {dnsResult.reachability.https && dnsResult.reachability.matchedSlug ? (
                        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#10b981]" />
                      ) : (
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#f59e0b]" />
                      )}
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="font-medium text-zinc-200">
                          Live Routing &amp; HTTPS:{' '}
                          {dnsResult.reachability.https && dnsResult.reachability.matchedSlug
                            ? 'HTTPS active & routed to this status page'
                            : dnsResult.reachability.reachable && dnsResult.reachability.matchedSlug
                              ? 'Routed over HTTP (HTTPS certificate pending)'
                              : dnsResult.reachability.reachable
                                ? 'Reachable, but Host header did not match this page'
                                : 'Not reachable yet'}
                        </div>
                        {dnsResult.reachability.error && (
                          <div className="text-[11px] text-zinc-400">
                            {dnsResult.reachability.error}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* 3. Provider Status (Auto-TLS / Cloudflare Tunnel / SaaS) */}
                    {dnsResult.providerStatus && (
                      <div className="space-y-2 border-t border-[#222226] pt-2">
                        <div className="flex items-start gap-2">
                          {dnsResult.providerStatus.synced &&
                          dnsResult.providerStatus.errors.length === 0 ? (
                            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#10b981]" />
                          ) : (
                            <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 text-[#f59e0b]" />
                          )}
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="font-medium text-zinc-200">
                              {PROVIDER_LABELS[dnsResult.providerStatus.provider]}:{' '}
                              <span className="font-mono text-[11px] text-zinc-300">
                                {dnsResult.providerStatus.status || 'unknown'}
                                {dnsResult.providerStatus.sslStatus
                                  ? ` · SSL: ${dnsResult.providerStatus.sslStatus}`
                                  : ''}
                              </span>
                            </div>
                            {dnsResult.providerStatus.errors.map((err, i) => (
                              <div key={i} className="text-[11px] text-[#f59e0b]">
                                {err}
                              </div>
                            ))}
                          </div>
                        </div>

                        {dnsResult.providerStatus.verificationRecords.length > 0 && (
                          <div className="space-y-1.5 rounded border border-[#222226] bg-[#09090b] p-2.5">
                            <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                              Required Provider Verification Records
                            </div>
                            {dnsResult.providerStatus.verificationRecords.map((rec, idx) => (
                              <div
                                key={`${rec.type}-${rec.name}-${idx}`}
                                className="flex flex-wrap items-center justify-between gap-2 rounded bg-[#111113] px-2 py-1.5 font-mono text-[11px]"
                              >
                                <div className="min-w-0 flex-1">
                                  <span className="mr-2 text-[#05d7a0]">{rec.type}</span>
                                  <span className="break-all text-zinc-200">{rec.name}</span>
                                  <div className="mt-0.5 break-all text-zinc-400">{rec.value}</div>
                                </div>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => copyFeedUrl(rec.value, `${rec.type} value`)}
                                >
                                  <Copy className="h-3 w-3" />
                                </Button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}
        </form>
      )}

      {/* 2. DESIGN & TIMELINE TAB */}
      {activeSection === 'design' && (
        <form onSubmit={handleSaveSettings} className="space-y-5">
          {/* Branding */}
          <div className="space-y-4 rounded-lg border border-[#222226] bg-[#111113] p-5">
            <div className="border-b border-[#222226] pb-3">
              <h2 className="text-sm font-semibold text-zinc-100">Branding</h2>
              <p className="mt-0.5 text-xs text-zinc-500">
                Customize brand accent color, logo, favicon, and visitor theme options.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1.5">
                <Label>Brand Color</Label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={form.brandColor}
                    onChange={(e) => setForm({ ...form, brandColor: e.target.value })}
                    className="h-9 w-10 cursor-pointer rounded-md border border-[#222226] bg-[#09090b] p-1"
                  />
                  <Input
                    value={form.brandColor}
                    onChange={(e) => setForm({ ...form, brandColor: e.target.value })}
                    className="font-mono text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>Default Theme</Label>
                <Select
                  value={form.theme}
                  onValueChange={(v) => setForm({ ...form, theme: v as StatusPageTheme })}
                >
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

              <FormToggleField
                label="Allow visitors to switch theme"
                checked={form.allowThemeToggle}
                onCheckedChange={(v) => setForm({ ...form, allowThemeToggle: v })}
                helpText="Display a Sun / Moon toggle on the public status page."
              />
            </div>

            {/* Public Page Layout Style (Free vs Boxed) */}
            <div className="space-y-2">
              <Label>Page Layout Style</Label>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setForm({ ...form, layoutStyle: 'free' })}
                  className={`flex items-start gap-3 rounded-lg border p-3.5 text-left transition-colors ${
                    form.layoutStyle === 'free'
                      ? 'border-[#05d7a0]/60 bg-[#05d7a0]/5'
                      : 'border-[#222226] bg-[#09090b] hover:border-zinc-700'
                  }`}
                >
                  <div className="mt-0.5 flex h-9 w-12 shrink-0 flex-col justify-center gap-1.5 rounded border border-dashed border-[#2e2e36] bg-[#09090b] p-1.5">
                    <div className="h-1.5 w-full rounded-sm bg-[#05d7a0]/60" />
                    <div className="h-1.5 w-full rounded-sm bg-[#05d7a0]/60" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-zinc-100">Free (Borderless)</span>
                      <span className="rounded border border-[#222226] bg-[#111113] px-1.5 py-0.5 text-[10px] text-[#05d7a0]">
                        Default
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                      Clean, open modern layout without outer card boxes across uptime bars, incidents, and detail views.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setForm({ ...form, layoutStyle: 'boxed' })}
                  className={`flex items-start gap-3 rounded-lg border p-3.5 text-left transition-colors ${
                    form.layoutStyle === 'boxed'
                      ? 'border-[#05d7a0]/60 bg-[#05d7a0]/5'
                      : 'border-[#222226] bg-[#09090b] hover:border-zinc-700'
                  }`}
                >
                  <div className="mt-0.5 flex h-9 w-12 shrink-0 flex-col justify-center gap-1 rounded border border-[#2e2e36] bg-[#111113] p-1.5">
                    <div className="h-2 rounded-sm border border-zinc-700 bg-zinc-800/80" />
                    <div className="h-2 rounded-sm border border-zinc-700 bg-zinc-800/80" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-zinc-100">Boxed (Cards)</div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                      Structured card containers for component groups, recent incidents, and incident details.
                    </p>
                  </div>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {/* Logo URL + Upload + Preview */}
              <div className="space-y-1.5">
                <Label>Logo (URL or Upload)</Label>
                <div className="flex items-center gap-2">
                  {form.logoUrl && (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-[#222226] bg-[#09090b] p-1">
                      <img
                        src={form.logoUrl}
                        alt="Logo preview"
                        className="h-full w-full object-contain"
                      />
                    </div>
                  )}
                  <Input
                    value={form.logoUrl ?? ''}
                    onChange={(e) => setForm({ ...form, logoUrl: e.target.value })}
                    placeholder="https://example.com/logo.svg"
                  />
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleUploadBrandAsset(file, 'logoUrl');
                      e.target.value = '';
                    }}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={uploadingLogo}
                    onClick={() => logoInputRef.current?.click()}
                    className="h-9 shrink-0 px-2.5"
                  >
                    {uploadingLogo ? <Spinner /> : <Upload className="h-3.5 w-3.5" />}
                    Upload
                  </Button>
                  {form.logoUrl && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Clear logo"
                      onClick={() => setForm({ ...form, logoUrl: '' })}
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>

              {/* Favicon URL + Upload + Preview */}
              <div className="space-y-1.5">
                <Label>Favicon (URL or Upload)</Label>
                <div className="flex items-center gap-2">
                  {form.faviconUrl && (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-[#222226] bg-[#09090b] p-1">
                      <img
                        src={form.faviconUrl}
                        alt="Favicon preview"
                        className="h-full w-full object-contain"
                      />
                    </div>
                  )}
                  <Input
                    value={form.faviconUrl ?? ''}
                    onChange={(e) => setForm({ ...form, faviconUrl: e.target.value })}
                    placeholder="https://example.com/favicon.ico"
                  />
                  <input
                    ref={faviconInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon,image/vnd.microsoft.icon"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleUploadBrandAsset(file, 'faviconUrl');
                      e.target.value = '';
                    }}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={uploadingFavicon}
                    onClick={() => faviconInputRef.current?.click()}
                    className="h-9 shrink-0 px-2.5"
                  >
                    {uploadingFavicon ? <Spinner /> : <Upload className="h-3.5 w-3.5" />}
                    Upload
                  </Button>
                  {form.faviconUrl && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Clear favicon"
                      onClick={() => setForm({ ...form, faviconUrl: '' })}
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Logo &amp; Title Link URL (optional)</Label>
              <Input
                value={form.logoLinkUrl ?? ''}
                onChange={(e) => setForm({ ...form, logoLinkUrl: e.target.value })}
                placeholder="https://example.com"
                className="font-mono text-xs"
              />
              <p className="text-[11px] text-zinc-500">
                When set, clicking the logo or page title in the top-left of the public status page opens this URL.
              </p>
            </div>
          </div>

          {/* History & Display */}
          <div className="space-y-4 rounded-lg border border-[#222226] bg-[#111113] p-5">
            <div className="border-b border-[#222226] pb-3">
              <h2 className="text-sm font-semibold text-zinc-100">History &amp; Display</h2>
              <p className="mt-0.5 text-xs text-zinc-500">
                Control uptime percentage formatting, uptime bar range, recent notices window, and pre-launch date.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <FormToggleField
                label="Show Uptime %"
                checked={form.showUptimePercentage}
                onCheckedChange={(v) => setForm({ ...form, showUptimePercentage: v })}
                onLabel="Visible"
                offLabel="Hidden"
              />

              <div className="space-y-1.5">
                <Label>Uptime Decimals</Label>
                <Select
                  value={String(form.uptimeDecimals ?? 2)}
                  onValueChange={(v) =>
                    setForm({ ...form, uptimeDecimals: Number(v) as UptimeDecimals })
                  }
                  disabled={!form.showUptimePercentage}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">0 decimals · 100%</SelectItem>
                    <SelectItem value="1">1 decimal · 99.9%</SelectItem>
                    <SelectItem value="2">2 decimals · 99.99%</SelectItem>
                    <SelectItem value="3">3 decimals · 99.999%</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Uptime Bars</Label>
                <Select
                  value={String(form.uptimeDays ?? 90)}
                  onValueChange={(v) =>
                    setForm({ ...form, uptimeDays: Number(v) as 30 | 60 | 90 })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="30">30 days</SelectItem>
                    <SelectItem value="60">60 days</SelectItem>
                    <SelectItem value="90">90 days</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Uptime Data Source</Label>
                <Select
                  value={form.uptimeDataSource ?? 'monitor_checks'}
                  onValueChange={(v) =>
                    setForm({ ...form, uptimeDataSource: v as UptimeDataSource })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {UPTIME_DATA_SOURCE_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[11px] leading-relaxed text-zinc-500">
                  Choose whether public uptime bars and percentages reflect raw monitor checks or only published incidents.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label>Recent Notices</Label>
                <Select
                  value={String(form.recentNoticesDays ?? 7)}
                  onValueChange={(v) =>
                    setForm({ ...form, recentNoticesDays: Number(v) as RecentNoticesDays })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="7">Last 7 days</SelectItem>
                    <SelectItem value="14">Last 14 days</SelectItem>
                    <SelectItem value="30">Last 30 days</SelectItem>
                    <SelectItem value="90">Last 90 days</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>History Page Depth</Label>
                <Select
                  value={form.historyDepth ?? 'all'}
                  onValueChange={(v) => setForm({ ...form, historyDepth: v as HistoryDepth })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Everything</SelectItem>
                    <SelectItem value="90">Last 90 days</SelectItem>
                    <SelectItem value="365">Last 1 year</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Service Started Date (optional)</Label>
                <DateOnlyPicker
                  value={form.serviceStartedDate ?? null}
                  onChange={(next) => setForm({ ...form, serviceStartedDate: next })}
                  placeholder="Not set (YYYY-MM-DD)"
                />
              </div>
            </div>
          </div>

          {/* Dates & Times */}
          <div className="space-y-4 rounded-lg border border-[#222226] bg-[#111113] p-5">
            <div className="border-b border-[#222226] pb-3">
              <h2 className="text-sm font-semibold text-zinc-100">Dates &amp; Times</h2>
              <p className="mt-0.5 text-xs text-zinc-500">
                Customize date/time display formats on the public page and set the timezone for subscriber emails.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Date Format</Label>
                <Select
                  value={form.dateFormat ?? 'MMMM DD, YYYY'}
                  onValueChange={(v) => setForm({ ...form, dateFormat: v as DateFormatOption })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="MMMM DD, YYYY">December 07, 2026 (MMMM DD, YYYY)</SelectItem>
                    <SelectItem value="DD MMMM YYYY">07 December 2026 (DD MMMM YYYY)</SelectItem>
                    <SelectItem value="YYYY-MM-DD">2026-12-07 (YYYY-MM-DD)</SelectItem>
                    <SelectItem value="DD/MM/YYYY">07/12/2026 (DD/MM/YYYY)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Short Date Format</Label>
                <Select
                  value={form.shortDateFormat ?? 'MMM DD, YYYY'}
                  onValueChange={(v) =>
                    setForm({ ...form, shortDateFormat: v as ShortDateFormatOption })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="MMM DD, YYYY">Dec 07, 2026 (MMM DD, YYYY)</SelectItem>
                    <SelectItem value="DD MMM YYYY">07 Dec 2026 (DD MMM YYYY)</SelectItem>
                    <SelectItem value="MMM DD">Dec 07 (MMM DD)</SelectItem>
                    <SelectItem value="DD.MM.YYYY">07.12.2026 (DD.MM.YYYY)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Time Format</Label>
                <Select
                  value={form.timeFormat ?? '12h'}
                  onValueChange={(v) => setForm({ ...form, timeFormat: v as TimeFormatOption })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="12h">12-hour (11:15 PM)</SelectItem>
                    <SelectItem value="24h">24-hour (23:15)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Timezone (Emails)</Label>
                <TimezoneSelect
                  value={form.timezone ?? 'UTC'}
                  onChange={(tz) => setForm({ ...form, timezone: tz })}
                />
                <p className="text-[11px] text-zinc-500">
                  Used in subscriber email notifications. The public web page always uses each visitor&apos;s local browser timezone.
                </p>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* 3. COMPONENTS TAB */}
      {activeSection === 'components' && (
        <div className="space-y-4 rounded-lg border border-[#222226] bg-[#111113] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222226] pb-3">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">Component Groups &amp; Services</h2>
              <p className="text-xs text-zinc-500">
                Drag the 6-dot handle to reorder groups or components. Use Edit to rename or move items.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={openCreateGroup}>
                <FolderPlus className="h-4 w-4" />
                Add Group
              </Button>
              <Button onClick={openCreateComponent}>
                <Plus className="h-4 w-4" />
                Add Component
              </Button>
            </div>
          </div>

          {groups.length === 0 && components.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500">
              No components linked yet. Add a group or component to display 90-day uptime bars on your public page.
            </div>
          ) : (
            <div className="space-y-3">
              {groups.length > 0 && (
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={handleGroupDragEnd}
                >
                  <SortableContext
                    items={groups.map((g) => g.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    <div className="space-y-3">
                      {groups.map((g) => (
                        <SortableGroupCard
                          key={g.id}
                          group={g}
                          components={components.filter((c) => c.groupId === g.id)}
                          monitorNameMap={monitorNameMap}
                          sensors={sensors}
                          onEditGroup={() => openEditGroup(g)}
                          onDeleteGroup={() =>
                            openDeleteConfirm({ kind: 'group', id: g.id, name: g.name })
                          }
                          onEditComponent={openEditComponent}
                          onDeleteComponent={(c) =>
                            openDeleteConfirm({ kind: 'component', id: c.id, name: c.name })
                          }
                          onReorderComponents={(ordered) => void persistComponentOrder(ordered)}
                        />
                      ))}
                    </div>
                  </SortableContext>
                </DndContext>
              )}

              {ungrouped.length > 0 && (
                <div className="overflow-hidden rounded-md border border-[#222226] bg-[#09090b]">
                  <div className="border-b border-[#222226] bg-[#111113] px-3.5 py-2 text-xs font-medium text-zinc-400">
                    Standalone Components
                  </div>
                  <DndContext
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    onDragEnd={handleUngroupedDragEnd}
                  >
                    <SortableContext
                      items={ungrouped.map((c) => c.id)}
                      strategy={verticalListSortingStrategy}
                    >
                      <div className="divide-y divide-[#222226]">
                        {ungrouped.map((c) => (
                          <SortableComponentItem
                            key={c.id}
                            comp={c}
                            monitorName={
                              c.monitorId
                                ? (monitorNameMap.get(c.monitorId) ?? 'Linked')
                                : 'Manual / Unlinked'
                            }
                            onEdit={() => openEditComponent(c)}
                            onDelete={() =>
                              openDeleteConfirm({ kind: 'component', id: c.id, name: c.name })
                            }
                          />
                        ))}
                      </div>
                    </SortableContext>
                  </DndContext>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 4. SUBSCRIPTIONS TAB */}
      {activeSection === 'subscriptions' && (
        <div className="space-y-5">
          <form
            onSubmit={handleSaveSettings}
            className="space-y-4 rounded-lg border border-[#222226] bg-[#111113] p-5"
          >
            <div className="border-b border-[#222226] pb-3">
              <h2 className="text-sm font-semibold text-zinc-100">Get Updates &amp; Subscriptions</h2>
              <p className="mt-0.5 text-xs text-zinc-500">
                Enable or disable the public Get Updates menu and choose which subscription channels and feeds are exposed.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormToggleField
                label="Get Updates Menu"
                checked={form.enableUpdates}
                onCheckedChange={(v) => setForm({ ...form, enableUpdates: v })}
                onLabel="Enabled"
                offLabel="Disabled"
              />
              <div className="space-y-1.5">
                <Label>Allowed Update Channels</Label>
                <MultiSelectDropdown
                  options={UPDATE_CHANNEL_OPTIONS}
                  selected={form.enabledUpdateChannels}
                  onChange={(next) =>
                    setForm({ ...form, enabledUpdateChannels: next as UpdateChannelType[] })
                  }
                  placeholder="Select allowed channels..."
                  searchPlaceholder="Search channels..."
                  disabled={!form.enableUpdates}
                />
              </div>
            </div>
          </form>

          {/* Public Feed & API Endpoint Previews */}
          <div className="space-y-4 rounded-lg border border-[#222226] bg-[#111113] p-5">
            <div className="flex items-center gap-2 border-b border-[#222226] pb-3">
              <Rss className="h-4 w-4 text-[#05d7a0]" />
              <div>
                <h2 className="text-sm font-semibold text-zinc-100">Public Feeds &amp; JSON Endpoints</h2>
                <p className="mt-0.5 text-xs text-zinc-500">
                  Read-only endpoints exposed for RSS readers, monitoring bots, and external integrations.
                </p>
              </div>
            </div>

            <div className="space-y-3">
              {[
                {
                  label: 'RSS / Atom Feed',
                  path: `/s/${form.slug}/rss.xml`,
                  url: rssUrl,
                  active: rssEnabled,
                },
                {
                  label: 'JSON Status API',
                  path: `/s/${form.slug}/status.json`,
                  url: jsonUrl,
                  active: jsonEnabled,
                },
              ].map((feed) => (
                <div
                  key={feed.label}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#222226] bg-[#09090b] px-3.5 py-2.5"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-zinc-200">{feed.label}</span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                          feed.active
                            ? 'border-[#10b981]/30 bg-[#10b981]/10 text-[#10b981]'
                            : 'border-[#222226] bg-[#111113] text-zinc-500'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            feed.active ? 'bg-[#10b981]' : 'bg-zinc-600'
                          }`}
                        />
                        {feed.active ? 'Active' : 'Disabled'}
                      </span>
                    </div>
                    <div className="truncate font-mono text-xs text-zinc-400">{feed.url}</div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => copyFeedUrl(feed.url, feed.label)}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy
                    </Button>
                    {feed.active && (
                      <Button asChild size="sm" variant="ghost">
                        <a href={feed.path} target="_blank" rel="noreferrer">
                          <ExternalLink className="h-3.5 w-3.5" />
                          Open
                        </a>
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 5. BADGES & WIDGET STUDIO TAB */}
      {activeSection === 'badges' && form.slug && (
        <StatusPageBadgesStudio
          pageId={id}
          pageName={form.name}
          slug={form.slug}
          customDomain={form.customDomain}
          mode={badgeMode}
        />
      )}

      {/* Add / Edit Group Dialog */}
      <Dialog open={groupOpen} onOpenChange={setGroupOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingGroup ? 'Edit Component Group' : 'Add Component Group'}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveGroup} className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <DialogBody>
              <div className="space-y-1.5">
                <Label>Group Name</Label>
                <Input
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="Core Services"
                  required
                />
              </div>
              <FormToggleField
                label="Default State"
                checked={groupCollapsed}
                onCheckedChange={setGroupCollapsed}
                onLabel="Collapsed"
                offLabel="Expanded"
              />
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setGroupOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!groupName.trim() || savingGroup}>
                {savingGroup && <Spinner />}
                {editingGroup ? 'Save Group' : 'Create Group'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add / Edit Component Dialog */}
      <Dialog open={compOpen} onOpenChange={setCompOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editingComp ? 'Edit Component' : 'Add Component'}</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={handleSaveComponent}
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <DialogBody>
              <div className="space-y-1.5">
                <Label>Component Name</Label>
                <Input
                  value={compName}
                  onChange={(e) => setCompName(e.target.value)}
                  placeholder="REST API"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label>Link to Monitor</Label>
                <Select
                  value={compMonitorId}
                  onValueChange={(v) => {
                    setCompMonitorId(v);
                    if (!compName && v !== 'none') {
                      const found = monitors.find((m) => m.id === v);
                      if (found) setCompName(found.name);
                    }
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select monitor" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No monitor (manual)</SelectItem>
                    {monitors.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.name} ({m.type.toUpperCase()})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Group (Standalone or any Group)</Label>
                <Select value={compGroupId} onValueChange={setCompGroupId}>
                  <SelectTrigger>
                    <SelectValue placeholder="No group" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Standalone (no group)</SelectItem>
                    {groups.map((g) => (
                      <SelectItem key={g.id} value={g.id}>
                        {g.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Description (optional)</Label>
                <Textarea
                  value={compDesc}
                  onChange={(e) => setCompDesc(e.target.value)}
                  placeholder="Public API gateway"
                />
              </div>
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setCompOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!compName.trim() || savingComp}>
                {savingComp && <Spinner />}
                {editingComp ? 'Save Component' : 'Add Component'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteConfirm)}
        onOpenChange={(o) => {
          if (!o) {
            setDeleteConfirm(null);
            setDeleteAutoIncidents(false);
          }
        }}
        title={`Delete ${deleteConfirm?.kind === 'group' ? 'Group' : 'Component'}`}
        description={`Remove "${deleteConfirm?.name}" from this status page?`}
        confirmLabel="Delete"
        loading={deletingItem}
        onConfirm={handleConfirmDelete}
      >
        {deleteConfirm?.kind === 'component' && (
          <button
            type="button"
            role="checkbox"
            aria-checked={deleteAutoIncidents}
            onClick={() => setDeleteAutoIncidents((v) => !v)}
            className="flex w-full items-start gap-3 rounded-md border border-[#222226] bg-[#09090b] p-3 text-left transition-colors hover:border-zinc-700"
          >
            <span
              className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                deleteAutoIncidents
                  ? 'border-[#05d7a0] bg-[#05d7a0] text-[#09090b]'
                  : 'border-[#33333a] bg-[#111113] text-transparent'
              }`}
            >
              <Check className="h-3 w-3 stroke-[3]" />
            </span>
            <span className="min-w-0 flex-1 space-y-0.5">
              <span className="block text-xs font-medium text-zinc-200">
                Also delete auto-detected incidents linked exclusively to this component
              </span>
              <span className="block text-[11px] leading-relaxed text-zinc-500">
                Manual incidents and incidents affecting multiple components are always preserved.
              </span>
            </span>
          </button>
        )}
      </ConfirmDialog>

      <UnsavedChangesBar
        isDirty={isDirty}
        saving={saving}
        onDiscard={handleDiscardSettings}
        onSave={() => void handleSaveSettings()}
      />
    </div>
  );
}
