import { Router } from 'express';
import { gte, ne } from 'drizzle-orm';
import { db } from '../db/index.js';
import { incidents, monitorChecks, monitorDailyStats, monitors, settings } from '../db/schema.js';
import { decryptSecret, timingSafeStringEqual } from '../lib/crypto.js';
import {
  aggregateUptimeFromBars,
  computeDayUptimePercent,
  getLast90Dates,
} from '../services/status-calculator.js';

export const metricsRouter = Router();

function escapeLabel(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
}

function statusToCode(status: string): number {
  switch (status) {
    case 'up':
      return 1;
    case 'degraded':
      return 2;
    case 'maintenance':
      return 3;
    case 'down':
      return 0;
    default:
      return -1;
  }
}

function extractRequestToken(req: import('express').Request): string | null {
  const auth = req.headers.authorization;
  if (auth) {
    if (auth.startsWith('Bearer ')) {
      return auth.slice(7).trim();
    }
    if (auth.startsWith('Basic ')) {
      try {
        const decoded = Buffer.from(auth.slice(6).trim(), 'base64').toString('utf8');
        const idx = decoded.indexOf(':');
        if (idx >= 0) {
          const password = decoded.slice(idx + 1);
          const username = decoded.slice(0, idx);
          return password || username;
        }
      } catch {
        return null;
      }
    }
  }

  const headerKey = req.headers['x-api-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) {
    return headerKey.trim();
  }

  if (typeof req.query.token === 'string' && req.query.token.trim()) {
    return req.query.token.trim();
  }

  return null;
}

