import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle,
  Info as PhosphorInfo,
  WarningCircle,
  Wrench as PhosphorWrench,
  XCircle,
} from '@phosphor-icons/react';
import {
  Activity,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  History,
  Moon,
  Sun,
  Wrench,
} from 'lucide-react';
import {
  getPublicDictionary,
  type OverallSystemStatus,
  type PublicComponentGroup,
  type PublicComponentSummary,
  type PublicIncidentSummary,
  type PublicMaintenanceSummary,
  type PublicStatusPageItem,
  type PublicStatusPagePayload,
} from '@statusdeck/shared';
import { ApiError, apiRequest } from '@/lib/api';
import {
  formatCustomDate,
  formatDuration,
  formatPageDateTime,
  formatUptime,
} from '@/lib/format';
import { getStatusStyle } from '@/lib/status-styles';
import { cn } from '@/lib/utils';
import { BrandLogoMark } from '@/components/brand-logo';
import { IncidentTimeline } from '@/components/ui/incident-timeline';
import { Spinner } from '@/components/ui/spinner';
import { CollapsibleComponentGroup } from '@/components/public/CollapsibleComponentGroup';
import { GetUpdatesMenu } from '@/components/public/GetUpdatesMenu';
import {
  DurationIcon,
  IncidentStatusIconBadge,
} from '@/components/public/IncidentVisuals';
import { UptimeBar90d } from '@/components/public/UptimeBar90d';

function resolveDefaultIsLight(theme: 'light' | 'dark' | 'system' | undefined): boolean {
  if (theme === 'dark') return false;
  if (theme === 'system' && typeof window !== 'undefined') {
    return !window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return true;
}

function bannerMeta(status: OverallSystemStatus, brandColor: string, isLight: boolean) {
  const isDefaultBrand = !brandColor || brandColor.toLowerCase() === '#05d7a0';
  switch (status) {
    case 'operational':
      return {
        bg: isLight ? (isDefaultBrand ? '#00a884' : brandColor) : '#00a884',
        text: '#ffffff',
        icon: CheckCircle,
      };
    case 'degraded':
      return { bg: '#f59e0b', text: '#09090b', icon: WarningCircle };
    case 'major_outage':
      return { bg: '#ef4444', text: '#ffffff', icon: XCircle };
    case 'maintenance':
      return { bg: '#38bdf8', text: '#09090b', icon: PhosphorWrench };
    case 'no_data':
    default:
      return { bg: '#52525b', text: '#ffffff', icon: PhosphorInfo };
  }
}

type HistoryEventItem =
  | { kind: 'incident'; sortTs: number; incident: PublicIncidentSummary }
  | { kind: 'maintenance'; sortTs: number; maintenance: PublicMaintenanceSummary };

function toLocalIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatYearMonthSlug(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function buildThreeMonthWindowFromStart(startDate: Date, locale: string) {
  const now = new Date();
  const start = new Date(startDate.getFullYear(), startDate.getMonth(), 1, 0, 0, 0, 0);
  const endMonthFirst = new Date(start.getFullYear(), start.getMonth() + 2, 1, 0, 0, 0, 0);
  const monthEndDate = new Date(start.getFullYear(), start.getMonth() + 3, 0, 23, 59, 59, 999);

  const isCurrentOrFuture = monthEndDate.getTime() >= now.getTime();

  const prevStart = new Date(start.getFullYear(), start.getMonth() - 3, 1);
  const prevEnd = new Date(start.getFullYear(), start.getMonth() - 1, 1);
  const nextStart = new Date(start.getFullYear(), start.getMonth() + 3, 1);
  const nextEnd = new Date(start.getFullYear(), start.getMonth() + 5, 1);

  const fmt = new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-US', {
    month: 'short',
    year: 'numeric',
  });

  return {
    startMs: start.getTime(),
    endMs: monthEndDate.getTime(),
    startIso: toLocalIsoDate(start),
    endIso: toLocalIsoDate(monthEndDate),
    periodSlug: `${formatYearMonthSlug(start)}_${formatYearMonthSlug(endMonthFirst)}`,
    prevPeriodSlug: `${formatYearMonthSlug(prevStart)}_${formatYearMonthSlug(prevEnd)}`,
    nextPeriodSlug: `${formatYearMonthSlug(nextStart)}_${formatYearMonthSlug(nextEnd)}`,
    canGoNext: !isCurrentOrFuture,
    label: `${fmt.format(start)} – ${fmt.format(monthEndDate)}`,
  };
}

function resolveThreeMonthWindow(periodParam: string | undefined, locale: string) {
  const now = new Date();
  const defaultStart = new Date(now.getFullYear(), now.getMonth() - 2, 1);
  if (periodParam) {
    const match = /^(\d{4})-(\d{2})_(\d{4})-(\d{2})$/.exec(periodParam.trim());
    if (match) {
      const y1 = Number(match[1]);
      const m1 = Number(match[2]);
      if (y1 >= 2000 && y1 <= 2100 && m1 >= 1 && m1 <= 12) {
        const candidateStart = new Date(y1, m1 - 1, 1);
        if (candidateStart.getTime() <= now.getTime()) {
          return buildThreeMonthWindowFromStart(candidateStart, locale);
        }
      }
    }
  }
  return buildThreeMonthWindowFromStart(defaultStart, locale);
}

interface PublicHistoryResponse {
  incidents: PublicIncidentSummary[];
  maintenances?: PublicMaintenanceSummary[];
  historyDepth: string;
  uptimeRange?: {
    startDate: string;
    endDate: string;
    overallUptime: number | null;
    groups: PublicComponentGroup[];
    ungroupedComponents: PublicComponentSummary[];
    items?: PublicStatusPageItem[];
  };
}

