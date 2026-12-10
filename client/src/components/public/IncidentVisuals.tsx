import { useRef, useState } from 'react';
import { CheckCircle, Eye, WarningCircle, Wrench, XCircle } from '@phosphor-icons/react';
import { IconStopwatch } from '@tabler/icons-react';
import type {
  DateFormatOption,
  IncidentStatus,
  PublicIncidentSummary,
  PublicLocale,
  StatusPageLayoutStyle,
  TimeFormatOption,
} from '@statusdeck/shared';
import { getPublicDictionary } from '@statusdeck/shared';
import {
  formatCustomDate,
  formatCustomTime,
  formatDuration,
  formatPageDateTime,
} from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Crisp Tabler stopwatch icon for incident durations.
 */
export function DurationIcon({ className }: { className?: string }) {
  return (
    <IconStopwatch
      size={14}
      stroke={1.75}
      aria-hidden="true"
      className={cn('h-3.5 w-3.5 shrink-0', className)}
    />
  );
}

/**
 * Phosphor duotone status icon badge (CheckCircle, XCircle, WarningCircle, Eye, Wrench).
 */
export function IncidentStatusIconBadge({
  status,
  isLight = true,
  size = 'md',
  className,
}: {
  status: IncidentStatus | 'maintenance' | string;
  isLight?: boolean;
  size?: 'md' | 'lg';
  className?: string;
}) {
  const px = size === 'lg' ? 38 : 30;

  if (status === 'resolved') {
    return (
      <CheckCircle
        size={px}
        weight="fill"
        aria-hidden="true"
        className={cn('shrink-0', isLight ? 'text-[#00a884]' : 'text-[#10b981]', className)}
      />
    );
  }

  if (status === 'maintenance') {
    return (
      <Wrench
        size={px}
        weight="fill"
        aria-hidden="true"
        className={cn('shrink-0 text-[#0ea5e9]', className)}
      />
    );
  }

  if (status === 'monitoring') {
    return (
      <Eye
        size={px}
        weight="fill"
        aria-hidden="true"
        className={cn('shrink-0 text-[#0ea5e9]', className)}
      />
    );
  }

  if (status === 'identified') {
    return (
      <WarningCircle
        size={px}
        weight="fill"
        aria-hidden="true"
        className={cn('shrink-0 text-[#f59e0b]', className)}
      />
    );
  }

  return (
    <XCircle
      size={px}
      weight="fill"
      aria-hidden="true"
      className={cn('shrink-0 text-[#ef4444]', className)}
    />
  );
}

interface IncidentAffectedScrubberProps {
  incident: PublicIncidentSummary;
  pageName: string;
  brandColor: string;
  isLight: boolean;
  layoutStyle: StatusPageLayoutStyle;
  locale: PublicLocale;
  dateFormat?: DateFormatOption;
  timeFormat?: TimeFormatOption;
}

/**
 * Interactive affected-components timeline with synchronized vertical crosshair
 * and live time/status hover readout across all affected rows.
 */
