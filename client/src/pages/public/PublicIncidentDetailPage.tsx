import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Moon, Sun } from 'lucide-react';
import {
  getPublicDictionary,
  type DateFormatOption,
  type PublicIncidentSummary,
  type PublicLocale,
  type ShortDateFormatOption,
  type StatusPageLayoutStyle,
  type StatusPageTheme,
  type TimeFormatOption,
} from '@statusdeck/shared';
import { ApiError, apiRequest } from '@/lib/api';
import { formatDuration, formatPageDateTime } from '@/lib/format';
import { getStatusStyle } from '@/lib/status-styles';
import { cn } from '@/lib/utils';
import { IncidentTimeline } from '@/components/ui/incident-timeline';
import { Spinner } from '@/components/ui/spinner';
import {
  DurationIcon,
  IncidentAffectedScrubber,
  IncidentStatusIconBadge,
} from '@/components/public/IncidentVisuals';

interface IncidentDetailResponse {
  page: {
    id: string;
    name: string;
    slug: string;
    logoUrl: string | null;
    faviconUrl: string | null;
    brandColor: string;
    theme: StatusPageTheme;
    layoutStyle?: StatusPageLayoutStyle;
    allowThemeToggle: boolean;
    dateFormat?: DateFormatOption;
    shortDateFormat?: ShortDateFormatOption;
    timeFormat?: TimeFormatOption;
    language: PublicLocale;
    footerText: string | null;
  };
  incident: PublicIncidentSummary;
}

