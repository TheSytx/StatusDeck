import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle, Info, WarningCircle, XCircle } from '@phosphor-icons/react';
import { ChevronRight } from 'lucide-react';
import type {
  DailyIncidentEntry,
  DailyStatBar,
  DateFormatOption,
  PublicLocale,
  TimeFormatOption,
  UptimeDecimals,
} from '@statusdeck/shared';
import { getPublicDictionary } from '@statusdeck/shared';
import {
  formatCustomDate,
  formatCustomTime,
  formatDuration,
  formatUptime,
} from '@/lib/format';
import { cn } from '@/lib/utils';

interface UptimeBar90dProps {
  bars: DailyStatBar[];
  theme?: 'dark' | 'light';
  locale?: PublicLocale;
  accentColor?: string;
  showAxisLabels?: boolean;
  incidentLinkPrefix?: string;
  isGroup?: boolean;
  uptimeDecimals?: UptimeDecimals;
  dateFormat?: DateFormatOption;
  timeFormat?: TimeFormatOption;
  serviceStartedDate?: string | null;
  onActiveChange?: (isActive: boolean) => void;
}

interface DaySegment {
  id: string;
  visualStartPct: number;
  visualWidthPct: number;
  startMs: number;
  endMs: number;
  kind: 'up' | 'degraded' | 'down' | 'nodata' | 'future';
  incidentIds: string[];
  componentNames: string[];
}

function formatPanelHeadingDate(
  isoDate: string,
  locale: PublicLocale,
  dateFormat: DateFormatOption,
): string {
  const formatted = formatCustomDate(isoDate, dateFormat, locale, true);
  return formatted.toLocaleUpperCase(locale === 'tr' ? 'tr-TR' : 'en-US');
}

function formatLocalizedDuration(seconds: number | null | undefined, locale: PublicLocale): string {
  if (!seconds || seconds <= 0) return locale === 'tr' ? '1 dakikadan az' : '< 1m';
  if (locale !== 'tr') {
    return formatDuration(seconds);
  }
  if (seconds < 60) return `${seconds} saniye`;
  const totalMinutes = Math.floor(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours === 0) return `${mins} dakika`;
  if (mins === 0) return `${hours} saat`;
  return `${hours} saat ${mins} dakika`;
}

function normalizeVisualSegments(raw: Array<Omit<DaySegment, 'visualStartPct'>>): DaySegment[] {
  const total = raw.reduce((acc, s) => acc + s.visualWidthPct, 0);
  if (total <= 0) return [];
  let cursor = 0;
  return raw.map((seg) => {
    const scaledWidth = (seg.visualWidthPct / total) * 100;
    const item: DaySegment = {
      ...seg,
      visualStartPct: cursor,
      visualWidthPct: scaledWidth,
    };
    cursor += scaledWidth;
    return item;
  });
}

function getLocalTodayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function isAssumedOperationalDay(
  bar: DailyStatBar,
  serviceStartedDate: string | null | undefined,
  todayIso: string,
): boolean {
  return Boolean(
    serviceStartedDate &&
      bar.date >= serviceStartedDate &&
      bar.date <= todayIso &&
      bar.totalChecks === 0 &&
      (bar.incidents?.length ?? 0) === 0,
  );
}