metricsRouter.get('/', async (req, res) => {
  const settingRows = await db.select().from(settings);
  const settingMap = new Map(settingRows.map((r) => [r.key, r]));

  const enabled = settingMap.get('prometheusEnabled')?.value === 'true';
  if (!enabled) {
    res.status(404).type('text/plain').send('Prometheus metrics endpoint is disabled.\n');
    return;
  }

  const tokenRow = settingMap.get('prometheusToken');
  if (!tokenRow?.value) {
    res.status(401).setHeader('WWW-Authenticate', 'Basic realm="StatusDeck Metrics"').send('Metrics token not configured.\n');
    return;
  }

  let expectedToken = '';
  try {
    expectedToken = tokenRow.encrypted ? decryptSecret(tokenRow.value) : tokenRow.value;
  } catch {
    res.status(500).type('text/plain').send('Failed to decrypt metrics token.\n');
    return;
  }

  const provided = extractRequestToken(req);
  if (!provided || !expectedToken || !timingSafeStringEqual(provided, expectedToken)) {
    res
      .status(401)
      .setHeader('WWW-Authenticate', 'Basic realm="StatusDeck Metrics"')
      .type('text/plain')
      .send('Unauthorized\n');
    return;
  }

  const dates = getLast90Dates();
  const startDate = dates[0];
  const todayStr = dates[dates.length - 1];
  const since24h = Date.now() - 86_400_000;

  const [allMonitors, dailyRows, recentChecks, activeIncidents] = await Promise.all([
    db.select().from(monitors),
    db.select().from(monitorDailyStats).where(gte(monitorDailyStats.date, startDate)),
    db
      .select({ monitorId: monitorChecks.monitorId, status: monitorChecks.status })
      .from(monitorChecks)
      .where(gte(monitorChecks.checkedAt, since24h)),
    db.select({ id: incidents.id }).from(incidents).where(ne(incidents.status, 'resolved')),
  ]);

  const dailyByMonitor = new Map<string, Array<typeof monitorDailyStats.$inferSelect>>();
  for (const r of dailyRows) {
    const arr = dailyByMonitor.get(r.monitorId) || [];
    arr.push(r);
    dailyByMonitor.set(r.monitorId, arr);
  }

  const checks24ByMonitor = new Map<string, { total: number; up: number }>();
  for (const c of recentChecks) {
    const entry = checks24ByMonitor.get(c.monitorId) || { total: 0, up: 0 };
    entry.total += 1;
    if (c.status !== 'down') entry.up += 1;
    checks24ByMonitor.set(c.monitorId, entry);
  }

  const lines: string[] = [];

  lines.push('# HELP statusdeck_monitors_total Total number of configured monitors.');
  lines.push('# TYPE statusdeck_monitors_total gauge');
  lines.push(`statusdeck_monitors_total ${allMonitors.length}`);

  lines.push('# HELP statusdeck_incidents_active Number of currently unresolved incidents.');
  lines.push('# TYPE statusdeck_incidents_active gauge');
  lines.push(`statusdeck_incidents_active ${activeIncidents.length}`);

  lines.push(
    '# HELP statusdeck_monitor_status Current monitor status (1=up, 2=degraded, 3=maintenance, 0=down, -1=pending).',
  );
  lines.push('# TYPE statusdeck_monitor_status gauge');

  const upLines: string[] = [
    '# HELP statusdeck_monitor_up Binary availability indicator (1=healthy/degraded/maintenance, 0=down/pending).',
    '# TYPE statusdeck_monitor_up gauge',
  ];
  const pausedLines: string[] = [
    '# HELP statusdeck_monitor_paused Whether the monitor is paused (1=paused, 0=active).',
    '# TYPE statusdeck_monitor_paused gauge',
  ];
  const latencyLines: string[] = [
    '# HELP statusdeck_monitor_response_time_ms Last recorded monitor response time in milliseconds.',
    '# TYPE statusdeck_monitor_response_time_ms gauge',
  ];
  const uptime24Lines: string[] = [
    '# HELP statusdeck_monitor_uptime_24h_percent Monitor uptime percentage over the last 24 hours.',
    '# TYPE statusdeck_monitor_uptime_24h_percent gauge',
  ];
  const uptime90Lines: string[] = [
    '# HELP statusdeck_monitor_uptime_90d_percent Monitor uptime percentage over the last 90 days.',
    '# TYPE statusdeck_monitor_uptime_90d_percent gauge',
  ];
  const tlsLines: string[] = [
    '# HELP statusdeck_monitor_tls_days_remaining Remaining days until TLS certificate expiration.',
    '# TYPE statusdeck_monitor_tls_days_remaining gauge',
  ];

  const now = Date.now();
  for (const m of allMonitors) {
    const labels = `monitor_id="${escapeLabel(m.id)}",monitor_name="${escapeLabel(m.name)}",monitor_type="${escapeLabel(m.type)}"`;
    lines.push(`statusdeck_monitor_status{${labels}} ${statusToCode(m.status)}`);

    const isUp = m.status === 'up' || m.status === 'degraded' || m.status === 'maintenance' ? 1 : 0;
    upLines.push(`statusdeck_monitor_up{${labels}} ${isUp}`);
    pausedLines.push(`statusdeck_monitor_paused{${labels}} ${m.paused ? 1 : 0}`);

    if (m.lastResponseTimeMs !== null) {
      latencyLines.push(`statusdeck_monitor_response_time_ms{${labels}} ${m.lastResponseTimeMs}`);
    }

    const c24 = checks24ByMonitor.get(m.id);
    if (c24 && c24.total > 0) {
      const pct24 = Number(((c24.up / c24.total) * 100).toFixed(4));
      uptime24Lines.push(`statusdeck_monitor_uptime_24h_percent{${labels}} ${pct24}`);
    }

    const stats = dailyByMonitor.get(m.id) || [];
    if (stats.length > 0) {
      const bars = stats.map((s) => ({
        date: s.date,
        totalChecks: s.totalChecks,
        successfulChecks: s.successfulChecks,
        degradedChecks: s.degradedChecks,
        failedChecks: s.failedChecks,
        downtimeSeconds: s.downtimeSeconds,
        uptimePercent: computeDayUptimePercent(
          s.totalChecks,
          s.failedChecks,
          s.downtimeSeconds,
          s.date === todayStr,
        ),
        avgResponseTimeMs: s.avgResponseTimeMs,
        p95ResponseTimeMs: s.p95ResponseTimeMs,
        incidentTitles: [],
      }));
      const pct90 = aggregateUptimeFromBars(bars);
      if (pct90 !== null) {
        uptime90Lines.push(`statusdeck_monitor_uptime_90d_percent{${labels}} ${pct90}`);
      }
    }

    if (m.tlsExpiresAt !== null) {
      const daysRemaining = Math.floor((m.tlsExpiresAt - now) / 86_400_000);
      tlsLines.push(`statusdeck_monitor_tls_days_remaining{${labels}} ${daysRemaining}`);
    }
  }

  const output = [
    ...lines,
    ...upLines,
    ...pausedLines,
    ...latencyLines,
    ...uptime24Lines,
    ...uptime90Lines,
    ...(tlsLines.length > 2 ? tlsLines : []),
    '',
  ].join('\n');

  res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(output);
});