export function PublicIncidentDetailPage({ forcedSlug }: { forcedSlug?: string }) {
  const params = useParams<{ slug?: string; incidentId: string }>();
  const location = useLocation();
  const slug = forcedSlug || params.slug || '';
  const incidentId = params.incidentId || '';
  const [visitorTheme, setVisitorTheme] = useState<'light' | 'dark' | null>(null);

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['public-incident', slug, incidentId],
    queryFn: () =>
      apiRequest<IncidentDetailResponse>(`/api/v1/public/${slug}/incidents/${incidentId}`),
    enabled: Boolean(slug && incidentId),
    retry: (failureCount, err) =>
      !(err instanceof ApiError && (err.status === 401 || err.status === 404)) &&
      failureCount < 2,
  });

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
      <div className="flex min-h-screen items-center justify-center bg-[#09090b] text-sm text-zinc-400">
        Incident not found.
      </div>
    );
  }

  const { page, incident } = data;
  const dict = getPublicDictionary(page.language);
  const defaultIsLight =
    page.theme === 'light' ||
    (page.theme === 'system' &&
      typeof window !== 'undefined' &&
      !window.matchMedia('(prefers-color-scheme: dark)').matches);
  const isLight =
    page.allowThemeToggle && visitorTheme !== null ? visitorTheme === 'light' : defaultIsLight;

  const toggleVisitorTheme = () => {
    if (!page.allowThemeToggle) return;
    const next: 'light' | 'dark' = isLight ? 'dark' : 'light';
    document.documentElement.classList.add('no-theme-transition');
    setVisitorTheme(next);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        document.documentElement.classList.remove('no-theme-transition');
      });
    });
    try {
      window.localStorage.setItem(`statusdeck:theme:${page.slug}`, next);
    } catch {
      // ignore
    }
  };

  const backHref = forcedSlug ? '/' : `/s/${page.slug}`;
  const incStyle = getStatusStyle(incident.status);
  const layoutStyle: StatusPageLayoutStyle = page.layoutStyle === 'boxed' ? 'boxed' : 'free';
  const isFree = layoutStyle === 'free';
  const timelineSurfaceColor = isFree
    ? isLight
      ? '#fafafa'
      : '#09090b'
    : isLight
      ? '#ffffff'
      : '#111113';

  return (
    <div
      className={cn(
        'min-h-screen',
        isLight ? 'bg-[#fafafa] text-zinc-900' : 'bg-[#09090b] text-zinc-100',
      )}
    >
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-8 sm:px-6 sm:py-10">
        <div className="flex items-center justify-between">
          <Link
            to={backHref}
            className={cn(
              'inline-flex items-center gap-1.5 text-sm transition-colors',
              isLight
                ? 'text-zinc-500 hover:text-zinc-900'
                : 'text-zinc-400 hover:text-zinc-100',
            )}
          >
            <ArrowLeft className="h-4 w-4" />
            {dict.incidents.backToStatus}
          </Link>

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
        </div>

        {/* Incident Header with Status Emblem + Left Meta & Stopwatch Duration */}
        <div className="flex items-start gap-3.5">
          <IncidentStatusIconBadge
            status={incident.status}
            isLight={isLight}
            size="lg"
            className="mt-0.5"
          />

          <div className="min-w-0 flex-1 space-y-1.5">
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{incident.title}</h1>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className={cn('rounded-full px-2.5 py-0.5 text-[11px] font-semibold', incStyle.pillClass)}>
                {dict.incidents[incident.status]}
              </span>
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-[11px] font-medium',
                  isLight ? 'bg-zinc-200/80 text-zinc-700' : 'bg-[#18181b] text-zinc-400',
                )}
              >
                {dict.incidents.outage}
              </span>
              {incident.isAuto && (
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[11px]',
                    isLight ? 'bg-zinc-200/80 text-zinc-700' : 'bg-[#18181b] text-zinc-400',
                  )}
                >
                  {dict.incidents.autoDetected}
                </span>
              )}
              <span className="inline-flex items-center gap-1 font-mono text-xs text-zinc-500">
                <DurationIcon className="h-3.5 w-3.5" />
                {incident.downtimeSeconds !== null
                  ? formatDuration(incident.downtimeSeconds)
                  : dict.incidents.ongoing}
              </span>
              <span className="text-zinc-400">·</span>
              <span className="text-zinc-500">
                {formatPageDateTime(incident.startedAt, {
                  dateFormat: page.dateFormat,
                  timeFormat: page.timeFormat,
                  locale: page.language,
                })}
              </span>
            </div>
          </div>
        </div>

        {/* Interactive Affected Components Timeline with Synchronized Hover Crosshair */}
        <IncidentAffectedScrubber
          incident={incident}
          pageName={page.name}
          brandColor={page.brandColor}
          isLight={isLight}
          layoutStyle={layoutStyle}
          locale={page.language}
          dateFormat={page.dateFormat}
          timeFormat={page.timeFormat}
        />

        {/* Full Updates Timeline — Boxed Card or Free Borderless */}
        {isFree ? (
          <div className="space-y-3 pt-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
              {dict.incidents.updatesTitle}
            </h2>
            <IncidentTimeline
              items={incident.updates}
              theme={isLight ? 'light' : 'dark'}
              surfaceColor={timelineSurfaceColor}
              locale={page.language}
              getStatusLabel={(s) => dict.incidents[s as keyof typeof dict.incidents] ?? s}
              formatTimestamp={(ts) =>
                formatPageDateTime(ts, {
                  dateFormat: page.dateFormat,
                  timeFormat: page.timeFormat,
                  locale: page.language,
                })
              }
            />
          </div>
        ) : (
          <div
            className={cn(
              'space-y-4 rounded-xl border p-5',
              isLight ? 'border-zinc-200 bg-white' : 'border-[#222226] bg-[#111113]',
            )}
          >
            <h2 className="text-sm font-semibold">{dict.incidents.updatesTitle}</h2>

            <IncidentTimeline
              items={incident.updates}
              theme={isLight ? 'light' : 'dark'}
              surfaceColor={timelineSurfaceColor}
              locale={page.language}
              getStatusLabel={(s) => dict.incidents[s as keyof typeof dict.incidents] ?? s}
              formatTimestamp={(ts) =>
                formatPageDateTime(ts, {
                  dateFormat: page.dateFormat,
                  timeFormat: page.timeFormat,
                  locale: page.language,
                })
              }
            />
          </div>
        )}
      </div>
    </div>
  );
}