function buildDayTimelineSegments(
  bar: DailyStatBar,
  serviceStartedDate: string | null | undefined,
  todayIso: string,
): DaySegment[] {
  const [yy, mm, dd] = bar.date.split('-').map(Number);
  const dayStartMs = new Date(yy, (mm || 1) - 1, dd || 1, 0, 0, 0, 0).getTime();
  const dayEndMs = new Date(yy, (mm || 1) - 1, (dd || 1) + 1, 0, 0, 0, 0).getTime();
  const dayDurationMs = Math.max(1, dayEndMs - dayStartMs);
  const now = Date.now();

  // Future day (entirely after today)
  if (bar.date > todayIso || now <= dayStartMs) {
    return [
      {
        id: 'future-all',
        visualStartPct: 0,
        visualWidthPct: 100,
        startMs: dayStartMs,
        endMs: dayEndMs,
        kind: 'future',
        incidentIds: [],
        componentNames: [],
      },
    ];
  }

  const isToday = bar.date === todayIso && now > dayStartMs && now < dayEndMs;
  const effectiveEndMs = isToday ? now : dayEndMs;
  const futurePart: Omit<DaySegment, 'visualStartPct'> | null =
    isToday && dayEndMs - effectiveEndMs > 30_000
      ? {
          id: 'future-tail',
          visualWidthPct: ((dayEndMs - effectiveEndMs) / dayDurationMs) * 100,
          startMs: effectiveEndMs,
          endMs: dayEndMs,
          kind: 'future',
          incidentIds: [],
          componentNames: [],
        }
      : null;

  if (bar.totalChecks === 0 && (bar.incidents?.length ?? 0) === 0) {
    const assumedUp = isAssumedOperationalDay(bar, serviceStartedDate, todayIso);
    const parts: Array<Omit<DaySegment, 'visualStartPct'>> = [
      {
        id: assumedUp ? 'up-assumed-0' : 'nodata-0',
        visualWidthPct: ((effectiveEndMs - dayStartMs) / dayDurationMs) * 100,
        startMs: dayStartMs,
        endMs: effectiveEndMs,
        kind: assumedUp ? 'up' : 'nodata',
        incidentIds: [],
        componentNames: [],
      },
    ];
    if (futurePart) parts.push(futurePart);
    return normalizeVisualSegments(parts);
  }

  const incidents: DailyIncidentEntry[] = bar.incidents ?? [];

  interface OutageWindow {
    start: number;
    end: number;
    kind: 'down' | 'degraded';
    incidentIds: string[];
    componentNames: string[];
  }

  const downWindows: OutageWindow[] = [];
  const degradedWindows: OutageWindow[] = [];
  for (const inc of incidents) {
    const start = Math.max(dayStartMs, inc.startedAt);
    const rawEnd = inc.resolvedAt ?? effectiveEndMs;
    const end = Math.min(effectiveEndMs, Math.max(rawEnd, start + 60_000));
    if (start <= effectiveEndMs && end > dayStartMs) {
      const kind: 'down' | 'degraded' = inc.impact === 'minor' ? 'degraded' : 'down';
      const entry: OutageWindow = {
        start,
        end,
        kind,
        incidentIds: [inc.id],
        componentNames: [...(inc.componentNames ?? [])],
      };
      if (kind === 'down') downWindows.push(entry);
      else degradedWindows.push(entry);
    }
  }

  const mergeSameKind = (list: OutageWindow[]): OutageWindow[] => {
    if (list.length <= 1) return list.map((w) => ({ ...w }));
    const sorted = [...list].sort((a, b) => a.start - b.start);
    const out: OutageWindow[] = [{ ...sorted[0] }];
    for (let i = 1; i < sorted.length; i++) {
      const prev = out[out.length - 1];
      const curr = sorted[i];
      if (curr.start <= prev.end + 180_000) {
        prev.end = Math.max(prev.end, curr.end);
        prev.incidentIds = Array.from(new Set([...prev.incidentIds, ...curr.incidentIds]));
        prev.componentNames = Array.from(new Set([...prev.componentNames, ...curr.componentNames]));
      } else {
        out.push({ ...curr });
      }
    }
    return out;
  };

  const mergedDown = mergeSameKind(downWindows);
  const mergedDegradedRaw = mergeSameKind(degradedWindows);

  // Subtract outage windows from degraded windows so outage takes precedence on overlap
  const clippedDegraded: OutageWindow[] = [];
  for (const deg of mergedDegradedRaw) {
    let pieces: OutageWindow[] = [deg];
    for (const d of mergedDown) {
      const next: OutageWindow[] = [];
      for (const p of pieces) {
        if (d.end <= p.start || d.start >= p.end) {
          next.push(p);
        } else {
          if (d.start > p.start) next.push({ ...p, end: d.start });
          if (d.end < p.end) next.push({ ...p, start: d.end });
        }
      }
      pieces = next;
      if (pieces.length === 0) break;
    }
    clippedDegraded.push(...pieces);
  }

  const merged = [...mergedDown, ...clippedDegraded].sort((a, b) => a.start - b.start);

  if (merged.length === 0 && (bar.downtimeSeconds > 0 || bar.failedChecks > 0)) {
    const elapsedMs = Math.max(1, effectiveEndMs - dayStartMs);
    const ratio =
      bar.failedChecks >= bar.totalChecks && bar.successfulChecks === 0
        ? 1
        : bar.downtimeSeconds > 0
          ? Math.min(1, Math.max(0.04, (bar.downtimeSeconds * 1000) / elapsedMs))
          : Math.min(1, Math.max(0.04, bar.failedChecks / Math.max(1, bar.totalChecks)));
    const downMs = Math.round(ratio * elapsedMs);
    const splitMs = effectiveEndMs - downMs;
    const parts: Array<Omit<DaySegment, 'visualStartPct'>> = [];
    if (splitMs > dayStartMs) {
      parts.push({
        id: 'up-0',
        visualWidthPct: ((splitMs - dayStartMs) / dayDurationMs) * 100,
        startMs: dayStartMs,
        endMs: splitMs,
        kind: 'up',
        incidentIds: [],
        componentNames: [],
      });
    }
    parts.push({
      id: 'down-fallback',
      visualWidthPct: Math.max(2, (downMs / dayDurationMs) * 100),
      startMs: splitMs,
      endMs: effectiveEndMs,
      kind: 'down',
      incidentIds: [],
      componentNames: [],
    });
    if (futurePart) parts.push(futurePart);
    return normalizeVisualSegments(parts);
  }

  if (merged.length === 0 && bar.degradedChecks > 0) {
    const elapsedMs = Math.max(1, effectiveEndMs - dayStartMs);
    const ratio =
      bar.degradedChecks >= bar.totalChecks && bar.successfulChecks === 0
        ? 1
        : Math.min(1, Math.max(0.04, bar.degradedChecks / Math.max(1, bar.totalChecks)));
    const degMs = Math.round(ratio * elapsedMs);
    const splitMs = effectiveEndMs - degMs;
    const parts: Array<Omit<DaySegment, 'visualStartPct'>> = [];
    if (splitMs > dayStartMs) {
      parts.push({
        id: 'up-0',
        visualWidthPct: ((splitMs - dayStartMs) / dayDurationMs) * 100,
        startMs: dayStartMs,
        endMs: splitMs,
        kind: 'up',
        incidentIds: [],
        componentNames: [],
      });
    }
    parts.push({
      id: 'degraded-fallback',
      visualWidthPct: Math.max(2, (degMs / dayDurationMs) * 100),
      startMs: splitMs,
      endMs: effectiveEndMs,
      kind: 'degraded',
      incidentIds: [],
      componentNames: [],
    });
    if (futurePart) parts.push(futurePart);
    return normalizeVisualSegments(parts);
  }

  if (merged.length === 0) {
    const parts: Array<Omit<DaySegment, 'visualStartPct'>> = [
      {
        id: 'up-all',
        visualWidthPct: ((effectiveEndMs - dayStartMs) / dayDurationMs) * 100,
        startMs: dayStartMs,
        endMs: effectiveEndMs,
        kind: 'up',
        incidentIds: [],
        componentNames: [],
      },
    ];
    if (futurePart) parts.push(futurePart);
    return normalizeVisualSegments(parts);
  }

  const parts: Array<Omit<DaySegment, 'visualStartPct'>> = [];
  let cursor = dayStartMs;
  let seq = 0;

  for (const w of merged) {
    if (w.start > cursor) {
      parts.push({
        id: `up-${seq++}`,
        visualWidthPct: ((w.start - cursor) / dayDurationMs) * 100,
        startMs: cursor,
        endMs: w.start,
        kind: 'up',
        incidentIds: [],
        componentNames: [],
      });
    }
    const rawWidthPct = ((w.end - w.start) / dayDurationMs) * 100;
    parts.push({
      id: `${w.kind}-${seq++}`,
      visualWidthPct: Math.max(2, rawWidthPct),
      startMs: w.start,
      endMs: w.end,
      kind: w.kind,
      incidentIds: w.incidentIds,
      componentNames: w.componentNames,
    });
    cursor = w.end;
  }

  if (cursor < effectiveEndMs) {
    parts.push({
      id: `up-${seq++}`,
      visualWidthPct: ((effectiveEndMs - cursor) / dayDurationMs) * 100,
      startMs: cursor,
      endMs: effectiveEndMs,
      kind: 'up',
      incidentIds: [],
      componentNames: [],
    });
  }

  if (futurePart) parts.push(futurePart);
  return normalizeVisualSegments(parts);
}

