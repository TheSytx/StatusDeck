import { Router } from 'express';
import { and, eq, gte } from 'drizzle-orm';
import { db } from '../db/index.js';
import { monitorChecks, monitorDailyStats, monitors } from '../db/schema.js';
import {
  monitorStatusLabel,
  parseBadgeSize,
  parseBadgeTheme,
  renderEmbedFooterBadgeHtml,
  renderPillSvgBadge,
  statusColor,
  statusPageStatusLabel,
  uptimeColor,
} from '../lib/svg-badge.js';
import {
  aggregateUptimeFromBars,
  buildPublicStatusPagePayload,
  computeDayUptimePercent,
  getLast90Dates,
} from '../services/status-calculator.js';

export const badgesRouter = Router();
export const embedBadgeRouter = Router();

function sendSvg(res: import('express').Response, svg: string): void {
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=30');
  res.send(svg);
}

function prefixOptionalLabel(rawLabel: unknown, valueText: string): string {
  const custom = typeof rawLabel === 'string' ? rawLabel.trim().slice(0, 40) : '';
  return custom ? `${custom} · ${valueText}` : valueText;
}

// ─── Embeddable Clickable HTML Footer Badge (iframe) ─────────────────────────

embedBadgeRouter.get('/s/:slug/embed/badge', async (req, res) => {
  // Allow external websites to embed ONLY this /embed/ endpoint in an iframe
  res.removeHeader('X-Frame-Options');
  res.setHeader('Content-Security-Policy', 'frame-ancestors *');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=30');

  const theme = parseBadgeTheme(req.query.theme);
  const size = parseBadgeSize(req.query.size);
  const target = req.query.target === 'self' ? 'self' : 'blank';
  const metric = req.query.metric === 'uptime' ? 'uptime' : 'status';

  const payload = await buildPublicStatusPagePayload(req.params.slug);
  if (!payload) {
    res.status(404).send(
      renderEmbedFooterBadgeHtml({
        text: 'Status page not found',
        dotColor: '#71717a',
        href: '#',
        theme,
        size,
        target,
        title: 'StatusDeck',
      }),
    );
    return;
  }

  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const pageUrl = payload.page.customDomain
    ? `https://${payload.page.customDomain}`
    : `${proto}://${host}/s/${payload.page.slug}`;

  let text: string;
  let dotColor: string;

  if (metric === 'uptime') {
    const pct = payload.overallUptime90d;
    text = pct !== null ? `${pct.toFixed(payload.page.uptimeDecimals)}% uptime` : 'Pending';
    dotColor = uptimeColor(pct);
  } else {
    text = statusPageStatusLabel(payload.overallStatus);
    dotColor = statusColor(payload.overallStatus);
  }

  res.send(
    renderEmbedFooterBadgeHtml({
      text,
      dotColor,
      href: pageUrl,
      theme,
      size,
      target,
      title: `${payload.page.name} — ${text}`,
    }),
  );
});

// ─── Public Status Page Modern Pill SVG Badges ───────────────────────────────

badgesRouter.get('/:slug/badge/status.svg', async (req, res) => {
  const theme = parseBadgeTheme(req.query.theme);
  const size = parseBadgeSize(req.query.size);
  const payload = await buildPublicStatusPagePayload(req.params.slug);

  if (!payload) {
    sendSvg(
      res.status(404),
      renderPillSvgBadge({
        text: 'Status page not found',
        dotColor: '#71717a',
        theme,
        size,
      }),
    );
    return;
  }

  const baseText = statusPageStatusLabel(payload.overallStatus);
  const text = prefixOptionalLabel(req.query.label, baseText);
  sendSvg(
    res,
    renderPillSvgBadge({
      text,
      dotColor: statusColor(payload.overallStatus),
      theme,
      size,
    }),
  );
});

badgesRouter.get('/:slug/badge/uptime.svg', async (req, res) => {
  const theme = parseBadgeTheme(req.query.theme);
  const size = parseBadgeSize(req.query.size);
  const payload = await buildPublicStatusPagePayload(req.params.slug);

  if (!payload) {
    sendSvg(
      res.status(404),
      renderPillSvgBadge({
        text: 'Status page not found',
        dotColor: '#71717a',
        theme,
        size,
      }),
    );
    return;
  }

  const pct = payload.overallUptime90d;
  const baseText = pct !== null ? `${pct.toFixed(payload.page.uptimeDecimals)}% uptime` : 'Pending';
  const text = prefixOptionalLabel(req.query.label, baseText);

  sendSvg(
    res,
    renderPillSvgBadge({
      text,
      dotColor: uptimeColor(pct),
      theme,
      size,
    }),
  );
});

