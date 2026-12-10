import { Router } from 'express';
import { and, eq, gte } from 'drizzle-orm';
import { db } from '../db/index.js';
import {
  incidents,
  monitorChecks,
  monitorDailyStats,
  monitors,
} from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';

export const analyticsRouter = Router();
analyticsRouter.use(requireAuth);

function rangeToDays(range: string): number {
  switch (range) {
    case '24h':
      return 1;
    case '7d':
      return 7;
    case '30d':
      return 30;
    case '90d':
    default:
      return 90;
  }
}

analyticsRouter.get('/overview', async (req, res) => {
  const range = String(req.query.range || '30d');
  const monitorId = req.query.monitorId ? String(req.query.monitorId) : null;
  const days = rangeToDays(range);
  const now = Date.now();
  const sinceMs = now - days * 86_400_000;
  const startDate = new Date(sinceMs).toISOString().slice(0, 10);

  const [allMonitors, dailyRows, recentIncidents] = await Promise.all([
    db.select().from(monitors),
    monitorId
      ? db
          .select()
          .from(monitorDailyStats)
          .where(
            and(
              eq(monitorDailyStats.monitorId, monitorId),
              gte(monitorDailyStats.date, startDate),
            ),
          )
      : db.select().from(monitorDailyStats).where(gte(monitorDailyStats.date, startDate)),
    db.select().from(incidents).where(gte(incidents.startedAt, sinceMs)),
  ]);

  let series: Array<{
    label: string;
    avgMs: number | null;
    p95Ms: number | null;
    uptimePercent: number | null;
  }> = [];

  if (range === '24h') {
    const checkRows = monitorId
      ? await db
          .select()
          .from(monitorChecks)
          .where(and(eq(monitorChecks.monitorId, monitorId), gte(monitorChecks.checkedAt, sinceMs)))
      : await db.select().from(monitorChecks).where(gte(monitorChecks.checkedAt, sinceMs));

    const hourly = new Map<string, { times: number[]; total: number; ok: number }>();
    for (let i = 23; i >= 0; i--) {
      const d = new Date(now - i * 3_600_000);
      const label = `${String(d.getUTCHours()).padStart(2, '0')}:00`;
      hourly.set(label, { times: [], total: 0, ok: 0 });
    }

    for (const c of checkRows) {
      const d = new Date(c.checkedAt);
      const label = `${String(d.getUTCHours()).padStart(2, '0')}:00`;
      const bucket = hourly.get(label);
      if (!bucket) continue;
      bucket.total += 1;
      if (c.status !== 'down') bucket.ok += 1;
      if (c.responseTimeMs !== null) bucket.times.push(c.responseTimeMs);
    }

    series = Array.from(hourly.entries()).map(([label, b]) => {
      const sorted = [...b.times].sort((a, c) => a - c);
      const avgMs =
        sorted.length > 0
          ? Math.round(sorted.reduce((sum, x) => sum + x, 0) / sorted.length)
          : null;
      const p95Ms =
        sorted.length > 0
          ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]
          : null;
      const uptimePercent =
        b.total > 0 ? Number(((b.ok / b.total) * 100).toFixed(2)) : null;
      return { label, avgMs, p95Ms, uptimePercent };
    });
  } else {
    const byDate = new Map<
      string,
      { avgSum: number; p95Max: number; count: number; totalChecks: number; okChecks: number }
    >();

    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now - i * 86_400_000).toISOString().slice(0, 10);
      byDate.set(d, { avgSum: 0, p95Max: 0, count: 0, totalChecks: 0, okChecks: 0 });
    }

    for (const r of dailyRows) {
      const entry = byDate.get(r.date);
      if (!entry) continue;
      entry.avgSum += r.avgResponseTimeMs;
      entry.p95Max = Math.max(entry.p95Max, r.p95ResponseTimeMs);
      entry.count += 1;
      entry.totalChecks += r.totalChecks;
      entry.okChecks += r.successfulChecks;
    }

    series = Array.from(byDate.entries()).map(([date, b]) => ({
      label: date.slice(5),
      avgMs: b.count > 0 && b.totalChecks > 0 ? Math.round(b.avgSum / b.count) : null,
      p95Ms: b.count > 0 && b.totalChecks > 0 ? b.p95Max : null,
      uptimePercent:
        b.totalChecks > 0 ? Number(((b.okChecks / b.totalChecks) * 100).toFixed(2)) : null,
    }));
  }

  // SLA summary
  let totalChecks = 0;
  let totalSuccess = 0;
  let totalDowntimeSeconds = 0;
  let avgAccumulator = 0;
  let avgRows = 0;
  let maxP95 = 0;

  const downtimeByMonitor = new Map<string, { downtimeSeconds: number; failedChecks: number; totalChecks: number }>();

  for (const r of dailyRows) {
    totalChecks += r.totalChecks;
    totalSuccess += r.successfulChecks;
    totalDowntimeSeconds += r.downtimeSeconds;
    if (r.totalChecks > 0) {
      avgAccumulator += r.avgResponseTimeMs;
      avgRows += 1;
      maxP95 = Math.max(maxP95, r.p95ResponseTimeMs);
    }
    const existing = downtimeByMonitor.get(r.monitorId) || {
      downtimeSeconds: 0,
      failedChecks: 0,
      totalChecks: 0,
    };
    existing.downtimeSeconds += r.downtimeSeconds;
    existing.failedChecks += r.failedChecks;
    existing.totalChecks += r.totalChecks;
    downtimeByMonitor.set(r.monitorId, existing);
  }

  const monitorMap = new Map(allMonitors.map((m) => [m.id, m]));
  const downtimeLeaders = Array.from(downtimeByMonitor.entries())
    .map(([id, stats]) => {
      const mon = monitorMap.get(id);
      return {
        monitorId: id,
        name: mon?.name ?? 'Unknown Monitor',
        type: mon?.type ?? 'http',
        status: mon?.status ?? 'pending',
        downtimeSeconds: stats.downtimeSeconds,
        failedChecks: stats.failedChecks,
        uptimePercent:
          stats.totalChecks > 0
            ? Number((((stats.totalChecks - stats.failedChecks) / stats.totalChecks) * 100).toFixed(2))
            : null,
      };
    })
    .filter((x) => x.downtimeSeconds > 0 || x.failedChecks > 0)
    .sort((a, b) => b.downtimeSeconds - a.downtimeSeconds)
    .slice(0, 10);

  res.json({
    range,
    summary: {
      overallSla:
        totalChecks > 0 ? Number(((totalSuccess / totalChecks) * 100).toFixed(3)) : null,
      avgResponseTimeMs: avgRows > 0 ? Math.round(avgAccumulator / avgRows) : null,
      p95ResponseTimeMs: avgRows > 0 ? maxP95 : null,
      totalChecks,
      totalDowntimeSeconds,
      incidentCount: recentIncidents.length,
    },
    series,
    downtimeLeaders,
  });
});
