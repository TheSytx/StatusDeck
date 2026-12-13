import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import {
  DEFAULT_UPDATE_CHANNELS,
  UPDATE_CHANNEL_TYPES,
  type DailyIncidentEntry,
  type DailyStatBar,
  type DateFormatOption,
  type HistoryDepth,
  type IncidentImpact,
  type IncidentStatus,
  type MonitorStatus,
  type OverallSystemStatus,
  type PublicComponentGroup,
  type PublicComponentSummary,
  type PublicIncidentSummary,
  type PublicMaintenanceSummary,
  type PublicStatusPageItem,
  type PublicStatusPagePayload,
  type RecentNoticesDays,
  type ShortDateFormatOption,
  type TimeFormatOption,
  type UpdateChannelType,
  type UptimeDataSource,
  type UptimeDecimals,
} from '@statusdeck/shared';
import { db } from '../db/index.js';
import {
  componentGroups,
  incidentComponents,
  incidents,
  incidentUpdates,
  maintenanceMonitors,
  maintenances,
  monitorDailyStats,
  monitors,
  statusPageComponents,
  statusPages,
} from '../db/schema.js';

export function formatUtcDate(timestampMs: number): string {
  return new Date(timestampMs).toISOString().slice(0, 10);
}

export function getLastNDates(days = 90): string[] {
  const count = days === 30 || days === 60 ? days : 90;
  const dates: string[] = [];
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86_400_000);
    dates.push(d.toISOString().slice(0, 10));
  }
  return dates;
}

export function getLast90Dates(): string[] {
  return getLastNDates(90);
}

export function parseUpdateChannels(raw: string | null | undefined): UpdateChannelType[] {
  if (!raw) return [...DEFAULT_UPDATE_CHANNELS];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_UPDATE_CHANNELS];
    const allowed = new Set<string>(UPDATE_CHANNEL_TYPES);
    return parsed.filter((v): v is UpdateChannelType => typeof v === 'string' && allowed.has(v));
  } catch {
    return [...DEFAULT_UPDATE_CHANNELS];
  }
}

/**
 * Consistent check-ratio uptime formula used identically across Admin and Public views.
 * Retains 4 decimal places so client display precisions (0, 1, 2, 3 decimals) stay exact.
 * Returns null when no checks were recorded yet (never fabricates 100%).
 */
export function computeDayUptimePercent(
  totalChecks: number,
  failedChecks: number,
  _downtimeSeconds = 0,
  _isToday = false,
): number | null {
  if (totalChecks <= 0) {
    return null;
  }
  const okChecks = Math.max(0, totalChecks - failedChecks);
  return Number(((okChecks / totalChecks) * 100).toFixed(4));
}

interface TimeInterval {
  start: number;
  end: number;
}