// ─── Individual Monitor Modern Pill SVG Badges ───────────────────────────────

badgesRouter.get('/monitors/:id/badge/status.svg', async (req, res) => {
  const theme = parseBadgeTheme(req.query.theme);
  const size = parseBadgeSize(req.query.size);
  const [monitor] = await db
    .select()
    .from(monitors)
    .where(eq(monitors.id, req.params.id))
    .limit(1);

  if (!monitor) {
    sendSvg(
      res.status(404),
      renderPillSvgBadge({
        text: 'Monitor not found',
        dotColor: '#71717a',
        theme,
        size,
      }),
    );
    return;
  }

  const effective = monitor.paused ? 'paused' : monitor.status;
  const text = prefixOptionalLabel(req.query.label, monitorStatusLabel(effective));
  sendSvg(
    res,
    renderPillSvgBadge({
      text,
      dotColor: statusColor(effective),
      theme,
      size,
    }),
  );
});

badgesRouter.get('/monitors/:id/badge/uptime.svg', async (req, res) => {
  const theme = parseBadgeTheme(req.query.theme);
  const size = parseBadgeSize(req.query.size);
  const [monitor] = await db
    .select()
    .from(monitors)
    .where(eq(monitors.id, req.params.id))
    .limit(1);

  if (!monitor) {
    sendSvg(
      res.status(404),
      renderPillSvgBadge({
        text: 'Monitor not found',
        dotColor: '#71717a',
        theme,
        size,
      }),
    );
    return;
  }

  const windowParam = String(req.query.window || req.query.days || '90d').toLowerCase();
  let pct: number | null = null;
  let suffix = '90d uptime';

  if (windowParam === '24h' || windowParam === '1' || windowParam === '1d') {
    suffix = '24h uptime';
    const since = Date.now() - 86_400_000;
    const rows = await db
      .select({ status: monitorChecks.status })
      .from(monitorChecks)
      .where(and(eq(monitorChecks.monitorId, monitor.id), gte(monitorChecks.checkedAt, since)));
    if (rows.length > 0) {
      const upCount = rows.filter((r) => r.status !== 'down').length;
      pct = Number(((upCount / rows.length) * 100).toFixed(2));
    }
  } else {
    const daysCount =
      windowParam === '30' || windowParam === '30d'
        ? 30
        : windowParam === '60' || windowParam === '60d'
          ? 60
          : 90;
    suffix = `${daysCount}d uptime`;
    const allDates = getLast90Dates();
    const dates = allDates.slice(-daysCount);
    const startDate = dates[0];
    const todayStr = dates[dates.length - 1];
    const rows = await db
      .select()
      .from(monitorDailyStats)
      .where(and(eq(monitorDailyStats.monitorId, monitor.id), gte(monitorDailyStats.date, startDate)));

    const bars = rows.map((s) => ({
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
    pct = aggregateUptimeFromBars(bars);
  }

  const baseText = pct !== null ? `${pct.toFixed(2)}% ${suffix}` : 'Pending';
  const text = prefixOptionalLabel(req.query.label, baseText);

  sendSvg(
    res,
    renderPillSvgBadge({
      text,
      dotColor: uptimeColor(pct),
      theme,
      size,
    }),
  );
});

badgesRouter.get('/monitors/:id/badge/latency.svg', async (req, res) => {
  const theme = parseBadgeTheme(req.query.theme);
  const size = parseBadgeSize(req.query.size);
  const [monitor] = await db
    .select()
    .from(monitors)
    .where(eq(monitors.id, req.params.id))
    .limit(1);

  if (!monitor) {
    sendSvg(
      res.status(404),
      renderPillSvgBadge({
        text: 'Monitor not found',
        dotColor: '#71717a',
        theme,
        size,
      }),
    );
    return;
  }

  const ms = monitor.lastResponseTimeMs;
  const baseText = ms !== null ? `${ms} ms` : 'Pending';
  const text = prefixOptionalLabel(req.query.label, baseText);
  let color = '#71717a';
  if (ms !== null) {
    if (monitor.degradedThresholdMs && ms > monitor.degradedThresholdMs) {
      color = '#f59e0b';
    } else if (ms < 500) {
      color = '#10b981';
    } else if (ms < 1500) {
      color = '#f59e0b';
    } else {
      color = '#ef4444';
    }
  }

  sendSvg(
    res,
    renderPillSvgBadge({
      text,
      dotColor: color,
      theme,
      size,
    }),
  );
});