type RenderSegment =
  | { type: 'group'; group: PublicComponentGroup }
  | { type: 'standalone_run'; components: PublicComponentSummary[] };

function resolveUnifiedPublicItems(
  groups: PublicComponentGroup[],
  ungroupedComponents: PublicComponentSummary[],
  items?: PublicStatusPageItem[],
): PublicStatusPageItem[] {
  if (items && items.length > 0) return items;
  return [
    ...groups.map((group) => ({ type: 'group' as const, sortOrder: group.sortOrder, group })),
    ...ungroupedComponents.map((component) => ({
      type: 'component' as const,
      sortOrder: component.sortOrder,
      component,
    })),
  ];
}

function buildRenderSegments(items: PublicStatusPageItem[]): RenderSegment[] {
  const segments: RenderSegment[] = [];
  for (const item of items) {
    if (item.type === 'group') {
      segments.push({ type: 'group', group: item.group });
    } else {
      const prev = segments[segments.length - 1];
      if (prev && prev.type === 'standalone_run') {
        prev.components.push(item.component);
      } else {
        segments.push({ type: 'standalone_run', components: [item.component] });
      }
    }
  }
  return segments;
}

function fetchPublicHistoryRange(slug: string, startIso: string, endIso: string) {
  return apiRequest<PublicHistoryResponse>(
    `/api/v1/public/${slug}/history?start=${encodeURIComponent(startIso)}&end=${encodeURIComponent(endIso)}`,
  );
}