function mergeTimeIntervals(intervals: TimeInterval[]): TimeInterval[] {
  const valid = intervals.filter((iv) => iv.end > iv.start).sort((a, b) => a.start - b.start);
  if (valid.length <= 1) return valid.map((iv) => ({ ...iv }));
  const merged: TimeInterval[] = [{ ...valid[0] }];
  for (let i = 1; i < valid.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = valid[i];
    if (curr.start <= prev.end) {
      prev.end = Math.max(prev.end, curr.end);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

function subtractTimeIntervals(base: TimeInterval[], subtract: TimeInterval[]): TimeInterval[] {
  if (base.length === 0 || subtract.length === 0) return base;
  const result: TimeInterval[] = [];
  for (const b of base) {
    let pieces: TimeInterval[] = [b];
    for (const s of subtract) {
      const next: TimeInterval[] = [];
      for (const p of pieces) {
        if (s.end <= p.start || s.start >= p.end) {
          next.push(p);
        } else {
          if (s.start > p.start) next.push({ start: p.start, end: s.start });
          if (s.end < p.end) next.push({ start: s.end, end: p.end });
        }
      }
      pieces = next;
      if (pieces.length === 0) break;
    }
    result.push(...pieces);
  }
  return result;
}

function sumIntervalsMs(intervals: TimeInterval[]): number {
  let total = 0;
  for (const iv of intervals) {
    if (iv.end > iv.start) total += iv.end - iv.start;
  }
  return total;
}

function buildIncidentsOnlyDailyBar(params: {
  date: string;
  todayUtcIso: string;
  now: number;
  effectiveStartDate: string;
  dayIncidents: DailyIncidentEntry[];
}): DailyStatBar {
  const { date, todayUtcIso, now, effectiveStartDate, dayIncidents } = params;
  if (date < effectiveStartDate || date > todayUtcIso) {
    return {
      date,
      totalChecks: 0,
      successfulChecks: 0,
      degradedChecks: 0,
      failedChecks: 0,
      downtimeSeconds: 0,
      uptimePercent: null,
      avgResponseTimeMs: null,
      p95ResponseTimeMs: null,
      incidentTitles: [],
      incidents: [],
    };
  }

  const dayStartMs = Date.parse(`${date}T00:00:00.000Z`);
  const dayEndMs = dayStartMs + 86_400_000;
  const effectiveEndMs =
    date === todayUtcIso ? Math.min(dayEndMs, Math.max(dayStartMs + 1000, now)) : dayEndMs;
  const windowMs = Math.max(1000, effectiveEndMs - dayStartMs);
  const windowSec = Math.max(1, Math.round(windowMs / 1000));

  const outageRaw: TimeInterval[] = [];
  const degradedRaw: TimeInterval[] = [];

  for (const inc of dayIncidents) {
    const start = Math.max(dayStartMs, inc.startedAt);
    const rawEnd = inc.resolvedAt ?? now;
    const end = Math.min(effectiveEndMs, rawEnd);
    if (end <= start) continue;
    if (inc.impact === 'minor') {
      degradedRaw.push({ start, end });
    } else {
      outageRaw.push({ start, end });
    }
  }

  const mergedOutage = mergeTimeIntervals(outageRaw);
  const mergedDegraded = subtractTimeIntervals(mergeTimeIntervals(degradedRaw), mergedOutage);

  const outageMs = Math.min(windowMs, sumIntervalsMs(mergedOutage));
  const degradedMs = Math.min(Math.max(0, windowMs - outageMs), sumIntervalsMs(mergedDegraded));

  const outageSec =
    outageMs > 0 ? Math.min(windowSec, Math.max(1, Math.round(outageMs / 1000))) : 0;
  const degradedSec =
    degradedMs > 0
      ? Math.min(Math.max(0, windowSec - outageSec), Math.max(1, Math.round(degradedMs / 1000)))
      : 0;
  const okSec = Math.max(0, windowSec - outageSec - degradedSec);
  const uptimePercent = Number(
    (Math.max(0, Math.min(1, (windowMs - outageMs) / windowMs)) * 100).toFixed(4),
  );

  return {
    date,
    totalChecks: windowSec,
    successfulChecks: okSec,
    degradedChecks: degradedSec,
    failedChecks: outageSec,
    downtimeSeconds: outageSec,
    uptimePercent,
    avgResponseTimeMs: null,
    p95ResponseTimeMs: null,
    incidentTitles: dayIncidents.map((i) => i.title),
    incidents: dayIncidents,
  };
}

async function fetchEarliestMonitorDates(monitorIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (monitorIds.length === 0) return map;
  const rows = await db
    .select({
      monitorId: monitorDailyStats.monitorId,
      minDate: sql<string>`MIN(${monitorDailyStats.date})`,
    })
    .from(monitorDailyStats)
    .where(inArray(monitorDailyStats.monitorId, monitorIds))
    .groupBy(monitorDailyStats.monitorId);
  for (const row of rows) {
    if (row.minDate) map.set(row.monitorId, row.minDate);
  }
  return map;
}

/**
 * Weighted uptime aggregation across bars (total successful checks / total checks).
 * Excludes days before `serviceStartedDate` when configured.
 */
export function aggregateUptimeFromBars(
  bars: DailyStatBar[],
  serviceStartedDate?: string | null,
): number | null {
  let totalChecks = 0;
  let failedChecks = 0;
  let hasActiveOperationalWindow = false;
  for (const b of bars) {
    if (serviceStartedDate && b.date < serviceStartedDate) continue;
    if (serviceStartedDate && b.date >= serviceStartedDate) {
      hasActiveOperationalWindow = true;
    }
    if (b.totalChecks > 0) {
      totalChecks += b.totalChecks;
      failedChecks += b.failedChecks;
    }
  }
  if (totalChecks === 0) {
    return hasActiveOperationalWindow ? 100 : null;
  }
  const okChecks = Math.max(0, totalChecks - failedChecks);
  return Number(((okChecks / totalChecks) * 100).toFixed(4));
}

function worstStatus(statuses: MonitorStatus[]): MonitorStatus {
  if (statuses.length === 0) return 'pending';
  if (statuses.includes('down')) return 'down';
  if (statuses.includes('maintenance')) return 'maintenance';
  if (statuses.includes('degraded')) return 'degraded';
  if (statuses.includes('up')) return 'up';
  return 'pending';
}

function computeOverallStatus(
  statuses: MonitorStatus[],
  hasActiveMaintenance: boolean,
  activeIncidents: PublicIncidentSummary[],
): OverallSystemStatus {
  if (activeIncidents.some((i) => i.impact === 'critical' || i.impact === 'major')) {
    return 'major_outage';
  }
  if (statuses.includes('down')) return 'major_outage';
  if (hasActiveMaintenance || statuses.includes('maintenance')) return 'maintenance';
  if (activeIncidents.length > 0 || statuses.includes('degraded')) return 'degraded';
  if (statuses.length === 0 || statuses.every((s) => s === 'pending')) {
    return 'no_data';
  }
  return 'operational';
}

export function mergeGroupDailyBars(
  dates: string[],
  componentList: PublicComponentSummary[],
): DailyStatBar[] {
  return dates.map((date, idx) => {
    let totalChecks = 0;
    let successfulChecks = 0;
    let degradedChecks = 0;
    let failedChecks = 0;
    let totalDowntimeSeconds = 0;
    let latencySum = 0;
    let latencyCount = 0;
    let p95Max = 0;
    const titles = new Set<string>();
    const incidentMap = new Map<string, DailyIncidentEntry>();

    for (const comp of componentList) {
      const bar = comp.dailyBars[idx];
      if (!bar) continue;
      totalChecks += bar.totalChecks;
      successfulChecks += bar.successfulChecks;
      degradedChecks += bar.degradedChecks;
      failedChecks += bar.failedChecks;
      totalDowntimeSeconds = Math.max(totalDowntimeSeconds, bar.downtimeSeconds);
      if (bar.avgResponseTimeMs !== null) {
        latencySum += bar.avgResponseTimeMs;
        latencyCount += 1;
      }
      if (bar.p95ResponseTimeMs !== null && bar.p95ResponseTimeMs > p95Max) {
        p95Max = bar.p95ResponseTimeMs;
      }
      for (const title of bar.incidentTitles) {
        titles.add(title);
      }
      for (const inc of bar.incidents ?? []) {
        const existing = incidentMap.get(inc.id);
        if (!existing) {
          incidentMap.set(inc.id, {
            ...inc,
            componentNames: [...(inc.componentNames ?? [])],
          });
        } else {
          const mergedNames = Array.from(
            new Set([...(existing.componentNames ?? []), ...(inc.componentNames ?? [])]),
          );
          incidentMap.set(inc.id, { ...existing, componentNames: mergedNames });
        }
      }
    }

    return {
      date,
      totalChecks,
      successfulChecks,
      degradedChecks,
      failedChecks,
      downtimeSeconds: totalDowntimeSeconds,
      uptimePercent: computeDayUptimePercent(totalChecks, failedChecks),
      avgResponseTimeMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : null,
      p95ResponseTimeMs: p95Max > 0 ? p95Max : null,
      incidentTitles: Array.from(titles),
      incidents: Array.from(incidentMap.values()),
    };
  });
}

/**
 * Builds the unified top-level list of component groups and standalone components.
 * Uses the unified sortOrder when group and standalone sortOrders do not collide,
 * and falls back gracefully to groups-first for legacy pre-unified databases.
 */
export function buildUnifiedPublicItems(
  groups: PublicComponentGroup[],
  ungroupedComponents: PublicComponentSummary[],
): PublicStatusPageItem[] {
  const groupOrders = new Set(groups.map((g) => g.sortOrder));
  const hasLegacyCollision =
    groups.length > 0 &&
    ungroupedComponents.length > 0 &&
    ungroupedComponents.some((c) => groupOrders.has(c.sortOrder));

  if (hasLegacyCollision) {
    return [
      ...groups.map((group) => ({ type: 'group' as const, sortOrder: group.sortOrder, group })),
      ...ungroupedComponents.map((component) => ({
        type: 'component' as const,
        sortOrder: component.sortOrder,
        component,
      })),
    ];
  }

  const combined: PublicStatusPageItem[] = [
    ...groups.map((group) => ({ type: 'group' as const, sortOrder: group.sortOrder, group })),
    ...ungroupedComponents.map((component) => ({
      type: 'component' as const,
      sortOrder: component.sortOrder,
      component,
    })),
  ];

  combined.sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    if (a.type !== b.type) return a.type === 'group' ? -1 : 1;
    return 0;
  });

  return combined;
}

export async function buildPublicStatusPagePayload(
  slug: string,
  options?: { allowPrivate?: boolean },
): Promise<PublicStatusPagePayload | null> {
  const [page] = await db
    .select()
    .from(statusPages)
    .where(eq(statusPages.slug, slug))
    .limit(1);

  if (!page || (!page.isPublic && !options?.allowPrivate)) {
    return null;
  }

  const uptimeDays: 30 | 60 | 90 =
    page.uptimeDays === 30 || page.uptimeDays === 60 ? page.uptimeDays : 90;
  const uptimeDecimals: UptimeDecimals =
    page.uptimeDecimals === 0 ||
    page.uptimeDecimals === 1 ||
    page.uptimeDecimals === 3
      ? page.uptimeDecimals
      : 2;
  const recentNoticesDays: RecentNoticesDays =
    page.recentNoticesDays === 7 ||
    page.recentNoticesDays === 14 ||
    page.recentNoticesDays === 30 ||
    page.recentNoticesDays === 90
      ? page.recentNoticesDays
      : 7;
  const historyDepth: HistoryDepth =
    page.historyDepth === '90' || page.historyDepth === '365' ? page.historyDepth : 'all';
  const uptimeDataSource: UptimeDataSource =
    page.uptimeDataSource === 'incidents_only' ? 'incidents_only' : 'monitor_checks';
  const serviceStartedDate = page.serviceStartedDate || null;
  const enabledUpdateChannels = parseUpdateChannels(page.enabledUpdateChannels);

  const dates = getLastNDates(uptimeDays);
  const startDate = dates[0];
  const now = Date.now();
  const todayUtcIso = formatUtcDate(now);
  const windowStartMs = Date.parse(`${startDate}T00:00:00.000Z`);
  const windowAgoMs = Math.min(
    windowStartMs,
    now - Math.max(uptimeDays, recentNoticesDays) * 86_400_000,
  );
  const recentCutoffMs = now - recentNoticesDays * 86_400_000;
  const historyCutoffMs =
    historyDepth === '90'
      ? now - 90 * 86_400_000
      : historyDepth === '365'
        ? now - 365 * 86_400_000
        : null;

  const [groupsRows, componentsRows, incidentRows, maintenanceRows, olderHistoryCheck] =
    await Promise.all([
      db
        .select()
        .from(componentGroups)
        .where(eq(componentGroups.statusPageId, page.id))
        .orderBy(componentGroups.sortOrder, componentGroups.createdAt),
      db
        .select()
        .from(statusPageComponents)
        .where(eq(statusPageComponents.statusPageId, page.id))
        .orderBy(statusPageComponents.sortOrder, statusPageComponents.createdAt),
      db
        .select()
        .from(incidents)
        .where(
          and(
            eq(incidents.statusPageId, page.id),
            or(
              gte(incidents.startedAt, windowAgoMs),
              isNull(incidents.resolvedAt),
              gte(incidents.resolvedAt, windowAgoMs),
            ),
          ),
        )
        .orderBy(desc(incidents.startedAt)),
      db
        .select()
        .from(maintenances)
        .where(eq(maintenances.statusPageId, page.id))
        .orderBy(maintenances.scheduledStart),
      db
        .select({ id: incidents.id, startedAt: incidents.startedAt })
        .from(incidents)
        .where(
          historyCutoffMs !== null
            ? and(eq(incidents.statusPageId, page.id), gte(incidents.startedAt, historyCutoffMs))
            : eq(incidents.statusPageId, page.id),
        ),
    ]);

  const monitorIds = Array.from(
    new Set(componentsRows.map((c) => c.monitorId).filter((id): id is string => Boolean(id))),
  );

  const [monitorRows, dailyRows, earliestMonitorDateMap] = await Promise.all([
    monitorIds.length > 0
      ? db.select().from(monitors).where(inArray(monitors.id, monitorIds))
      : Promise.resolve([]),
    monitorIds.length > 0 && uptimeDataSource === 'monitor_checks'
      ? db
          .select()
          .from(monitorDailyStats)
          .where(
            and(
              inArray(monitorDailyStats.monitorId, monitorIds),
              gte(monitorDailyStats.date, startDate),
            ),
          )
      : Promise.resolve([]),
    uptimeDataSource === 'incidents_only' && !serviceStartedDate
      ? fetchEarliestMonitorDates(monitorIds)
      : Promise.resolve(new Map<string, string>()),
  ]);

  const monitorMap = new Map(monitorRows.map((m) => [m.id, m]));
  const statsByMonitorDate = new Map<string, (typeof dailyRows)[number]>();
  for (const row of dailyRows) {
    statsByMonitorDate.set(`${row.monitorId}:${row.date}`, row);
  }

  // Build incident details and track active incident impacts per component
  const incidentIds = incidentRows.map((i) => i.id);
  const [updateRows, incCompRows] = await Promise.all([
    incidentIds.length > 0
      ? db
          .select()
          .from(incidentUpdates)
          .where(inArray(incidentUpdates.incidentId, incidentIds))
          .orderBy(desc(incidentUpdates.createdAt), sql`rowid DESC`)
      : Promise.resolve([]),
    incidentIds.length > 0
      ? db
          .select()
          .from(incidentComponents)
          .where(inArray(incidentComponents.incidentId, incidentIds))
      : Promise.resolve([]),
  ]);

  const groupNameMap = new Map(groupsRows.map((g) => [g.id, g.name]));
  const compMap = new Map(componentsRows.map((c) => [c.id, c]));

  const incidentTitlesByCompDate = new Map<string, Set<string>>();
  const incidentEntriesByCompDate = new Map<string, Map<string, DailyIncidentEntry>>();
  const activeImpactByComponent = new Map<string, IncidentImpact>();
  const earliestCompIncidentDate = new Map<string, string>();
  const windowEndMs = Date.parse(`${dates[dates.length - 1]}T23:59:59.999Z`);

  const incLinkedCompIds = new Map<string, string[]>();
  for (const ic of incCompRows) {
    const list = incLinkedCompIds.get(ic.incidentId) || [];
    list.push(ic.componentId);
    incLinkedCompIds.set(ic.incidentId, list);
  }

  for (const inc of incidentRows) {
    const linkedIds = incLinkedCompIds.get(inc.id) || [];
    // Active impact applies to explicitly linked components (or all if page-wide)
    const targetCompIds = linkedIds.length > 0 ? linkedIds : componentsRows.map((c) => c.id);

    if (inc.status !== 'resolved') {
      const impact = inc.impact as IncidentImpact;
      const rank = { minor: 1, major: 2, critical: 3 };
      for (const cid of targetCompIds) {
        const existing = activeImpactByComponent.get(cid);
        if (!existing || rank[impact] > rank[existing]) {
          activeImpactByComponent.set(cid, impact);
        }
      }
    }

    const incStartIso = formatUtcDate(inc.startedAt);
    for (const cid of targetCompIds) {
      const prevMin = earliestCompIncidentDate.get(cid);
      if (!prevMin || incStartIso < prevMin) {
        earliestCompIncidentDate.set(cid, incStartIso);
      }
    }

    const endMs = inc.resolvedAt ?? now;
    if (endMs < windowStartMs || inc.startedAt > windowEndMs) continue;

    const clampedStart = Math.max(inc.startedAt, windowStartMs);
    const clampedEnd = Math.min(endMs, windowEndMs);
    const startDayMs = Date.UTC(
      new Date(clampedStart).getUTCFullYear(),
      new Date(clampedStart).getUTCMonth(),
      new Date(clampedStart).getUTCDate(),
    );
    const endDayMs = Date.UTC(
      new Date(clampedEnd).getUTCFullYear(),
      new Date(clampedEnd).getUTCMonth(),
      new Date(clampedEnd).getUTCDate(),
    );

    for (let dMs = startDayMs; dMs <= endDayMs; dMs += 86_400_000) {
      const dateKey = formatUtcDate(dMs);
      for (const cid of targetCompIds) {
        const mapKey = `${cid}:${dateKey}`;
        const set = incidentTitlesByCompDate.get(mapKey) || new Set<string>();
        set.add(inc.title);
        incidentTitlesByCompDate.set(mapKey, set);

        const compName = compMap.get(cid)?.name;
        const entryMap =
          incidentEntriesByCompDate.get(mapKey) || new Map<string, DailyIncidentEntry>();
        entryMap.set(inc.id, {
          id: inc.id,
          title: inc.title,
          status: inc.status as IncidentStatus,
          impact: inc.impact as IncidentImpact,
          startedAt: inc.startedAt,
          resolvedAt: inc.resolvedAt,
          downtimeSeconds: inc.downtimeSeconds,
          componentNames: compName ? [compName] : [],
        });
        incidentEntriesByCompDate.set(mapKey, entryMap);
      }
    }
  }

  const formattedIncidents: PublicIncidentSummary[] = incidentRows.map((inc) => {
    const affected = incCompRows
      .filter((ic) => ic.incidentId === inc.id)
      .map((ic) => {
        const comp = compMap.get(ic.componentId);
        return comp
          ? {
              id: comp.id,
              name: comp.name,
              groupName: comp.groupId ? (groupNameMap.get(comp.groupId) ?? null) : null,
            }
          : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    return {
      id: inc.id,
      title: inc.title,
      status: inc.status as PublicIncidentSummary['status'],
      impact: inc.impact as PublicIncidentSummary['impact'],
      isAuto: inc.isAuto,
      startedAt: inc.startedAt,
      resolvedAt: inc.resolvedAt,
      downtimeSeconds: inc.downtimeSeconds,
      affectedComponents: affected,
      updates: updateRows
        .filter((u) => u.incidentId === inc.id)
        .map((u) => ({
          id: u.id,
          status: u.status as PublicIncidentSummary['status'],
          message: u.message,
          createdAt: u.createdAt,
        })),
    };
  });

  // Maintenances
  const maintIds = maintenanceRows.map((m) => m.id);
  const maintMonRows =
    maintIds.length > 0
      ? await db
          .select()
          .from(maintenanceMonitors)
          .where(inArray(maintenanceMonitors.maintenanceId, maintIds))
      : [];

  const activeMaintMonitorIds = new Set<string>();
  const activeMaintenances: PublicMaintenanceSummary[] = [];
  const upcomingMaintenances: PublicMaintenanceSummary[] = [];

  for (const m of maintenanceRows) {
    const isInWindow =
      m.status === 'in_progress' ||
      (m.status !== 'completed' && now >= m.scheduledStart && now <= m.scheduledEnd);
    const isUpcoming = m.status === 'scheduled' && m.scheduledStart > now;

    const affectedIds = maintMonRows
      .filter((mm) => mm.maintenanceId === m.id)
      .map((mm) => mm.monitorId);

    if (isInWindow) {
      for (const id of affectedIds) activeMaintMonitorIds.add(id);
    }

    const summary: PublicMaintenanceSummary = {
      id: m.id,
      title: m.title,
      description: m.description,
      status: isInWindow ? 'in_progress' : (m.status as PublicMaintenanceSummary['status']),
      scheduledStart: m.scheduledStart,
      scheduledEnd: m.scheduledEnd,
      affectedMonitorNames: affectedIds
        .map((id) => monitorMap.get(id)?.name)
        .filter((n): n is string => Boolean(n)),
    };

    if (isInWindow) {
      activeMaintenances.push(summary);
    } else if (isUpcoming) {
      upcomingMaintenances.push(summary);
    }
  }

  // Build components with active incident impact override
  const builtComponents: PublicComponentSummary[] = componentsRows.map((comp) => {
    const monitor = comp.monitorId ? monitorMap.get(comp.monitorId) : undefined;
    let status: MonitorStatus = 'pending';
    if (monitor) {
      status = activeMaintMonitorIds.has(monitor.id)
        ? 'maintenance'
        : (monitor.status as MonitorStatus);
    } else if (comp.manualStatus) {
      status = comp.manualStatus as MonitorStatus;
    }

    // Apply open incident impact to affected component badges
    const activeImpact = activeImpactByComponent.get(comp.id);
    if (activeImpact) {
      if (activeImpact === 'critical' || activeImpact === 'major') {
        status = 'down';
      } else if (status === 'up' || status === 'pending') {
        status = 'degraded';
      }
    }

    let dailyBars: DailyStatBar[];
    if (uptimeDataSource === 'incidents_only') {
      const compCreatedIso = formatUtcDate(comp.createdAt || page.createdAt);
      const earliestMonitorIso = comp.monitorId
        ? earliestMonitorDateMap.get(comp.monitorId)
        : undefined;
      const earliestIncIso = earliestCompIncidentDate.get(comp.id);
      let baseStartIso = earliestMonitorIso ?? compCreatedIso;
      if (earliestIncIso && earliestIncIso < baseStartIso) {
        baseStartIso = earliestIncIso;
      }
      const effectiveStartDate = serviceStartedDate ?? baseStartIso;

      dailyBars = dates.map((date) => {
        const beforeStart = date < effectiveStartDate;
        const dayIncidents = beforeStart
          ? []
          : Array.from(incidentEntriesByCompDate.get(`${comp.id}:${date}`)?.values() || []);
        return buildIncidentsOnlyDailyBar({
          date,
          todayUtcIso,
          now,
          effectiveStartDate,
          dayIncidents,
        });
      });
    } else {
      dailyBars = dates.map((date) => {
        const beforeStart = Boolean(serviceStartedDate && date < serviceStartedDate);
        const stat =
          !beforeStart && comp.monitorId
            ? statsByMonitorDate.get(`${comp.monitorId}:${date}`)
            : undefined;
        const titles = beforeStart
          ? []
          : Array.from(incidentTitlesByCompDate.get(`${comp.id}:${date}`) || []);
        const dayIncidents = beforeStart
          ? []
          : Array.from(incidentEntriesByCompDate.get(`${comp.id}:${date}`)?.values() || []);

        if (!stat || stat.totalChecks === 0) {
          const assumedOperational = Boolean(
            serviceStartedDate && date >= serviceStartedDate && dayIncidents.length === 0,
          );
          return {
            date,
            totalChecks: 0,
            successfulChecks: 0,
            degradedChecks: 0,
            failedChecks: 0,
            downtimeSeconds: 0,
            uptimePercent: assumedOperational ? 100 : null,
            avgResponseTimeMs: null,
            p95ResponseTimeMs: null,
            incidentTitles: titles,
            incidents: dayIncidents,
          };
        }

        return {
          date,
          totalChecks: stat.totalChecks,
          successfulChecks: stat.successfulChecks,
          degradedChecks: stat.degradedChecks,
          failedChecks: stat.failedChecks,
          downtimeSeconds: stat.downtimeSeconds,
          uptimePercent: computeDayUptimePercent(stat.totalChecks, stat.failedChecks),
          avgResponseTimeMs: stat.avgResponseTimeMs,
          p95ResponseTimeMs: stat.p95ResponseTimeMs,
          incidentTitles: titles,
          incidents: dayIncidents,
        };
      });
    }

    return {
      id: comp.id,
      name: comp.name,
      description: comp.description,
      groupId: comp.groupId,
      monitorId: comp.monitorId,
      status,
      uptime90d: aggregateUptimeFromBars(dailyBars, serviceStartedDate),
      lastResponseTimeMs: monitor?.lastResponseTimeMs ?? null,
      dailyBars,
      sortOrder: comp.sortOrder,
    };
  });

  const groups: PublicComponentGroup[] = groupsRows.map((g) => {
    const comps = builtComponents.filter((c) => c.groupId === g.id);
    const mergedBars = mergeGroupDailyBars(dates, comps);
    return {
      id: g.id,
      name: g.name,
      description: g.description,
      collapsedByDefault: g.collapsedByDefault,
      sortOrder: g.sortOrder,
      status: worstStatus(comps.map((c) => c.status)),
      uptime90d: aggregateUptimeFromBars(mergedBars, serviceStartedDate),
      dailyBars: mergedBars,
      components: comps,
    };
  });

  const ungroupedComponents = builtComponents.filter((c) => !c.groupId);
  const items = buildUnifiedPublicItems(groups, ungroupedComponents);
  const allStatuses = builtComponents.map((c) => c.status);

  // Unified weighted overall uptime across all components (matches group math)
  const overallMergedBars = mergeGroupDailyBars(dates, builtComponents);
  const overallUptime90d = aggregateUptimeFromBars(overallMergedBars, serviceStartedDate);
  const activeIncidents = formattedIncidents.filter((i) => i.status !== 'resolved');
  const recentIncidents = formattedIncidents.filter(
    (i) => i.startedAt >= recentCutoffMs || i.status !== 'resolved',
  );
  const recentIds = new Set(recentIncidents.map((i) => i.id));
  const hasOlderHistory = olderHistoryCheck.some((i) => !recentIds.has(i.id));

  return {
    page: {
      id: page.id,
      name: page.name,
      slug: page.slug,
      customDomain: page.customDomain,
      description: page.description,
      logoUrl: page.logoUrl,
      logoLinkUrl: page.logoLinkUrl ?? null,
      faviconUrl: page.faviconUrl,
      brandColor: page.brandColor,
      theme: page.theme as PublicStatusPagePayload['page']['theme'],
      layoutStyle: page.layoutStyle === 'boxed' ? 'boxed' : 'free',
      allowThemeToggle: page.allowThemeToggle,
      uptimeDays,
      uptimeDecimals,
      uptimeDataSource,
      recentNoticesDays,
      historyDepth,
      serviceStartedDate,
      dateFormat: (page.dateFormat || 'MMMM DD, YYYY') as DateFormatOption,
      shortDateFormat: (page.shortDateFormat || 'MMM DD, YYYY') as ShortDateFormatOption,
      timeFormat: (page.timeFormat === '24h' ? '24h' : '12h') as TimeFormatOption,
      timezone: page.timezone || 'UTC',
      enableUpdates: page.enableUpdates ?? true,
      enabledUpdateChannels,
      language: page.language as PublicStatusPagePayload['page']['language'],
      showUptimePercentage: page.showUptimePercentage,
      footerText: page.footerText,
    },
    overallStatus: computeOverallStatus(
      allStatuses,
      activeMaintenances.length > 0,
      activeIncidents,
    ),
    overallUptime90d,
    groups,
    ungroupedComponents,
    items,
    activeIncidents,
    recentIncidents,
    hasOlderHistory,
    activeMaintenances,
    upcomingMaintenances,
    generatedAt: now,
  };
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function getDateRangeIso(startIso: string, endIso: string): string[] {
  if (!ISO_DATE_RE.test(startIso) || !ISO_DATE_RE.test(endIso) || startIso > endIso) {
    return [];
  }
  const startMs = Date.parse(`${startIso}T00:00:00.000Z`);
  const endMs = Date.parse(`${endIso}T00:00:00.000Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) {
    return [];
  }
  const maxDays = 100;
  const dates: string[] = [];
  for (let ms = startMs; ms <= endMs && dates.length < maxDays; ms += 86_400_000) {
    dates.push(new Date(ms).toISOString().slice(0, 10));
  }
  return dates;
}

export async function buildPublicIncidentHistory(
  slug: string,
  range?: { start?: string; end?: string },
  options?: { allowPrivate?: boolean },
): Promise<{
  incidents: PublicIncidentSummary[];
  maintenances: PublicMaintenanceSummary[];
  historyDepth: HistoryDepth;
  uptimeRange?: {
    startDate: string;
    endDate: string;
    overallUptime: number | null;
    groups: PublicComponentGroup[];
    ungroupedComponents: PublicComponentSummary[];
    items: PublicStatusPageItem[];
  };
} | null> {
  const [page] = await db
    .select()
    .from(statusPages)
    .where(eq(statusPages.slug, slug))
    .limit(1);

  if (!page || (!page.isPublic && !options?.allowPrivate)) {
    return null;
  }

  const historyDepth: HistoryDepth =
    page.historyDepth === '90' || page.historyDepth === '365' ? page.historyDepth : 'all';
  const now = Date.now();
  const cutoffMs =
    historyDepth === '90'
      ? now - 90 * 86_400_000
      : historyDepth === '365'
        ? now - 365 * 86_400_000
        : null;

  const [incidentRows, maintenanceRows, allComponents, allGroups] = await Promise.all([
    db
      .select()
      .from(incidents)
      .where(
        cutoffMs !== null
          ? and(eq(incidents.statusPageId, page.id), gte(incidents.startedAt, cutoffMs))
          : eq(incidents.statusPageId, page.id),
      )
      .orderBy(desc(incidents.startedAt)),
    db
      .select()
      .from(maintenances)
      .where(
        cutoffMs !== null
          ? and(eq(maintenances.statusPageId, page.id), gte(maintenances.scheduledStart, cutoffMs))
          : eq(maintenances.statusPageId, page.id),
      )
      .orderBy(desc(maintenances.scheduledStart)),
    db
      .select()
      .from(statusPageComponents)
      .where(eq(statusPageComponents.statusPageId, page.id)),
    db.select().from(componentGroups).where(eq(componentGroups.statusPageId, page.id)),
  ]);

  const incidentIds = incidentRows.map((i) => i.id);
  const maintIds = maintenanceRows.map((m) => m.id);
  const [updateRows, incCompRows, maintMonitorLinks, allMonitors] = await Promise.all([
    incidentIds.length > 0
      ? db
          .select()
          .from(incidentUpdates)
          .where(inArray(incidentUpdates.incidentId, incidentIds))
          .orderBy(desc(incidentUpdates.createdAt), sql`rowid DESC`)
      : Promise.resolve([]),
    incidentIds.length > 0
      ? db
          .select()
          .from(incidentComponents)
          .where(inArray(incidentComponents.incidentId, incidentIds))
      : Promise.resolve([]),
    maintIds.length > 0
      ? db
          .select()
          .from(maintenanceMonitors)
          .where(inArray(maintenanceMonitors.maintenanceId, maintIds))
      : Promise.resolve([]),
    maintIds.length > 0
      ? db.select({ id: monitors.id, name: monitors.name }).from(monitors)
      : Promise.resolve([]),
  ]);

  const compMap = new Map(allComponents.map((c) => [c.id, c]));
  const groupNameMap = new Map(allGroups.map((g) => [g.id, g.name]));
  const monitorNameMap = new Map(allMonitors.map((m) => [m.id, m.name]));

  const formatted: PublicIncidentSummary[] = incidentRows.map((inc) => ({
    id: inc.id,
    title: inc.title,
    status: inc.status as PublicIncidentSummary['status'],
    impact: inc.impact as PublicIncidentSummary['impact'],
    isAuto: inc.isAuto,
    startedAt: inc.startedAt,
    resolvedAt: inc.resolvedAt,
    downtimeSeconds: inc.downtimeSeconds,
    affectedComponents: incCompRows
      .filter((ic) => ic.incidentId === inc.id)
      .map((ic) => {
        const comp = compMap.get(ic.componentId);
        return comp
          ? {
              id: comp.id,
              name: comp.name,
              groupName: comp.groupId ? (groupNameMap.get(comp.groupId) ?? null) : null,
            }
          : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null),
    updates: updateRows
      .filter((u) => u.incidentId === inc.id)
      .map((u) => ({
        id: u.id,
        status: u.status as PublicIncidentSummary['status'],
        message: u.message,
        createdAt: u.createdAt,
      })),
  }));

  const formattedMaintenances: PublicMaintenanceSummary[] = maintenanceRows.map((m) => {
    const computedStatus: PublicMaintenanceSummary['status'] =
      m.status === 'completed' || m.scheduledEnd < now
        ? 'completed'
        : m.status === 'in_progress' || (m.scheduledStart <= now && m.scheduledEnd >= now)
          ? 'in_progress'
          : 'scheduled';
    const affectedMonitorNames = maintMonitorLinks
      .filter((mm) => mm.maintenanceId === m.id)
      .map((mm) => monitorNameMap.get(mm.monitorId))
      .filter((n): n is string => Boolean(n));
    return {
      id: m.id,
      title: m.title,
      description: m.description,
      status: computedStatus,
      scheduledStart: m.scheduledStart,
      scheduledEnd: m.scheduledEnd,
      affectedMonitorNames,
    };
  });

  // Optional 3-month (or custom) date-range uptime bars for paginated History view
  let uptimeRange:
    | {
        startDate: string;
        endDate: string;
        overallUptime: number | null;
        groups: PublicComponentGroup[];
        ungroupedComponents: PublicComponentSummary[];
        items: PublicStatusPageItem[];
      }
    | undefined;

  const rangeDates =
    range?.start && range?.end ? getDateRangeIso(range.start, range.end) : [];

  if (rangeDates.length > 0) {
    const rangeStartIso = rangeDates[0];
    const rangeEndIso = rangeDates[rangeDates.length - 1];
    const todayUtcIso = formatUtcDate(now);
    const serviceStartedDate = page.serviceStartedDate || null;
    const uptimeDataSource: UptimeDataSource =
      page.uptimeDataSource === 'incidents_only' ? 'incidents_only' : 'monitor_checks';

    const rangeMonitorIds = Array.from(
      new Set(allComponents.map((c) => c.monitorId).filter((id): id is string => Boolean(id))),
    );

    const [rangeMonitorRows, rangeDailyRows, rangeEarliestMonitorDates] = await Promise.all([
      rangeMonitorIds.length > 0
        ? db.select().from(monitors).where(inArray(monitors.id, rangeMonitorIds))
        : Promise.resolve([]),
      rangeMonitorIds.length > 0 && uptimeDataSource === 'monitor_checks'
        ? db
            .select()
            .from(monitorDailyStats)
            .where(
              and(
                inArray(monitorDailyStats.monitorId, rangeMonitorIds),
                gte(monitorDailyStats.date, rangeStartIso),
                lte(monitorDailyStats.date, rangeEndIso),
              ),
            )
        : Promise.resolve([]),
      uptimeDataSource === 'incidents_only' && !serviceStartedDate
        ? fetchEarliestMonitorDates(rangeMonitorIds)
        : Promise.resolve(new Map<string, string>()),
    ]);

    const rangeMonitorMap = new Map(rangeMonitorRows.map((m) => [m.id, m]));
    const rangeStatsMap = new Map<string, (typeof rangeDailyRows)[number]>();
    for (const row of rangeDailyRows) {
      rangeStatsMap.set(`${row.monitorId}:${row.date}`, row);
    }

    // Index incidents in this range by component + date
    const rangeIncTitles = new Map<string, Set<string>>();
    const rangeIncEntries = new Map<string, Map<string, DailyIncidentEntry>>();
    const rangeEarliestIncDate = new Map<string, string>();
    const rangeStartMs = Date.parse(`${rangeStartIso}T00:00:00.000Z`);
    const rangeEndMs = Date.parse(`${rangeEndIso}T23:59:59.999Z`);

    for (const inc of formatted) {
      const linkedIds = inc.affectedComponents.map((c) => c.id);
      const targetCompIds = linkedIds.length > 0 ? linkedIds : allComponents.map((c) => c.id);
      const incStartIso = formatUtcDate(inc.startedAt);
      for (const cid of targetCompIds) {
        const prevMin = rangeEarliestIncDate.get(cid);
        if (!prevMin || incStartIso < prevMin) {
          rangeEarliestIncDate.set(cid, incStartIso);
        }
      }

      const endMs = inc.resolvedAt ?? now;
      if (endMs < rangeStartMs || inc.startedAt > rangeEndMs) continue;
      const startDayMs = Date.UTC(
        new Date(Math.max(inc.startedAt, rangeStartMs)).getUTCFullYear(),
        new Date(Math.max(inc.startedAt, rangeStartMs)).getUTCMonth(),
        new Date(Math.max(inc.startedAt, rangeStartMs)).getUTCDate(),
      );
      const endDayMs = Date.UTC(
        new Date(Math.min(endMs, rangeEndMs)).getUTCFullYear(),
        new Date(Math.min(endMs, rangeEndMs)).getUTCMonth(),
        new Date(Math.min(endMs, rangeEndMs)).getUTCDate(),
      );
      for (let dMs = startDayMs; dMs <= endDayMs; dMs += 86_400_000) {
        const dIso = formatUtcDate(dMs);
        for (const cid of targetCompIds) {
          const compObj = compMap.get(cid);
          const key = `${cid}:${dIso}`;
          const tSet = rangeIncTitles.get(key) ?? new Set<string>();
          tSet.add(inc.title);
          rangeIncTitles.set(key, tSet);

          const eMap = rangeIncEntries.get(key) ?? new Map<string, DailyIncidentEntry>();
          const prevEntry = eMap.get(inc.id);
          if (!prevEntry) {
            eMap.set(inc.id, {
              id: inc.id,
              title: inc.title,
              status: inc.status,
              impact: inc.impact,
              startedAt: inc.startedAt,
              resolvedAt: inc.resolvedAt,
              downtimeSeconds: inc.downtimeSeconds,
              componentNames: compObj ? [compObj.name] : [],
            });
          } else if (compObj && !prevEntry.componentNames?.includes(compObj.name)) {
            prevEntry.componentNames = [...(prevEntry.componentNames ?? []), compObj.name];
          }
          rangeIncEntries.set(key, eMap);
        }
      }
    }

    const sortedComponents = [...allComponents].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt,
    );
    const sortedGroups = [...allGroups].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt,
    );

    const rangeBuiltComps: PublicComponentSummary[] = sortedComponents.map((comp) => {
      const monitor = comp.monitorId ? rangeMonitorMap.get(comp.monitorId) : undefined;
      const status: MonitorStatus =
        (comp.manualStatus as MonitorStatus | null) ||
        (monitor?.status as MonitorStatus | undefined) ||
        'pending';

      let dailyBars: DailyStatBar[];
      if (uptimeDataSource === 'incidents_only') {
        const compCreatedIso = formatUtcDate(comp.createdAt || page.createdAt);
        const earliestMonitorIso = comp.monitorId
          ? rangeEarliestMonitorDates.get(comp.monitorId)
          : undefined;
        const earliestIncIso = rangeEarliestIncDate.get(comp.id);
        let baseStartIso = earliestMonitorIso ?? compCreatedIso;
        if (earliestIncIso && earliestIncIso < baseStartIso) {
          baseStartIso = earliestIncIso;
        }
        const effectiveStartDate = serviceStartedDate ?? baseStartIso;

        dailyBars = rangeDates.map((date) => {
          const beforeStart = date < effectiveStartDate;
          const isFuture = date > todayUtcIso;
          const dayIncidents =
            beforeStart || isFuture
              ? []
              : Array.from(rangeIncEntries.get(`${comp.id}:${date}`)?.values() || []);
          return buildIncidentsOnlyDailyBar({
            date,
            todayUtcIso,
            now,
            effectiveStartDate,
            dayIncidents,
          });
        });
      } else {
        dailyBars = rangeDates.map((date) => {
          const beforeStart = Boolean(serviceStartedDate && date < serviceStartedDate);
          const isFuture = date > todayUtcIso;
          const stat =
            !beforeStart && !isFuture && comp.monitorId
              ? rangeStatsMap.get(`${comp.monitorId}:${date}`)
              : undefined;
          const titles =
            beforeStart || isFuture
              ? []
              : Array.from(rangeIncTitles.get(`${comp.id}:${date}`) || []);
          const dayIncidents =
            beforeStart || isFuture
              ? []
              : Array.from(rangeIncEntries.get(`${comp.id}:${date}`)?.values() || []);

          if (!stat || stat.totalChecks === 0) {
            const assumedOperational = Boolean(
              serviceStartedDate &&
                date >= serviceStartedDate &&
                date <= todayUtcIso &&
                dayIncidents.length === 0,
            );
            return {
              date,
              totalChecks: 0,
              successfulChecks: 0,
              degradedChecks: 0,
              failedChecks: 0,
              downtimeSeconds: 0,
              uptimePercent: assumedOperational ? 100 : null,
              avgResponseTimeMs: null,
              p95ResponseTimeMs: null,
              incidentTitles: titles,
              incidents: dayIncidents,
            };
          }

          return {
            date,
            totalChecks: stat.totalChecks,
            successfulChecks: stat.successfulChecks,
            degradedChecks: stat.degradedChecks,
            failedChecks: stat.failedChecks,
            downtimeSeconds: stat.downtimeSeconds,
            uptimePercent: computeDayUptimePercent(stat.totalChecks, stat.failedChecks),
            avgResponseTimeMs: stat.avgResponseTimeMs,
            p95ResponseTimeMs: stat.p95ResponseTimeMs,
            incidentTitles: titles,
            incidents: dayIncidents,
          };
        });
      }

      const nonFutureBars = dailyBars.filter((b) => b.date <= todayUtcIso);
      return {
        id: comp.id,
        name: comp.name,
        description: comp.description,
        groupId: comp.groupId,
        monitorId: comp.monitorId,
        status,
        uptime90d: aggregateUptimeFromBars(nonFutureBars, serviceStartedDate),
        lastResponseTimeMs: monitor?.lastResponseTimeMs ?? null,
        dailyBars,
        sortOrder: comp.sortOrder,
      };
    });

    const rangeGroups: PublicComponentGroup[] = sortedGroups.map((g) => {
      const comps = rangeBuiltComps.filter((c) => c.groupId === g.id);
      const mergedBars = mergeGroupDailyBars(rangeDates, comps);
      const nonFutureMerged = mergedBars.filter((b) => b.date <= todayUtcIso);
      return {
        id: g.id,
        name: g.name,
        description: g.description,
        collapsedByDefault: true,
        sortOrder: g.sortOrder,
        status: worstStatus(comps.map((c) => c.status)),
        uptime90d: aggregateUptimeFromBars(nonFutureMerged, serviceStartedDate),
        dailyBars: mergedBars,
        components: comps,
      };
    });

    const rangeUngrouped = rangeBuiltComps.filter((c) => !c.groupId);
    const rangeItems = buildUnifiedPublicItems(rangeGroups, rangeUngrouped);
    const overallRangeBars = mergeGroupDailyBars(rangeDates, rangeBuiltComps).filter(
      (b) => b.date <= todayUtcIso,
    );

    uptimeRange = {
      startDate: rangeStartIso,
      endDate: rangeEndIso,
      overallUptime: aggregateUptimeFromBars(overallRangeBars, serviceStartedDate),
      groups: rangeGroups,
      ungroupedComponents: rangeUngrouped,
      items: rangeItems,
    };
  }

  return {
    incidents: formatted,
    maintenances: formattedMaintenances,
    historyDepth,
    ...(uptimeRange ? { uptimeRange } : {}),
  };
}