export function IncidentAffectedScrubber({
  incident,
  pageName,
  brandColor,
  isLight,
  layoutStyle,
  locale,
  dateFormat = 'MMMM DD, YYYY',
  timeFormat = '12h',
}: IncidentAffectedScrubberProps) {
  const dict = getPublicDictionary(locale);
  const trackZoneRef = useRef<HTMLDivElement | null>(null);
  const [hoverPct, setHoverPct] = useState<number | null>(null);

  const isResolved = incident.status === 'resolved';
  const isDefaultBrand = !brandColor || brandColor.toLowerCase() === '#05d7a0';
  const okColor = isLight ? (isDefaultBrand ? '#00a884' : brandColor) : brandColor || '#05d7a0';
  const outageColor = '#ef4444';

  const leadPct = 18;
  const outagePct = isResolved ? 64 : 82;
  const tailPct = isResolved ? 18 : 0;

  const incStart = incident.startedAt;
  const incEnd = incident.resolvedAt ?? Date.now();
  const incSpan = Math.max(60_000, incEnd - incStart);
  const preSpan = Math.round(incSpan * (leadPct / outagePct));
  const postSpan = isResolved ? Math.round(incSpan * (tailPct / outagePct)) : 0;
  const windowStart = incStart - preSpan;
  const windowEnd = incEnd + postSpan;

  const defaultRangeLabel = (() => {
    const startDate = formatCustomDate(incStart, dateFormat, locale, true);
    const startTime = formatCustomTime(incStart, timeFormat, locale);
    const endTime = incident.resolvedAt
      ? formatCustomTime(incident.resolvedAt, timeFormat, locale)
      : dict.incidents.ongoing;
    return `${startDate} · ${startTime} → ${endTime}`;
  })();

  const hoverInfo = (() => {
    if (hoverPct === null) return null;
    if (hoverPct < leadPct) {
      const ratio = leadPct > 0 ? hoverPct / leadPct : 0;
      const ts = Math.round(windowStart + ratio * (incStart - windowStart));
      return {
        kind: 'up' as const,
        label: `${formatCustomDate(ts, dateFormat, locale, true)} · ${formatCustomTime(ts, timeFormat, locale)}`,
        statusLabel: dict.componentStatus.up,
      };
    }
    if (hoverPct <= leadPct + outagePct) {
      const ratio = outagePct > 0 ? (hoverPct - leadPct) / outagePct : 0;
      const ts = Math.round(incStart + ratio * (incEnd - incStart));
      const startTime = formatCustomTime(incStart, timeFormat, locale);
      const endTime = incident.resolvedAt
        ? formatCustomTime(incident.resolvedAt, timeFormat, locale)
        : dict.incidents.ongoing;
      return {
        kind: 'down' as const,
        label: `${formatCustomDate(ts, dateFormat, locale, true)} · ${startTime} → ${endTime}`,
        statusLabel: dict.incidents.outage,
      };
    }
    const ratio = tailPct > 0 ? (hoverPct - leadPct - outagePct) / tailPct : 0;
    const ts = Math.round(incEnd + ratio * (windowEnd - incEnd));
    return {
      kind: 'up' as const,
      label: `${formatCustomDate(ts, dateFormat, locale, true)} · ${formatCustomTime(ts, timeFormat, locale)}`,
      statusLabel: dict.componentStatus.up,
    };
  })();

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = trackZoneRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
    setHoverPct(pct);
  };

  const rows =
    incident.affectedComponents.length > 0
      ? incident.affectedComponents
      : [{ id: 'page-fallback', name: pageName, groupName: null }];

  const isFree = layoutStyle === 'free';

  if (isFree) {
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold tracking-wider uppercase">
          <span className="text-zinc-500">{dict.incidents.affectedTitle}</span>
          <span
            className={cn(
              'inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold normal-case tracking-normal',
              isLight ? 'text-zinc-700' : 'text-zinc-200',
            )}
          >
            {hoverInfo && (
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: hoverInfo.kind === 'down' ? outageColor : okColor }}
              />
            )}
            <span>{hoverInfo ? `${hoverInfo.label} · ${hoverInfo.statusLabel}` : defaultRangeLabel}</span>
          </span>
        </div>

        <div
          ref={trackZoneRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverPct(null)}
          className={cn(
            'relative cursor-crosshair divide-y overflow-hidden rounded-lg border',
            isLight
              ? 'divide-zinc-200/80 border-zinc-200/90 bg-white/70'
              : 'divide-[#222226] border-[#222226] bg-[#111113]/50',
          )}
        >
          {/* Synchronized vertical hover hairline across all rows */}
          {hoverPct !== null && (
            <div
              className={cn(
                'pointer-events-none absolute top-0 bottom-0 z-20 w-px',
                isLight ? 'bg-zinc-400/90' : 'bg-zinc-500/90',
              )}
              style={{ left: `${hoverPct}%` }}
            />
          )}

          {rows.map((comp) => (
            <div key={comp.id} className="space-y-2 px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0 truncate">
                  {comp.groupName && (
                    <span className="text-zinc-500">{comp.groupName} / </span>
                  )}
                  <span
                    className={cn(
                      'font-semibold',
                      isLight ? 'text-zinc-800' : 'text-zinc-100',
                    )}
                  >
                    {comp.name}
                  </span>
                </div>
                <span className="shrink-0 font-mono text-[11px] text-zinc-500">
                  {incident.downtimeSeconds !== null
                    ? formatDuration(incident.downtimeSeconds)
                    : dict.incidents.ongoing}
                </span>
              </div>

              <div className="flex h-[6px] w-full items-center gap-[3px]">
                <div
                  className="h-full rounded-full transition-opacity"
                  style={{
                    width: `${leadPct}%`,
                    backgroundColor: okColor,
                    opacity: hoverInfo && hoverInfo.kind === 'down' ? 0.55 : 1,
                  }}
                />
                <div
                  className="h-full rounded-full transition-opacity"
                  style={{
                    width: `${outagePct}%`,
                    backgroundColor: outageColor,
                    opacity: hoverInfo && hoverInfo.kind === 'up' ? 0.55 : 1,
                  }}
                />
                {isResolved && (
                  <div
                    className="h-full rounded-full transition-opacity"
                    style={{
                      width: `${tailPct}%`,
                      backgroundColor: okColor,
                      opacity: hoverInfo && hoverInfo.kind === 'down' ? 0.55 : 1,
                    }}
                  />
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Boxed mode: card container with interactive crosshair scrubber
  return (
    <div
      className={cn(
        'space-y-4 rounded-xl border p-5',
        isLight ? 'border-zinc-200 bg-white' : 'border-[#222226] bg-[#111113]',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{dict.incidents.affectedTitle}</h2>
        <span
          className={cn(
            'inline-flex items-center gap-1.5 font-mono text-xs',
            hoverInfo
              ? isLight
                ? 'font-medium text-zinc-800'
                : 'font-medium text-zinc-200'
              : 'text-zinc-500',
          )}
        >
          {hoverInfo && (
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: hoverInfo.kind === 'down' ? outageColor : okColor }}
            />
          )}
          <span>{hoverInfo ? `${hoverInfo.label} · ${hoverInfo.statusLabel}` : defaultRangeLabel}</span>
        </span>
      </div>

      <div
        ref={trackZoneRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverPct(null)}
        className="relative cursor-crosshair space-y-4"
      >
        {hoverPct !== null && (
          <div
            className={cn(
              'pointer-events-none absolute top-0 bottom-0 z-20 w-px',
              isLight ? 'bg-zinc-400/90' : 'bg-zinc-500/90',
            )}
            style={{ left: `${hoverPct}%` }}
          />
        )}

        {rows.map((comp) => (
          <div key={comp.id} className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <div>
                {comp.groupName && <span className="text-zinc-500">{comp.groupName} / </span>}
                <span className="font-medium">{comp.name}</span>
              </div>
              <span className="font-mono text-xs text-zinc-500">
                {incident.downtimeSeconds !== null
                  ? formatDuration(incident.downtimeSeconds)
                  : dict.incidents.ongoing}
              </span>
            </div>

            <div className="flex h-2.5 w-full items-center gap-[3px]">
              <div
                className="h-full rounded-full transition-opacity"
                style={{
                  width: `${leadPct}%`,
                  backgroundColor: okColor,
                  opacity: hoverInfo && hoverInfo.kind === 'down' ? 0.55 : 1,
                }}
              />
              <div
                className="h-full rounded-full transition-opacity"
                style={{
                  width: `${outagePct}%`,
                  backgroundColor: outageColor,
                  opacity: hoverInfo && hoverInfo.kind === 'up' ? 0.55 : 1,
                }}
              />
              {isResolved && (
                <div
                  className="h-full rounded-full transition-opacity"
                  style={{
                    width: `${tailPct}%`,
                    backgroundColor: okColor,
                    opacity: hoverInfo && hoverInfo.kind === 'down' ? 0.55 : 1,
                  }}
                />
              )}
            </div>

            <div className="flex items-center justify-between text-[11px] text-zinc-500">
              <span>
                {formatPageDateTime(incident.startedAt, {
                  dateFormat,
                  timeFormat,
                  locale,
                })}
              </span>
              <span>
                {incident.resolvedAt
                  ? formatPageDateTime(incident.resolvedAt, {
                      dateFormat,
                      timeFormat,
                      locale,
                    })
                  : dict.incidents.ongoing}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