export function PublicStatusPage({
  forcedSlug,
  historyMode = false,
}: {
  forcedSlug?: string;
  historyMode?: boolean;
}) {
  const params = useParams<{ slug?: string; period?: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const slug = forcedSlug || params.slug || '';
  const showHistory = Boolean(historyMode);
  const [visitorTheme, setVisitorTheme] = useState<'light' | 'dark' | null>(null);
  const [activeStandaloneId, setActiveStandaloneId] = useState<string | null>(null);
  const [historyFilter, setHistoryFilter] = useState<'all' | 'incidents' | 'maintenances'>('all');
  const [pendingNav, setPendingNav] = useState<'prev' | 'next' | 'enter' | null>(null);

  const handleStandaloneActive = useCallback((compId: string, active: boolean) => {
    setActiveStandaloneId((prev) => {
      if (active) return compId;
      return prev === compId ? null : prev;
    });
  }, []);

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['public-status', slug],
    queryFn: () => apiRequest<PublicStatusPagePayload>(`/api/v1/public/${slug}/summary`),
    enabled: Boolean(slug),
    refetchInterval: 30_000,
    retry: (failureCount, err) =>
      !(err instanceof ApiError && (err.status === 401 || err.status === 404)) &&
      failureCount < 2,
  });

  const historyWindow = useMemo(
    () => resolveThreeMonthWindow(params.period, data?.page.language ?? 'en'),
    [params.period, data?.page.language],
  );

  const { data: historyData, isLoading: historyLoading } = useQuery({
    queryKey: ['public-status-history', slug, historyWindow.startIso, historyWindow.endIso],
    queryFn: () => fetchPublicHistoryRange(slug, historyWindow.startIso, historyWindow.endIso),
    enabled: Boolean(slug) && showHistory,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });

  const prefetchHistoryWindow = useCallback(
    (periodSlug: string) => {
      if (!slug) return;
      const win = resolveThreeMonthWindow(periodSlug, data?.page.language ?? 'en');
      void queryClient.prefetchQuery({
        queryKey: ['public-status-history', slug, win.startIso, win.endIso],
        queryFn: () => fetchPublicHistoryRange(slug, win.startIso, win.endIso),
        staleTime: 60_000,
      });
    },
    [slug, data?.page.language, queryClient],
  );

  const navigateToHistoryPeriod = useCallback(
    async (targetPeriodSlug: string, dir: 'prev' | 'next' | 'enter') => {
      if (!slug || pendingNav !== null) return;
      const targetBaseHref = forcedSlug ? '/history' : `/s/${data?.page.slug || slug}/history`;
      const targetWin = resolveThreeMonthWindow(targetPeriodSlug, data?.page.language ?? 'en');
      setPendingNav(dir);
      try {
        await queryClient.ensureQueryData({
          queryKey: ['public-status-history', slug, targetWin.startIso, targetWin.endIso],
          queryFn: () => fetchPublicHistoryRange(slug, targetWin.startIso, targetWin.endIso),
          staleTime: 60_000,
        });
      } catch {
        // Navigate even on error so React Query error handling can proceed
      } finally {
        setPendingNav(null);
        navigate(`${targetBaseHref}/${targetWin.periodSlug}`);
        if (dir === 'enter') {
          window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
        }
      }
    },
    [slug, pendingNav, forcedSlug, data?.page.slug, data?.page.language, queryClient, navigate],
  );

  // Scroll to the top of the Incident History & Uptime view whenever entering history mode
  useEffect(() => {
    if (showHistory) {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }
  }, [showHistory]);

  // Load saved per-page visitor theme preference when toggle is allowed
  useEffect(() => {
    if (!data?.page) return;
    if (!data.page.allowThemeToggle) {
      setVisitorTheme(null);
      return;
    }
    try {
      const saved = window.localStorage.getItem(`statusdeck:theme:${data.page.slug}`);
      if (saved === 'light' || saved === 'dark') {
        setVisitorTheme(saved);
      } else {
        setVisitorTheme(null);
      }
    } catch {
      setVisitorTheme(null);
    }
  }, [data?.page?.slug, data?.page?.allowThemeToggle]);

  const defaultIsLight = resolveDefaultIsLight(data?.page.theme);
  const isLight =
    data?.page.allowThemeToggle && visitorTheme !== null
      ? visitorTheme === 'light'
      : defaultIsLight;

  const toggleVisitorTheme = () => {
    if (!data?.page?.allowThemeToggle) return;
    const next: 'light' | 'dark' = isLight ? 'dark' : 'light';
    document.documentElement.classList.add('no-theme-transition');
    setVisitorTheme(next);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        document.documentElement.classList.remove('no-theme-transition');
      });
    });
    try {
      window.localStorage.setItem(`statusdeck:theme:${data.page.slug}`, next);
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    if (!data?.page) return;
    document.title = `${data.page.name} — Status`;
    if (data.page.faviconUrl) {
      let link = document.querySelector<HTMLLinkElement>("link[rel~='icon']");
      if (!link) {
        link = document.createElement('link');
        link.rel = 'icon';
        document.head.appendChild(link);
      }
      link.href = data.page.faviconUrl;
    }
  }, [data?.page]);

  // Group displayed events (recent incidents OR 3-month incident + maintenance history) by Date Format
  const eventsByDate = useMemo(() => {
    if (!data) return [];
    const entries: HistoryEventItem[] = [];

    if (!showHistory) {
      for (const inc of data.recentIncidents ?? []) {
        entries.push({ kind: 'incident', sortTs: inc.startedAt, incident: inc });
      }
    } else {
      const allIncs = historyData?.incidents ?? data.recentIncidents ?? [];
      const allMaints = historyData?.maintenances ?? [
        ...data.activeMaintenances,
        ...data.upcomingMaintenances,
      ];

      if (historyFilter === 'all' || historyFilter === 'incidents') {
        for (const inc of allIncs) {
          if (inc.startedAt >= historyWindow.startMs && inc.startedAt <= historyWindow.endMs) {
            entries.push({ kind: 'incident', sortTs: inc.startedAt, incident: inc });
          }
        }
      }
      if (historyFilter === 'all' || historyFilter === 'maintenances') {
        for (const m of allMaints) {
          if (
            m.scheduledStart >= historyWindow.startMs &&
            m.scheduledStart <= historyWindow.endMs
          ) {
            entries.push({ kind: 'maintenance', sortTs: m.scheduledStart, maintenance: m });
          }
        }
      }
    }

    entries.sort((a, b) => b.sortTs - a.sortTs);

    const groups = new Map<string, HistoryEventItem[]>();
    for (const item of entries) {
      const dateStr = formatCustomDate(item.sortTs, data.page.dateFormat, data.page.language);
      const arr = groups.get(dateStr) || [];
      arr.push(item);
      groups.set(dateStr, arr);
    }
    return Array.from(groups.entries());
  }, [data, showHistory, historyData, historyFilter, historyWindow]);

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#09090b]">
        <Spinner className="h-6 w-6 text-[#05d7a0]" />
      </div>
    );
  }

  if (isError && error instanceof ApiError && error.status === 401) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }

  if (isError || !data) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#09090b] px-4 text-center text-zinc-200">
        <Activity className="h-8 w-8 text-zinc-500" />
        <h1 className="mt-3 text-lg font-semibold">Status page not found</h1>
        <p className="mt-1 text-sm text-zinc-500">
          This status page does not exist or has been set to private.
        </p>
      </div>
    );
  }

  const { page } = data;
  const dict = getPublicDictionary(page.language);
  const banner = bannerMeta(data.overallStatus, page.brandColor, isLight);
  const BannerIcon = banner.icon;
  const incidentLinkPrefix = forcedSlug ? '/incidents' : `/s/${page.slug}/incidents`;
  const statusHomeHref = forcedSlug ? '/' : `/s/${page.slug}`;
  const historyBaseHref = forcedSlug ? '/history' : `/s/${page.slug}/history`;
  const safeLogoLink =
    page.logoLinkUrl && /^https?:\/\//i.test(page.logoLinkUrl.trim())
      ? page.logoLinkUrl.trim()
      : null;
  const layoutStyle = page.layoutStyle === 'boxed' ? 'boxed' : 'free';
  const isFree = layoutStyle === 'free';
  const timelineSurfaceColor = isFree
    ? isLight
      ? '#fafafa'
      : '#09090b'
    : isLight
      ? '#ffffff'
      : '#111113';

  const brandIdentity = (
    <>
      {page.logoUrl ? (
        <img
          src={page.logoUrl}
          alt={page.name}
          className="h-9 w-9 rounded-lg object-contain"
        />
      ) : (
        <div
          className={cn(
            'flex h-9 w-9 items-center justify-center rounded-lg border',
            isLight
              ? 'border-zinc-200 bg-white'
              : 'border-[#222226] bg-[#111113]',
          )}
        >
          <BrandLogoMark className="h-5 w-5" />
        </div>
      )}
      <div>
        <h1 className="text-lg font-semibold tracking-tight">{page.name}</h1>
        {page.description && (
          <p className="text-xs text-zinc-500">{page.description}</p>
        )}
      </div>
    </>
  );

  return (
    <div
      className={cn(
        'min-h-screen',
        isLight ? 'bg-[#fafafa] text-zinc-900' : 'bg-[#09090b] text-zinc-100',
      )}
    >
      <div className="mx-auto max-w-4xl space-y-8 px-4 py-8 sm:px-6 sm:py-10">
        {/* Top Bar */}
        <header className="flex flex-wrap items-center justify-between gap-4">
          {safeLogoLink ? (
            <a
              href={safeLogoLink}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-3 transition-opacity hover:opacity-85"
            >
              {brandIdentity}
            </a>
          ) : showHistory ? (
            <Link
              to={statusHomeHref}
              className="flex items-center gap-3 transition-opacity hover:opacity-85"
            >
              {brandIdentity}
            </Link>
          ) : (
            <div className="flex items-center gap-3">{brandIdentity}</div>
          )}

          <div className="flex items-center gap-2">
            {page.allowThemeToggle && (
              <button
                type="button"
                onClick={toggleVisitorTheme}
                aria-label={isLight ? 'Light theme — click to switch to dark' : 'Dark theme — click to switch to light'}
                title={isLight ? 'Light theme (switch to dark)' : 'Dark theme (switch to light)'}
                className={cn(
                  'flex h-9 w-9 items-center justify-center rounded-md border',
                  isLight
                    ? 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
                    : 'border-[#222226] bg-[#111113] text-zinc-300 hover:bg-[#18181b]',
                )}
              >
                {isLight ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            )}
            {page.enableUpdates && page.enabledUpdateChannels.length > 0 && (
              <GetUpdatesMenu
                slug={page.slug}
                locale={page.language}
                isLight={isLight}
                brandColor={page.brandColor}
                enabledChannels={page.enabledUpdateChannels}
              />
            )}
          </div>
        </header>

        {/* Main Overview Sections (hidden on dedicated /history page so uptime is never duplicated) */}
        {!showHistory && (
          <>
            {/* High-Contrast Status Banner */}
            <section
              className="flex flex-wrap items-center justify-between gap-4 rounded-xl px-6 py-5"
              style={{ backgroundColor: banner.bg, color: banner.text }}
            >
              <div className="flex items-center gap-3">
                <BannerIcon
                  size={34}
                  weight="fill"
                  aria-hidden="true"
                  className="shrink-0"
                  style={{ color: banner.text }}
                />
                <span className="text-lg font-semibold tracking-tight">
                  {dict.status[data.overallStatus]}
                </span>
              </div>
              {page.showUptimePercentage && data.overallUptime90d !== null && (
                <span className="font-mono text-sm font-semibold opacity-95">
                  {formatUptime(data.overallUptime90d, page.uptimeDecimals, dict.uptime.noData)}{' '}
                  {dict.uptime.uptimeLabel}
                </span>
              )}
            </section>

            {/* Active & Upcoming Maintenance */}
            {(data.activeMaintenances.length > 0 || data.upcomingMaintenances.length > 0) && (
              <section className="space-y-3">
                {[...data.activeMaintenances, ...data.upcomingMaintenances].map((m) => (
                  <div
                    key={m.id}
                    className={cn(
                      'space-y-1.5 rounded-xl border p-4',
                      isLight
                        ? 'border-sky-200 bg-sky-50/70 text-zinc-900'
                        : 'border-[#38bdf8]/30 bg-[#111113] text-zinc-100',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-sm font-semibold">
                        <Wrench className="h-4 w-4 text-[#38bdf8]" />
                        <span>{m.title}</span>
                      </div>
                      <span className="rounded-full bg-[#38bdf8]/15 px-2.5 py-0.5 text-xs font-medium text-[#0284c7] dark:text-[#38bdf8]">
                        {m.status === 'in_progress'
                          ? dict.maintenance.activeTitle
                          : dict.maintenance.upcomingTitle}
                      </span>
                    </div>
                    <p className={cn('text-xs', isLight ? 'text-zinc-700' : 'text-zinc-400')}>
                      {m.description}
                    </p>
                    <div className="text-xs text-zinc-500">
                      {dict.maintenance.window}:{' '}
                      {formatPageDateTime(m.scheduledStart, {
                        dateFormat: page.dateFormat,
                        timeFormat: page.timeFormat,
                        locale: page.language,
                      })}{' '}
                      →{' '}
                      {formatPageDateTime(m.scheduledEnd, {
                        dateFormat: page.dateFormat,
                        timeFormat: page.timeFormat,
                        locale: page.language,
                      })}
                    </div>
                  </div>
                ))}
              </section>
            )}

            {/* Active Incidents Alert Box — uses unified status-styles */}
            {data.activeIncidents.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-500">
                  {dict.incidents.activeTitle}
                </h2>
                {data.activeIncidents.map((inc) => {
                  const st = getStatusStyle(inc.status);
                  return (
                    <Link
                      key={inc.id}
                      to={`${incidentLinkPrefix}/${inc.id}`}
                      className={cn(
                        'block rounded-xl border p-5 transition-colors',
                        isLight
                          ? 'border-zinc-200 bg-white hover:border-zinc-300'
                          : 'border-[#222226] bg-[#111113] hover:border-zinc-700',
                      )}
                      style={{ borderLeftWidth: '3px', borderLeftColor: st.hex }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-base font-semibold">{inc.title}</span>
                        <span
                          className={cn(
                            'rounded-full px-2.5 py-0.5 text-xs font-semibold',
                            st.pillClass,
                          )}
                        >
                          {dict.incidents[inc.status]}
                        </span>
                      </div>
                      {inc.updates[0] && (
                        <p
                          className={cn('mt-2 text-sm', isLight ? 'text-zinc-600' : 'text-zinc-400')}
                        >
                          {inc.updates[0].message}
                        </p>
                      )}
                    </Link>
                  );
                })}
              </section>
            )}

            {/* Collapsible Component Groups + Standalone Components (exact unified top-level order) */}
            <section className={cn('overflow-visible', isFree ? 'space-y-6' : 'space-y-3')}>
              {buildRenderSegments(
                resolveUnifiedPublicItems(data.groups, data.ungroupedComponents, data.items),
              ).map((segment, segIdx) => {
                if (segment.type === 'group') {
                  const group = segment.group;
                  return (
                    <CollapsibleComponentGroup
                      key={group.id}
                      group={group}
                      isLight={isLight}
                      locale={page.language}
                      brandColor={page.brandColor}
                      showUptime={page.showUptimePercentage}
                      uptimeDecimals={page.uptimeDecimals}
                      dateFormat={page.dateFormat}
                      timeFormat={page.timeFormat}
                      serviceStartedDate={page.serviceStartedDate}
                      incidentLinkPrefix={incidentLinkPrefix}
                      layoutStyle={layoutStyle}
                      showAxisLabels={!isFree}
                    />
                  );
                }

                const runHasActive = segment.components.some((c) => c.id === activeStandaloneId);
                return (
                  <div
                    key={`standalone-run-${segment.components[0]?.id ?? segIdx}`}
                    className={cn(
                      'relative overflow-visible',
                      runHasActive ? 'z-40' : 'z-0',
                      isFree
                        ? 'space-y-6'
                        : cn(
                            'divide-y rounded-xl border',
                            isLight
                              ? 'divide-zinc-100 border-zinc-200 bg-white'
                              : 'divide-[#222226] border-[#222226] bg-[#111113]',
                          ),
                    )}
                  >
                    {segment.components.map((comp) => {
                      const st = getStatusStyle(comp.status);
                      const isDefaultBrand =
                        !page.brandColor || page.brandColor.toLowerCase() === '#05d7a0';
                      const statusColor =
                        comp.status === 'up'
                          ? isLight && isDefaultBrand
                            ? '#00a884'
                            : page.brandColor || st.hex
                          : st.hex;
                      const uptimeEmeraldClass = isLight ? 'text-[#00a884]' : 'text-[#05d7a0]';
                      const isRowActive = activeStandaloneId === comp.id;

                      return (
                        <div
                          key={comp.id}
                          className={cn(
                            'relative space-y-2.5 overflow-visible',
                            !isFree && 'px-5 py-4',
                            isRowActive ? 'z-30' : 'z-0',
                          )}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="text-sm font-semibold">{comp.name}</div>
                              {comp.description && (
                                <div className="text-xs text-zinc-500">{comp.description}</div>
                              )}
                            </div>
                            <div className="flex items-center gap-3">
                              {page.showUptimePercentage && (
                                <span
                                  className={cn(
                                    'font-mono text-xs font-medium',
                                    comp.uptime90d !== null ? uptimeEmeraldClass : 'text-zinc-500',
                                  )}
                                >
                                  {comp.uptime90d !== null
                                    ? `${formatUptime(comp.uptime90d, page.uptimeDecimals, dict.uptime.noData)} ${dict.uptime.uptimeLabel}`
                                    : dict.uptime.noData}
                                </span>
                              )}
                              {(!isFree || comp.status !== 'up') && (
                                <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                                  <span
                                    className="h-2 w-2 rounded-full"
                                    style={{ backgroundColor: statusColor }}
                                  />
                                  <span style={{ color: statusColor }}>
                                    {dict.componentStatus[comp.status]}
                                  </span>
                                </span>
                              )}
                            </div>
                          </div>
                          <UptimeBar90d
                            bars={comp.dailyBars}
                            theme={isLight ? 'light' : 'dark'}
                            locale={page.language}
                            accentColor={page.brandColor}
                            showAxisLabels={!isFree}
                            incidentLinkPrefix={incidentLinkPrefix}
                            uptimeDecimals={page.uptimeDecimals}
                            dateFormat={page.dateFormat}
                            timeFormat={page.timeFormat}
                            serviceStartedDate={page.serviceStartedDate}
                            onActiveChange={(active) => handleStandaloneActive(comp.id, active)}
                          />
                        </div>
                      );
                    })}
                  </div>
                );
              })}

              {(data.groups.length > 0 || data.ungroupedComponents.length > 0) && (
                <Link
                  to={`${historyBaseHref}/${historyWindow.periodSlug}`}
                  onMouseEnter={() => prefetchHistoryWindow(historyWindow.periodSlug)}
                  onFocus={() => prefetchHistoryWindow(historyWindow.periodSlug)}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    void navigateToHistoryPeriod(historyWindow.periodSlug, 'enter');
                  }}
                  className={cn(
                    'group flex w-full items-center gap-3 text-[11px] font-medium text-zinc-500 transition-colors',
                    isLight ? 'hover:text-zinc-900' : 'hover:text-zinc-200',
                    isFree ? 'pt-0' : 'px-1 pt-0.5',
                  )}
                >
                  <span className="inline-flex shrink-0 items-center gap-1">
                    <ChevronLeft className="h-3 w-3 transition-transform group-hover:-translate-x-0.5" />
                    {dict.uptime.daysAgoTemplate.replace('{days}', String(page.uptimeDays ?? 90))}
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      'h-px flex-1 transition-colors',
                      isLight
                        ? 'bg-zinc-200 group-hover:bg-zinc-300'
                        : 'bg-[#222226] group-hover:bg-zinc-700',
                    )}
                  />
                  <span className="shrink-0">{dict.uptime.today}</span>
                </Link>
              )}
            </section>
          </>
        )}

        {/* Recent Incidents / Dedicated URL-Driven 3-Month Incident & Maintenance History */}
        <section className="space-y-5">
          {showHistory && (
            <Link
              to={statusHomeHref}
              className={cn(
                'inline-flex items-center gap-1.5 text-sm',
                isLight ? 'text-zinc-500 hover:text-zinc-900' : 'text-zinc-400 hover:text-zinc-100',
              )}
            >
              <ArrowLeft className="h-4 w-4" />
              {dict.incidents.backToStatus}
            </Link>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold tracking-tight">
              {showHistory ? dict.incidents.historyTitle : dict.incidents.recentTitle}
            </h2>

            {showHistory && (
              <div className="flex flex-wrap items-center gap-2">
                <div
                  className={cn(
                    'inline-flex items-center rounded-lg border p-0.5 text-xs',
                    isLight
                      ? 'border-zinc-200 bg-white'
                      : 'border-[#222226] bg-[#111113]',
                  )}
                >
                  {(
                    [
                      { key: 'all', label: dict.incidents.filterAll },
                      { key: 'incidents', label: dict.incidents.filterIncidents },
                      { key: 'maintenances', label: dict.incidents.filterMaintenances },
                    ] as const
                  ).map((opt) => {
                    const active = historyFilter === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setHistoryFilter(opt.key)}
                        className={cn(
                          'rounded-md px-2.5 py-1 text-xs font-medium',
                          active
                            ? isLight
                              ? 'bg-zinc-900 text-white'
                              : 'bg-zinc-100 text-zinc-950'
                            : isLight
                              ? 'text-zinc-600 hover:text-zinc-900'
                              : 'text-zinc-400 hover:text-zinc-100',
                        )}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* 3-Month URL-Synced Range Navigator (shown on /history/:period) */}
          {showHistory && (
            <div
              className={cn(
                'flex flex-wrap items-center justify-between gap-2 text-xs',
                isFree
                  ? cn(
                      'border-y py-2.5',
                      isLight
                        ? 'border-zinc-200 text-zinc-700'
                        : 'border-[#222226] text-zinc-300',
                    )
                  : cn(
                      'rounded-lg border px-3 py-2',
                      isLight
                        ? 'border-zinc-200 bg-white text-zinc-700'
                        : 'border-[#222226] bg-[#111113] text-zinc-300',
                    ),
              )}
            >
              <button
                type="button"
                disabled={pendingNav !== null}
                onMouseEnter={() => prefetchHistoryWindow(historyWindow.prevPeriodSlug)}
                onClick={() => void navigateToHistoryPeriod(historyWindow.prevPeriodSlug, 'prev')}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium disabled:pointer-events-none disabled:opacity-50',
                  isLight ? 'hover:bg-zinc-100 hover:text-zinc-950' : 'hover:bg-[#18181b] hover:text-white',
                )}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                {dict.incidents.previous3Months}
              </button>

              <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold">
                <span>{historyWindow.label}</span>
                {page.showUptimePercentage &&
                  historyData?.uptimeRange &&
                  historyData.uptimeRange.overallUptime !== null && (
                    <span className={isLight ? 'text-[#00a884]' : 'text-[#05d7a0]'}>
                      ·{' '}
                      {formatUptime(
                        historyData.uptimeRange.overallUptime,
                        page.uptimeDecimals,
                        dict.uptime.noData,
                      )}{' '}
                      {dict.uptime.uptimeLabel}
                    </span>
                  )}
              </span>

              <button
                type="button"
                disabled={!historyWindow.canGoNext || pendingNav !== null}
                onMouseEnter={() => {
                  if (historyWindow.canGoNext) prefetchHistoryWindow(historyWindow.nextPeriodSlug);
                }}
                onClick={() => void navigateToHistoryPeriod(historyWindow.nextPeriodSlug, 'next')}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium disabled:pointer-events-none disabled:opacity-40',
                  isLight ? 'hover:bg-zinc-100 hover:text-zinc-950' : 'hover:bg-[#18181b] hover:text-white',
                )}
              >
                {dict.incidents.next3Months}
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* 3-Month Historical Uptime Bars for selected window (exact unified top-level order) */}
          {showHistory &&
            historyData?.uptimeRange &&
            (historyData.uptimeRange.groups.length > 0 ||
              historyData.uptimeRange.ungroupedComponents.length > 0) && (
              <div className={cn('overflow-visible pt-1', isFree ? 'space-y-6' : 'space-y-3')}>
                {buildRenderSegments(
                  resolveUnifiedPublicItems(
                    historyData.uptimeRange.groups,
                    historyData.uptimeRange.ungroupedComponents,
                    historyData.uptimeRange.items,
                  ),
                ).map((segment, segIdx) => {
                  if (segment.type === 'group') {
                    const group = segment.group;
                    return (
                      <CollapsibleComponentGroup
                        key={`hist-group-${group.id}`}
                        group={group}
                        isLight={isLight}
                        locale={page.language}
                        brandColor={page.brandColor}
                        showUptime={page.showUptimePercentage}
                        uptimeDecimals={page.uptimeDecimals}
                        dateFormat={page.dateFormat}
                        timeFormat={page.timeFormat}
                        serviceStartedDate={page.serviceStartedDate}
                        incidentLinkPrefix={incidentLinkPrefix}
                        layoutStyle={layoutStyle}
                        showAxisLabels={false}
                      />
                    );
                  }

                  return (
                    <div
                      key={`hist-standalone-run-${segment.components[0]?.id ?? segIdx}`}
                      className={cn(
                        'relative overflow-visible',
                        isFree
                          ? 'space-y-6'
                          : cn(
                              'divide-y rounded-xl border',
                              isLight
                                ? 'divide-zinc-100 border-zinc-200 bg-white'
                                : 'divide-[#222226] border-[#222226] bg-[#111113]',
                            ),
                      )}
                    >
                      {segment.components.map((comp) => {
                        const st = getStatusStyle(comp.status);
                        const isDefaultBrand =
                          !page.brandColor || page.brandColor.toLowerCase() === '#05d7a0';
                        const statusColor =
                          comp.status === 'up'
                            ? isLight && isDefaultBrand
                              ? '#00a884'
                              : page.brandColor || st.hex
                            : st.hex;
                        const uptimeEmeraldClass = isLight ? 'text-[#00a884]' : 'text-[#05d7a0]';
                        return (
                          <div
                            key={`hist-comp-${comp.id}`}
                            className={cn(
                              'relative space-y-2.5 overflow-visible',
                              !isFree && 'px-5 py-4',
                            )}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="text-sm font-semibold">{comp.name}</div>
                              <div className="flex items-center gap-3">
                                {page.showUptimePercentage && (
                                  <span
                                    className={cn(
                                      'font-mono text-xs font-medium',
                                      comp.uptime90d !== null
                                        ? uptimeEmeraldClass
                                        : 'text-zinc-500',
                                    )}
                                  >
                                    {comp.uptime90d !== null
                                      ? `${formatUptime(comp.uptime90d, page.uptimeDecimals, dict.uptime.noData)} ${dict.uptime.uptimeLabel}`
                                      : dict.uptime.noData}
                                  </span>
                                )}
                                {(!isFree || comp.status !== 'up') && (
                                  <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                                    <span
                                      className="h-2 w-2 rounded-full"
                                      style={{ backgroundColor: statusColor }}
                                    />
                                    <span
                                      style={{
                                        color: comp.status === 'pending' ? '#71717a' : statusColor,
                                      }}
                                    >
                                      {dict.componentStatus[comp.status]}
                                    </span>
                                  </span>
                                )}
                              </div>
                            </div>
                            <UptimeBar90d
                              bars={comp.dailyBars}
                              theme={isLight ? 'light' : 'dark'}
                              locale={page.language}
                              accentColor={page.brandColor}
                              showAxisLabels={false}
                              incidentLinkPrefix={incidentLinkPrefix}
                              uptimeDecimals={page.uptimeDecimals}
                              dateFormat={page.dateFormat}
                              timeFormat={page.timeFormat}
                              serviceStartedDate={page.serviceStartedDate}
                            />
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            )}

          {showHistory && !historyData && historyLoading ? (
            <div className="flex items-center justify-center py-8">
              <Spinner className="h-5 w-5 text-[#05d7a0]" />
            </div>
          ) : eventsByDate.length === 0 ? (
            <div
              className={cn(
                'text-center text-sm text-zinc-500',
                isFree
                  ? 'py-6'
                  : cn(
                      'rounded-xl border px-5 py-8',
                      isLight ? 'border-zinc-200 bg-white' : 'border-[#222226] bg-[#111113]',
                    ),
              )}
            >
              {showHistory
                ? dict.incidents.noEventsInRange
                : dict.incidents.noIncidentsDays.replace('{days}', String(page.recentNoticesDays))}
            </div>
          ) : (
            <div className={isFree ? 'space-y-8' : 'space-y-6'}>
              {eventsByDate.map(([dateLabel, items]) => (
                <div key={dateLabel} className={isFree ? 'space-y-1' : 'space-y-3'}>
                  <div
                    className={cn(
                      'border-b pb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500',
                      isLight ? 'border-zinc-200' : 'border-[#222226]',
                    )}
                  >
                    {dateLabel}
                  </div>

                  <div
                    className={
                      isFree
                        ? cn(
                            'divide-y',
                            isLight ? 'divide-zinc-200/80' : 'divide-[#222226]/80',
                          )
                        : 'space-y-3'
                    }
                  >
                    {items.map((entry) => {
                      if (entry.kind === 'maintenance') {
                        const m = entry.maintenance;
                        const maintBadgeLabel =
                          m.status === 'completed'
                            ? dict.maintenance.completedTitle
                            : m.status === 'in_progress'
                              ? dict.maintenance.activeTitle
                              : dict.maintenance.upcomingTitle;

                        return (
                          <div
                            key={`maint-${m.id}`}
                            className={
                              isFree
                                ? 'py-5 first:pt-4 last:pb-1'
                                : cn(
                                    'rounded-xl border p-5',
                                    isLight
                                      ? 'border-zinc-200 bg-white'
                                      : 'border-[#222226] bg-[#111113]',
                                  )
                            }
                          >
                            <div className="flex items-start gap-3">
                              <IncidentStatusIconBadge
                                status="maintenance"
                                isLight={isLight}
                                size="md"
                                className="mt-0.5"
                              />
                              <div className="min-w-0 flex-1 space-y-1.5">
                                <div className="text-[15px] font-semibold tracking-tight">
                                  {m.title}
                                </div>
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <span className="rounded-full bg-[#38bdf8]/15 px-2 py-0.5 text-[11px] font-medium text-[#0284c7] dark:text-[#38bdf8]">
                                    {maintBadgeLabel}
                                  </span>
                                  <span className="font-mono text-[11px] text-zinc-500">
                                    {formatPageDateTime(m.scheduledStart, {
                                      dateFormat: page.dateFormat,
                                      timeFormat: page.timeFormat,
                                      locale: page.language,
                                    })}{' '}
                                    →{' '}
                                    {formatPageDateTime(m.scheduledEnd, {
                                      dateFormat: page.dateFormat,
                                      timeFormat: page.timeFormat,
                                      locale: page.language,
                                    })}
                                  </span>
                                </div>
                                <p
                                  className={cn(
                                    'text-xs leading-relaxed',
                                    isLight ? 'text-zinc-600' : 'text-zinc-400',
                                  )}
                                >
                                  {m.description}
                                </p>
                              </div>
                            </div>
                          </div>
                        );
                      }

                      const inc = entry.incident;
                      const incStyle = getStatusStyle(inc.status);
                      return (
                        <Link
                          key={inc.id}
                          to={`${incidentLinkPrefix}/${inc.id}`}
                          className={
                            isFree
                              ? 'group block py-5 first:pt-4 last:pb-1'
                              : cn(
                                  'group block rounded-xl border p-5',
                                  isLight
                                    ? 'border-zinc-200 bg-white hover:border-zinc-300'
                                    : 'border-[#222226] bg-[#111113] hover:border-zinc-700',
                                )
                          }
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex min-w-0 items-start gap-3">
                              <IncidentStatusIconBadge
                                status={inc.status}
                                isLight={isLight}
                                size="md"
                                className="mt-0.5"
                              />
                              <div className="min-w-0 space-y-1">
                                <div
                                  className={cn(
                                    'text-[15px] font-semibold tracking-tight',
                                    isLight
                                      ? 'text-zinc-900 group-hover:text-[#00a884]'
                                      : 'text-zinc-100 group-hover:text-[#05d7a0]',
                                  )}
                                >
                                  {inc.title}
                                </div>
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <span
                                    className={cn(
                                      'rounded-full px-2 py-0.5 text-[11px] font-medium',
                                      incStyle.pillClass,
                                    )}
                                  >
                                    {dict.incidents[inc.status]}
                                  </span>
                                  <span
                                    className={cn(
                                      'rounded-full px-2 py-0.5 text-[11px] font-medium',
                                      isLight
                                        ? 'bg-zinc-200/70 text-zinc-600'
                                        : 'bg-[#18181b] text-zinc-400',
                                    )}
                                  >
                                    {dict.incidents.outage}
                                  </span>
                                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-500">
                                    <DurationIcon className="h-3.5 w-3.5" />
                                    {inc.downtimeSeconds !== null
                                      ? formatDuration(inc.downtimeSeconds)
                                      : dict.incidents.ongoing}
                                  </span>
                                </div>
                              </div>
                            </div>

                            <ChevronRight
                              className={cn(
                                'mt-1.5 h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5',
                                isLight
                                  ? 'text-zinc-400 group-hover:text-zinc-700'
                                  : 'text-zinc-600 group-hover:text-zinc-300',
                              )}
                            />
                          </div>

                          {/* Unified Pixel-Centered Vertical Timeline */}
                          <IncidentTimeline
                            items={inc.updates}
                            theme={isLight ? 'light' : 'dark'}
                            surfaceColor={timelineSurfaceColor}
                            locale={page.language}
                            getStatusLabel={(s) =>
                              dict.incidents[s as keyof typeof dict.incidents] ?? s
                            }
                            formatTimestamp={(ts) =>
                              formatPageDateTime(ts, {
                                dateFormat: page.dateFormat,
                                timeFormat: page.timeFormat,
                                locale: page.language,
                              })
                            }
                            className="mt-4 pl-2"
                          />
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Full-width centered bottom "Incident History" button (borderless in Free mode, card in Boxed mode) */}
          {!showHistory && (
            <div className="pt-2">
              <Link
                to={`${historyBaseHref}/${historyWindow.periodSlug}`}
                onMouseEnter={() => prefetchHistoryWindow(historyWindow.periodSlug)}
                onFocus={() => prefetchHistoryWindow(historyWindow.periodSlug)}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  void navigateToHistoryPeriod(historyWindow.periodSlug, 'enter');
                }}
                className={cn(
                  'group flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-medium transition-colors',
                  isFree
                    ? isLight
                      ? 'text-zinc-600 hover:bg-zinc-200/60 hover:text-zinc-950'
                      : 'text-zinc-400 hover:bg-[#18181b] hover:text-white'
                    : cn(
                        'border',
                        isLight
                          ? 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-950'
                          : 'border-[#222226] bg-[#111113] text-zinc-300 hover:border-zinc-700 hover:bg-[#18181b] hover:text-white',
                      ),
                )}
              >
                <History className="h-4 w-4 shrink-0 text-zinc-400 group-hover:text-current" />
                <span>{dict.incidents.historyTitle}</span>
                <ChevronRight
                  className={cn(
                    'h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5',
                    isLight
                      ? 'text-zinc-400 group-hover:text-zinc-700'
                      : 'text-zinc-500 group-hover:text-zinc-200',
                  )}
                />
              </Link>
            </div>
          )}
        </section>

        {/* Footer */}
        <footer
          className={cn(
            'flex flex-wrap items-center justify-between gap-2 border-t pt-6 text-xs text-zinc-500',
            isLight ? 'border-zinc-200' : 'border-[#222226]',
          )}
        >
          <span>
            {page.footerText ? (
              page.footerText
            ) : (
              <>
                {dict.footer.poweredBy.split('StatusDeck')[0]}
                <a
                  href="https://github.com/TheSytx/StatusDeck"
                  target="_blank"
                  rel="noreferrer"
                  className={cn(
                    'font-medium underline-offset-2 hover:underline',
                    isLight ? 'text-zinc-700 hover:text-zinc-950' : 'text-zinc-300 hover:text-white',
                  )}
                >
                  StatusDeck
                </a>
                {dict.footer.poweredBy.split('StatusDeck')[1] ?? ''}
              </>
            )}
          </span>
          <span>
            {dict.footer.lastUpdated}:{' '}
            {formatPageDateTime(data.generatedAt, {
              dateFormat: page.dateFormat,
              timeFormat: page.timeFormat,
              locale: page.language,
            })}
          </span>
        </footer>
      </div>
    </div>
  );
}