export function UptimeBar90d({
  bars,
  theme = 'dark',
  locale = 'en',
  accentColor,
  incidentLinkPrefix,
  isGroup = false,
  uptimeDecimals = 2,
  dateFormat = 'MMMM DD, YYYY',
  timeFormat = '12h',
  serviceStartedDate = null,
  onActiveChange,
}: UptimeBar90dProps) {
  const rawClipId = useId();
  const clipIdPrefix = rawClipId.replace(/[^a-zA-Z0-9_-]/g, '');
  const barContainerRef = useRef<HTMLDivElement | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(800);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [stripHoverPct, setStripHoverPct] = useState<number | null>(null);
  const [hoveredSegId, setHoveredSegId] = useState<string | null>(null);
  const [hoveredIncidentId, setHoveredIncidentId] = useState<string | null>(null);

  const cancelScheduledClose = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = () => {
    cancelScheduledClose();
    closeTimerRef.current = window.setTimeout(() => {
      setActiveIdx(null);
      setStripHoverPct(null);
      setHoveredSegId(null);
      setHoveredIncidentId(null);
      closeTimerRef.current = null;
    }, 120);
  };

  useEffect(() => {
    onActiveChange?.(activeIdx !== null);
  }, [activeIdx, onActiveChange]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const el = barContainerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setContainerWidth(w);
    };

    updateWidth();
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry && entry.contentRect.width > 0) {
        setContainerWidth(entry.contentRect.width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const dict = getPublicDictionary(locale);
  const isLight = theme === 'light';

  const isDefaultBrand = !accentColor || accentColor.toLowerCase() === '#05d7a0';
  const okColor = isLight ? (isDefaultBrand ? '#00a884' : accentColor) : accentColor || '#05d7a0';
  const noDataColor = isLight ? '#e4e4e7' : '#27272a';
  const degradedColor = '#f59e0b';
  const outageColor = '#ef4444';

  // 1:1 CSS pixel geometry for the SVG bars (zero horizontal distortion)
  // Any 3-month window (89–92 days) or 90-day view stays in dense 90d geometry.
  const count = Math.max(1, bars.length);
  const is90Mode = count >= 75;
  const is60Mode = !is90Mode && count >= 45;
  const slotWidth = containerWidth / count;
  const gap = is90Mode
    ? 1.5
    : is60Mode
      ? Math.max(3, Math.round(slotWidth * 0.30))
      : Math.max(5, Math.round(slotWidth * 0.46));
  const barRx = is90Mode ? 0 : is60Mode ? 2 : 3;
  const barWidth = Math.max(1, (containerWidth - gap * (count - 1)) / count);

  const todayIso = getLocalTodayIso();
  const activeBar = activeIdx !== null ? bars[activeIdx] : null;
  const activeBarAssumedUp = activeBar
    ? isAssumedOperationalDay(activeBar, serviceStartedDate, todayIso)
    : false;
  const daySegments = useMemo(
    () => (activeBar ? buildDayTimelineSegments(activeBar, serviceStartedDate, todayIso) : []),
    [activeBar, serviceStartedDate, todayIso],
  );

  // Exact segment hit detection: prefers direct hovered segment, falls back to normalized visual range
  const hoveredStripSegment = useMemo(() => {
    if (hoveredSegId) {
      const byId = daySegments.find((s) => s.id === hoveredSegId);
      if (byId) return byId;
    }
    if (stripHoverPct === null || daySegments.length === 0) return null;
    const found = daySegments.find(
      (s) =>
        stripHoverPct >= s.visualStartPct &&
        stripHoverPct <= s.visualStartPct + s.visualWidthPct,
    );
    return found ?? daySegments[daySegments.length - 1];
  }, [hoveredSegId, stripHoverPct, daySegments]);

  const listLinkedSegment = useMemo(() => {
    if (!hoveredIncidentId) return null;
    return daySegments.find((s) => s.incidentIds.includes(hoveredIncidentId)) ?? null;
  }, [hoveredIncidentId, daySegments]);

  const activeSegment = hoveredStripSegment ?? listLinkedSegment;
  const indicatorPct =
    stripHoverPct !== null
      ? stripHoverPct
      : listLinkedSegment
        ? listLinkedSegment.visualStartPct + listLinkedSegment.visualWidthPct / 2
        : null;

  const highlightedIncidentIds = useMemo(() => {
    if (hoveredIncidentId) return new Set([hoveredIncidentId]);
    if (
      hoveredStripSegment &&
      (hoveredStripSegment.kind === 'down' || hoveredStripSegment.kind === 'degraded')
    ) {
      return new Set(hoveredStripSegment.incidentIds);
    }
    return null;
  }, [hoveredIncidentId, hoveredStripSegment]);

  // Dynamic hover readout label above the 24h strip
  const indicatorLabel = useMemo(() => {
    if (!activeBar || indicatorPct === null || !activeSegment) return null;

    if (activeSegment.kind === 'down' || activeSegment.kind === 'degraded') {
      const rangeText = `${formatCustomTime(activeSegment.startMs, timeFormat, locale)} → ${formatCustomTime(activeSegment.endMs, timeFormat, locale)}`;
      if (isGroup && activeSegment.componentNames.length > 0) {
        return `${rangeText} · ${activeSegment.componentNames.join(', ')}`;
      }
      return rangeText;
    }

    const ratioInsideSeg =
      activeSegment.visualWidthPct > 0
        ? Math.max(
            0,
            Math.min(1, (indicatorPct - activeSegment.visualStartPct) / activeSegment.visualWidthPct),
          )
        : 0;
    const cursorMs = Math.round(
      activeSegment.startMs + ratioInsideSeg * (activeSegment.endMs - activeSegment.startMs),
    );
    const timeText = formatCustomTime(cursorMs, timeFormat, locale);
    if (activeSegment.kind === 'future') {
      return timeText;
    }
    const beforeStart = Boolean(serviceStartedDate && activeBar.date < serviceStartedDate);
    const statusText =
      activeSegment.kind === 'nodata'
        ? beforeStart
          ? dict.uptime.serviceNotStarted
          : dict.uptime.noData
        : dict.componentStatus.up;
    return `${timeText} · ${statusText}`;
  }, [
    activeBar,
    indicatorPct,
    activeSegment,
    locale,
    timeFormat,
    serviceStartedDate,
    isGroup,
    dict,
  ]);

  return (
    <div
      className={cn('relative select-none', activeIdx !== null ? 'z-40' : 'z-0')}
      onMouseEnter={cancelScheduledClose}
      onMouseLeave={scheduleClose}
    >
      {/* Relative anchor for 34px bar strip + floating Day Detail Overlay (zero layout shift) */}
      <div className="relative">
        {/* 1:1 CSS Pixel SVG Strip: 90d uses outer rounded-[6px] mask, 30d/60d use per-bar clipPath */}
        <div
          ref={barContainerRef}
          className={cn(
            'relative h-[34px] w-full',
            is90Mode && 'overflow-hidden rounded-[6px]',
          )}
        >
        <svg
          width={containerWidth}
          height={34}
          viewBox={`0 0 ${containerWidth} 34`}
          className="block h-[34px] w-full"
          shapeRendering="geometricPrecision"
          role="img"
          aria-label={`${bars.length}-day uptime history`}
        >
          {barRx > 0 && (
            <defs>
              {bars.map((bar, i) => {
                const x = i * (barWidth + gap);
                return (
                  <clipPath key={bar.date} id={`${clipIdPrefix}-bar-${i}`}>
                    <rect x={x} y={0} width={barWidth} height={34} rx={barRx} ry={barRx} />
                  </clipPath>
                );
              })}
            </defs>
          )}
          {bars.map((bar, i) => {
            const x = i * (barWidth + gap);
            const assumedUp = isAssumedOperationalDay(bar, serviceStartedDate, todayIso);
            const hasData = bar.totalChecks > 0 || assumedUp;
            const isActive = activeIdx === i;
            const dimmed = activeIdx !== null && !isActive;

            let issueHeight = 0;
            let issueColor = outageColor;
            if (bar.totalChecks > 0 && (bar.downtimeSeconds > 0 || bar.failedChecks > 0)) {
              if (bar.failedChecks >= bar.totalChecks && bar.successfulChecks === 0) {
                issueHeight = 34;
              } else {
                const ratio =
                  bar.downtimeSeconds > 0
                    ? Math.min(1, bar.downtimeSeconds / 86400)
                    : Math.min(1, bar.failedChecks / bar.totalChecks);
                issueHeight = Math.max(5, Math.min(34, Math.round(ratio * 34)));
              }
            } else if (bar.totalChecks > 0 && bar.degradedChecks > 0) {
              issueColor = degradedColor;
              if (bar.degradedChecks >= bar.totalChecks && bar.successfulChecks === 0) {
                issueHeight = 34;
              } else {
                const ratio = Math.min(1, bar.degradedChecks / bar.totalChecks);
                issueHeight = Math.max(5, Math.min(34, Math.round(ratio * 34)));
              }
            }

            const dayFill = !hasData ? noDataColor : okColor;

            const isFullDayOutage = issueHeight >= 33.5;
            const hasPartialOutage = issueHeight > 0 && !isFullDayOutage;
            const outageRadius = hasPartialOutage
              ? Math.min(barWidth / 2, issueHeight, 4)
              : 0;
            const outageY = hasPartialOutage ? 34 - issueHeight : 0;
            const outagePath = hasPartialOutage
              ? `M ${x} 34 L ${x} ${outageY + outageRadius} A ${outageRadius} ${outageRadius} 0 0 1 ${x + outageRadius} ${outageY} L ${x + barWidth - outageRadius} ${outageY} A ${outageRadius} ${outageRadius} 0 0 1 ${x + barWidth} ${outageY + outageRadius} L ${x + barWidth} 34 Z`
              : '';
            const clipAttr = barRx > 0 ? `url(#${clipIdPrefix}-bar-${i})` : undefined;
            const hitWidth = i < count - 1 ? barWidth + gap : barWidth;

            return (
              <g
                key={bar.date}
                opacity={dimmed ? 0.6 : 1}
                className="cursor-pointer transition-opacity duration-100"
                onMouseEnter={() => {
                  cancelScheduledClose();
                  setActiveIdx(i);
                  setStripHoverPct(null);
                  setHoveredSegId(null);
                  setHoveredIncidentId(null);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  cancelScheduledClose();
                  setActiveIdx((prev) => (prev === i ? null : i));
                  setStripHoverPct(null);
                  setHoveredSegId(null);
                  setHoveredIncidentId(null);
                }}
              >
                <g clipPath={clipAttr}>
                  {isFullDayOutage ? (
                    <rect x={x} y={0} width={barWidth} height={34} fill={issueColor} />
                  ) : hasPartialOutage ? (
                    <>
                      {/* Stop upper fill at outageY + outageRadius so green never bleeds behind lower outage corners */}
                      <rect
                        x={x}
                        y={0}
                        width={barWidth}
                        height={Math.min(34, outageY + outageRadius)}
                        fill={dayFill}
                      />
                      <path d={outagePath} fill={issueColor} />
                    </>
                  ) : (
                    <rect x={x} y={0} width={barWidth} height={34} fill={dayFill} />
                  )}
                </g>
                {/* Full cell + gap hit area for smooth continuous hover */}
                <rect x={x} y={0} width={hitWidth} height={34} fill="transparent" />
              </g>
            );
          })}
        </svg>
        </div>

        {/* Floating Full-Width Day Detail Panel (zero layout shift) */}
        {activeBar && activeIdx !== null && (
          <div
            className="absolute left-0 right-0 top-full z-50 pt-2"
            onMouseEnter={cancelScheduledClose}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className={cn(
                'w-full space-y-4 rounded-xl border p-4 shadow-2xl',
                isLight
                  ? 'border-zinc-300/90 bg-white text-zinc-900 shadow-zinc-900/15'
                  : 'border-[#2e2e36] bg-[#111113] text-zinc-100 shadow-black/80',
              )}
            >
              {/* Row 1: Centered Date Heading */}
              <div className="flex items-center justify-center">
                <span
                  className={cn(
                    'text-xs font-bold tracking-wider',
                    isLight ? 'text-zinc-900' : 'text-zinc-100',
                  )}
                >
                  {formatPanelHeadingDate(activeBar.date, locale, dateFormat)}
                </span>
              </div>

              {/* Row 2: Daily Incidents / Status */}
              <div className="space-y-2">
                {(activeBar.incidents?.length ?? 0) > 0 ? (
                  activeBar.incidents!.map((inc) => {
                    const isDimmed =
                      highlightedIncidentIds !== null && !highlightedIncidentIds.has(inc.id);
                    const isFocused =
                      highlightedIncidentIds !== null && highlightedIncidentIds.has(inc.id);

                    const rowInner = (
                      <>
                        {inc.impact === 'minor' ? (
                          <WarningCircle
                            size={24}
                            weight="fill"
                            aria-hidden="true"
                            className="shrink-0 text-[#f59e0b]"
                          />
                        ) : (
                          <XCircle
                            size={24}
                            weight="fill"
                            aria-hidden="true"
                            className="shrink-0 text-[#ef4444]"
                          />
                        )}
                        <span
                          className={cn(
                            'truncate text-xs',
                            isFocused ? 'font-semibold' : 'font-medium',
                            isLight ? 'text-zinc-900' : 'text-zinc-100',
                          )}
                        >
                          {inc.title}
                        </span>
                        <span
                          className={cn(
                            'mx-4 hidden flex-1 border-b sm:block',
                            isLight ? 'border-zinc-200' : 'border-zinc-800',
                          )}
                        />
                        <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-zinc-500">
                          <span
                            className={
                              isFocused
                                ? isLight
                                  ? 'font-medium text-zinc-900'
                                  : 'font-medium text-zinc-100'
                                : undefined
                            }
                          >
                            {inc.status === 'resolved' && inc.downtimeSeconds !== null
                              ? `${dict.uptime.resolvedIn}: ${formatLocalizedDuration(inc.downtimeSeconds, locale)}`
                              : dict.incidents.ongoing}
                          </span>
                          {incidentLinkPrefix && <ChevronRight className="h-3.5 w-3.5" />}
                        </span>
                      </>
                    );

                    const commonClass = cn(
                      'flex items-center gap-2.5 rounded-md px-1.5 py-1 transition-all duration-150',
                      isDimmed && 'opacity-40',
                      isLight ? 'hover:bg-zinc-50' : 'hover:bg-[#18181b]',
                    );

                    if (incidentLinkPrefix) {
                      return (
                        <Link
                          key={inc.id}
                          to={`${incidentLinkPrefix}/${inc.id}`}
                          onMouseEnter={() => setHoveredIncidentId(inc.id)}
                          onMouseLeave={() => setHoveredIncidentId(null)}
                          className={commonClass}
                        >
                          {rowInner}
                        </Link>
                      );
                    }

                    return (
                      <div
                        key={inc.id}
                        onMouseEnter={() => setHoveredIncidentId(inc.id)}
                        onMouseLeave={() => setHoveredIncidentId(null)}
                        className={commonClass}
                      >
                        {rowInner}
                      </div>
                    );
                  })
                ) : activeBar.totalChecks === 0 && !activeBarAssumedUp ? (
                  <div className="flex items-center gap-2.5 px-1.5 py-1 text-xs text-zinc-500">
                    <Info size={18} weight="duotone" className="shrink-0 text-zinc-400" />
                    <span>
                      {serviceStartedDate && activeBar.date < serviceStartedDate
                        ? dict.uptime.serviceNotStarted
                        : dict.uptime.noDataForDay}
                    </span>
                  </div>
                ) : activeBar.downtimeSeconds > 0 || activeBar.failedChecks > 0 ? (
                  <div className="flex items-center gap-2.5 px-1.5 py-1 text-xs">
                    <XCircle
                      size={24}
                      weight="fill"
                      aria-hidden="true"
                      className="shrink-0 text-[#ef4444]"
                    />
                    <span className={cn('font-medium', isLight ? 'text-zinc-800' : 'text-zinc-200')}>
                      {dict.uptime.downtimeLabel}:{' '}
                      {formatLocalizedDuration(activeBar.downtimeSeconds, locale)}
                    </span>
                    <span
                      className={cn(
                        'mx-4 hidden flex-1 border-b sm:block',
                        isLight ? 'border-zinc-200' : 'border-zinc-800',
                      )}
                    />
                    <span className="ml-auto font-mono text-zinc-500">
                      {activeBar.uptimePercent !== null
                        ? `${formatUptime(activeBar.uptimePercent, uptimeDecimals, dict.uptime.noData)} ${dict.uptime.uptimeLabel}`
                        : dict.uptime.noData}
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center gap-2.5 px-1.5 py-1 text-xs">
                    <CheckCircle
                      size={22}
                      weight="fill"
                      aria-hidden="true"
                      className="shrink-0"
                      style={{ color: okColor }}
                    />
                    <span className={cn('font-medium', isLight ? 'text-zinc-800' : 'text-zinc-200')}>
                      {dict.uptime.noDowntime}
                    </span>
                    <span
                      className={cn(
                        'mx-4 hidden flex-1 border-b sm:block',
                        isLight ? 'border-zinc-200' : 'border-zinc-800',
                      )}
                    />
                    <span className="ml-auto font-mono text-zinc-500">
                      {activeBar.uptimePercent !== null
                        ? `${formatUptime(activeBar.uptimePercent, uptimeDecimals, dict.uptime.noData)} ${dict.uptime.uptimeLabel}`
                        : activeBarAssumedUp
                          ? `${formatUptime(100, uptimeDecimals, dict.uptime.noData)} ${dict.uptime.uptimeLabel}`
                          : dict.uptime.noData}
                      {activeBar.avgResponseTimeMs !== null
                        ? ` · ${activeBar.avgResponseTimeMs} ms`
                        : ''}
                    </span>
                  </div>
                )}
              </div>

              {/* Row 3: Interactive 24-Hour Timeline Strip with Tracking Hairline + Readout */}
              <div className="relative pt-6">
                {indicatorPct !== null && indicatorLabel && (
                  <>
                    <div
                      className="pointer-events-none absolute top-0 bottom-0 z-10 w-px bg-zinc-400 dark:bg-zinc-500"
                      style={{ left: `${indicatorPct}%` }}
                    />
                    <div
                      className={cn(
                        'pointer-events-none absolute top-0 z-10 max-w-[280px] truncate whitespace-nowrap font-mono text-[11px] font-medium',
                        isLight ? 'text-zinc-800' : 'text-zinc-200',
                      )}
                      style={{
                        left: indicatorPct > 65 ? undefined : `calc(${indicatorPct}% + 8px)`,
                        right:
                          indicatorPct > 65 ? `calc(${100 - indicatorPct}% + 8px)` : undefined,
                      }}
                    >
                      {indicatorLabel}
                    </div>
                  </>
                )}

                <div
                  ref={stripRef}
                  onMouseMove={(e) => {
                    const rect = stripRef.current?.getBoundingClientRect();
                    if (!rect || rect.width <= 0) return;
                    const pct = Math.max(
                      0,
                      Math.min(100, ((e.clientX - rect.left) / rect.width) * 100),
                    );
                    setStripHoverPct(pct);
                  }}
                  onMouseLeave={() => {
                    setStripHoverPct(null);
                    setHoveredSegId(null);
                  }}
                  className={cn(
                    'relative flex h-2.5 w-full cursor-crosshair items-center gap-[2px] overflow-hidden rounded-full',
                    isLight ? 'bg-zinc-200' : 'bg-zinc-800',
                  )}
                >
                  {daySegments.map((seg) => {
                    const segHighlighted =
                      (listLinkedSegment !== null && listLinkedSegment.id === seg.id) ||
                      (hoveredSegId === seg.id && (seg.kind === 'down' || seg.kind === 'degraded'));
                    const segDimmed =
                      listLinkedSegment !== null && listLinkedSegment.id !== seg.id;

                    return (
                      <div
                        key={seg.id}
                        onMouseEnter={() => setHoveredSegId(seg.id)}
                        className={cn(
                          'h-full rounded-full transition-opacity duration-150',
                          segDimmed ? 'opacity-35' : 'opacity-100',
                          segHighlighted && 'brightness-110',
                        )}
                        style={{
                          width: `${seg.visualWidthPct}%`,
                          backgroundColor:
                            seg.kind === 'down'
                              ? outageColor
                              : seg.kind === 'degraded'
                                ? degradedColor
                                : seg.kind === 'up'
                                  ? okColor
                                  : noDataColor,
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
