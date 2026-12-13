import { Router } from 'express';
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import {
  ACTIVE_MONITOR_TYPES,
  bulkMonitorActionSchema,
  createMonitorSchema,
  updateMonitorSchema,
  type MonitorConfigInput,
  type MonitorConfigPublic,
  type MonitorSummary,
} from '@statusdeck/shared';
import { db } from '../db/index.js';
import {
  monitorAlertChannels,
  monitorChecks,
  monitorDailyStats,
  monitorGroups,
  monitors,
} from '../db/schema.js';
import { decryptJson, encryptJson, generateId, generateToken } from '../lib/crypto.js';
import { sseHub } from '../lib/sse.js';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { monitorEngine } from '../services/monitor-engine.js';
import {
  aggregateUptimeFromBars,
  computeDayUptimePercent,
  getLast90Dates,
} from '../services/status-calculator.js';

const ACTIVE_TYPE_SET = new Set<string>(ACTIVE_MONITOR_TYPES);

function toPublicMonitorConfig(configEncrypted: string | null): MonitorConfigPublic | null {
  if (!configEncrypted) return null;
  const raw = decryptJson<MonitorConfigInput | null>(configEncrypted, null);
  if (!raw) return null;
  return {
    packetCount: raw.packetCount ?? null,
    dockerHost: raw.dockerHost ?? null,
    containerName: raw.containerName ?? null,
    database: raw.database ?? null,
    username: raw.username ?? null,
    query: raw.query ?? null,
    tls: raw.tls ?? null,
    insecure: raw.insecure ?? null,
    topic: raw.topic ?? null,
    successMessage: raw.successMessage ?? null,
    serviceName: raw.serviceName ?? null,
    agentId: raw.agentId ?? null,
    agentName: raw.agentName ?? null,
    hasPassword: Boolean(raw.password),
    hasConnectionString: Boolean(raw.connectionString),
  };
}

function sanitizeMonitorConfig(
  incoming: MonitorConfigInput | null | undefined,
  existingEncrypted?: string | null,
): string | null {
  if (!incoming) return existingEncrypted ?? null;
  const existing = existingEncrypted ? decryptJson<MonitorConfigInput>(existingEncrypted, {}) : {};
  const merged: MonitorConfigInput = {
    ...existing,
  };

  const fields: Array<keyof MonitorConfigInput> = [
    'packetCount',
    'dockerHost',
    'containerName',
    'connectionString',
    'database',
    'username',
    'password',
    'query',
    'tls',
    'insecure',
    'topic',
    'successMessage',
    'serviceName',
    'agentId',
    'agentName',
  ];

  for (const key of fields) {
    const val = incoming[key];
    if (val === undefined) continue;
    // Preserve existing secrets if edit form leaves secret fields blank
    if ((key === 'password' || key === 'connectionString') && val === '' && existing[key]) {
      continue;
    }
    (merged as Record<string, unknown>)[key] = val === '' ? null : val;
  }

  const hasAny = Object.values(merged).some((v) => v !== null && v !== undefined && v !== '');
  return hasAny ? encryptJson(merged) : null;
}

export const monitorsRouter = Router();
monitorsRouter.use(requireAuth);

async function enrichMonitors(rows: Array<typeof monitors.$inferSelect>): Promise<MonitorSummary[]> {
  if (rows.length === 0) return [];
  const dates = getLast90Dates();
  const startDate = dates[0];
  const todayStr = dates[dates.length - 1];
  const since24h = Date.now() - 86_400_000;

  const [dailyRows, recentChecks, channelLinks] = await Promise.all([
    db.select().from(monitorDailyStats).where(gte(monitorDailyStats.date, startDate)),
    db
      .select({
        monitorId: monitorChecks.monitorId,
        status: monitorChecks.status,
      })
      .from(monitorChecks)
      .where(gte(monitorChecks.checkedAt, since24h)),
    db.select().from(monitorAlertChannels),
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

  const channelsByMonitor = new Map<string, string[]>();
  for (const link of channelLinks) {
    const arr = channelsByMonitor.get(link.monitorId) || [];
    arr.push(link.alertChannelId);
    channelsByMonitor.set(link.monitorId, arr);
  }

  return rows.map((m) => {
    const stats = dailyByMonitor.get(m.id) || [];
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

    const c24 = checks24ByMonitor.get(m.id);
    const uptime24h =
      c24 && c24.total > 0 ? Number(((c24.up / c24.total) * 100).toFixed(2)) : null;

    return {
      id: m.id,
      name: m.name,
      groupId: m.groupId ?? null,
      type: m.type as MonitorSummary['type'],
      url: m.url,
      method: m.method as MonitorSummary['method'],
      expectedStatusCodes: m.expectedStatusCodes,
      keyword: m.keyword,
      jsonPath: m.jsonPath,
      jsonExpectedValue: m.jsonExpectedValue,
      hasHeaders: Boolean(m.headersEncrypted),
      body: m.body,
      host: m.host,
      port: m.port,
      dnsRecordType: m.dnsRecordType as MonitorSummary['dnsRecordType'],
      dnsExpectedValue: m.dnsExpectedValue,
      tlsExpiryWarnDays: m.tlsExpiryWarnDays,
      tlsExpiresAt: m.tlsExpiresAt,
      pushToken: m.pushToken,
      pushGraceSeconds: m.pushGraceSeconds,
      lastPushAt: m.lastPushAt,
      intervalSeconds: m.intervalSeconds,
      timeoutMs: m.timeoutMs,
      retryCount: m.retryCount,
      retryIntervalSeconds: m.retryIntervalSeconds,
      degradedThresholdMs: m.degradedThresholdMs,
      autoIncident: m.autoIncident,
      paused: m.paused,
      status: m.status as MonitorSummary['status'],
      consecutiveFailures: m.consecutiveFailures,
      consecutiveSuccesses: m.consecutiveSuccesses,
      lastCheckedAt: m.lastCheckedAt,
      lastResponseTimeMs: m.lastResponseTimeMs,
      lastError: m.lastError,
      statusChangedAt: m.statusChangedAt,
      uptime24h,
      uptime90d: aggregateUptimeFromBars(bars),
      alertChannelIds: channelsByMonitor.get(m.id) || [],
      config: toPublicMonitorConfig(m.configEncrypted),
      createdAt: m.createdAt,
      updatedAt: m.updatedAt,
    };
  });
}

monitorsRouter.get('/', async (_req, res) => {
  const rows = await db.select().from(monitors).orderBy(desc(monitors.createdAt));
  const enriched = await enrichMonitors(rows);
  res.json({ monitors: enriched });
});

monitorsRouter.post('/check-all', async (_req, res) => {
  const rows = await db.select().from(monitors);
  const checkable = rows.filter((m) => !m.paused && ACTIVE_TYPE_SET.has(m.type));
  await Promise.allSettled(checkable.map((m) => monitorEngine.triggerCheckNow(m.id)));
  res.json({ checkedCount: checkable.length });
});

monitorsRouter.post('/bulk', validateBody(bulkMonitorActionSchema), async (req, res) => {
  const { ids, action, payload } = req.body as {
    ids: string[];
    action: 'check' | 'pause' | 'resume' | 'delete' | 'update';
    payload?: {
      autoIncident?: boolean;
      alertChannelIds?: string[] | null;
      intervalSeconds?: number;
      groupId?: string | null;
    };
  };

  const uniqueIds = Array.from(new Set(ids));
  const targetMonitors = await db
    .select()
    .from(monitors)
    .where(inArray(monitors.id, uniqueIds));

  if (targetMonitors.length === 0) {
    res.status(404).json({ error: 'No matching monitors found' });
    return;
  }

  const targetIds = targetMonitors.map((m) => m.id);
  const now = Date.now();

  if (action === 'check') {
    const checkable = targetMonitors.filter(
      (m) => !m.paused && ACTIVE_TYPE_SET.has(m.type),
    );
    const skipped = targetMonitors.length - checkable.length;
    await Promise.allSettled(checkable.map((m) => monitorEngine.triggerCheckNow(m.id)));
    sseHub.broadcast('monitor.status', {
      bulk: true,
      action: 'check',
      ids: checkable.map((m) => m.id),
    });
    res.json({ ok: true, action, affected: checkable.length, skipped });
    return;
  }

  if (action === 'pause' || action === 'resume') {
    const nextPaused = action === 'pause';
    await db
      .update(monitors)
      .set({ paused: nextPaused, updatedAt: now })
      .where(inArray(monitors.id, targetIds));

    for (const m of targetMonitors) {
      await monitorEngine.reloadMonitor(m.id);
    }

    sseHub.broadcast('monitor.status', {
      bulk: true,
      action,
      ids: targetIds,
      paused: nextPaused,
    });
    res.json({ ok: true, action, affected: targetIds.length, skipped: 0 });
    return;
  }

  if (action === 'update') {
    const hasAutoIncident = payload?.autoIncident !== undefined;
    const hasChannels = payload?.alertChannelIds !== undefined;
    const hasInterval = payload?.intervalSeconds !== undefined;
    const hasGroupId = payload?.groupId !== undefined;

    if (!hasAutoIncident && !hasChannels && !hasInterval && !hasGroupId) {
      res.status(400).json({ error: 'Provide at least one field to update' });
      return;
    }

    if (typeof payload?.groupId === 'string') {
      const [grp] = await db
        .select({ id: monitorGroups.id })
        .from(monitorGroups)
        .where(eq(monitorGroups.id, payload.groupId))
        .limit(1);
      if (!grp) {
        res.status(400).json({ error: 'Selected monitor group does not exist' });
        return;
      }
    }

    let skipped = 0;
    for (const m of targetMonitors) {
      const isAgentMonitor = m.type === 'agent_docker' || m.type === 'agent_systemd';
      const updateSet: Record<string, unknown> = { updatedAt: now };
      if (hasAutoIncident) {
        updateSet.autoIncident = payload!.autoIncident;
      }
      if (hasGroupId) {
        updateSet.groupId = payload!.groupId ?? null;
      }
      if (hasInterval) {
        if (isAgentMonitor) {
          skipped++;
        } else {
          updateSet.intervalSeconds = payload!.intervalSeconds;
        }
      }

      if (Object.keys(updateSet).length > 1) {
        await db.update(monitors).set(updateSet).where(eq(monitors.id, m.id));
      }

      if (hasChannels) {
        await db.delete(monitorAlertChannels).where(eq(monitorAlertChannels.monitorId, m.id));
        if (Array.isArray(payload!.alertChannelIds) && payload!.alertChannelIds.length > 0) {
          for (const channelId of payload!.alertChannelIds) {
            await db
              .insert(monitorAlertChannels)
              .values({ monitorId: m.id, alertChannelId: channelId })
              .onConflictDoNothing();
          }
        }
      }

      await monitorEngine.reloadMonitor(m.id);
    }

    sseHub.broadcast('monitor.status', {
      bulk: true,
      action: 'update',
      ids: targetIds,
    });
    res.json({ ok: true, action, affected: targetIds.length, skipped });
    return;
  }

  // action === 'delete'
  const touchedAgentIds = new Set<string>();
  for (const m of targetMonitors) {
    monitorEngine.unscheduleMonitor(m.id);
    if ((m.type === 'agent_docker' || m.type === 'agent_systemd') && m.host) {
      touchedAgentIds.add(m.host);
    }
  }

  await db.delete(monitors).where(inArray(monitors.id, targetIds));

  sseHub.broadcast('monitor.status', {
    bulk: true,
    action: 'delete',
    ids: targetIds,
  });
  for (const agentId of touchedAgentIds) {
    sseHub.broadcast('agent.status', { agentId, bulkDelete: true });
  }

  res.json({ ok: true, action, affected: targetIds.length, skipped: 0 });
});

monitorsRouter.get('/:id', async (req, res) => {
  const [row] = await db.select().from(monitors).where(eq(monitors.id, req.params.id)).limit(1);
  if (!row) {
    res.status(404).json({ error: 'Monitor not found' });
    return;
  }
  const [enriched] = await enrichMonitors([row]);
  res.json({ monitor: enriched });
});

monitorsRouter.post('/', validateBody(createMonitorSchema), async (req, res) => {
  const input = req.body;
  const now = Date.now();
  const id = generateId('mon');
  const needsToken = input.type === 'push' || input.type === 'webhook';
  const pushToken = needsToken ? generateToken(24) : null;
  const headersEncrypted =
    Array.isArray(input.headers) && input.headers.length > 0
      ? encryptJson(input.headers)
      : null;
  const configEncrypted = sanitizeMonitorConfig(input.config, null);

  let resolvedGroupId: string | null = null;
  if (typeof input.groupId === 'string' && input.groupId.trim().length > 0) {
    const [grp] = await db
      .select({ id: monitorGroups.id })
      .from(monitorGroups)
      .where(eq(monitorGroups.id, input.groupId.trim()))
      .limit(1);
    if (!grp) {
      res.status(400).json({ error: 'Selected monitor group does not exist' });
      return;
    }
    resolvedGroupId = grp.id;
  }

  await db.insert(monitors).values({
    id,
    name: input.name,
    groupId: resolvedGroupId,
    type: input.type,
    url: input.url || null,
    method: input.method || 'GET',
    expectedStatusCodes: input.expectedStatusCodes || '200-299',
    keyword: input.keyword || null,
    jsonPath: input.jsonPath || null,
    jsonExpectedValue: input.jsonExpectedValue || null,
    headersEncrypted,
    configEncrypted,
    body: input.body || null,
    host: input.host || null,
    port: input.port ?? null,
    dnsRecordType: input.dnsRecordType || null,
    dnsExpectedValue: input.dnsExpectedValue || null,
    tlsExpiryWarnDays: input.tlsExpiryWarnDays ?? 14,
    pushToken,
    pushGraceSeconds: input.pushGraceSeconds ?? 60,
    intervalSeconds: input.intervalSeconds ?? 60,
    timeoutMs: input.timeoutMs ?? 10000,
    retryCount: input.retryCount ?? 3,
    retryIntervalSeconds: input.retryIntervalSeconds ?? 10,
    degradedThresholdMs: input.degradedThresholdMs ?? null,
    autoIncident: input.autoIncident ?? true,
    paused: input.paused ?? false,
    status: 'pending',
    consecutiveFailures: 0,
    consecutiveSuccesses: 0,
    createdAt: now,
    updatedAt: now,
  });

  if (Array.isArray(input.alertChannelIds) && input.alertChannelIds.length > 0) {
    for (const channelId of input.alertChannelIds) {
      await db
        .insert(monitorAlertChannels)
        .values({ monitorId: id, alertChannelId: channelId })
        .onConflictDoNothing();
    }
  }

  await monitorEngine.reloadMonitor(id);
  const [created] = await db.select().from(monitors).where(eq(monitors.id, id)).limit(1);
  const [enriched] = await enrichMonitors([created]);
  res.status(201).json({ monitor: enriched });
});

monitorsRouter.patch('/:id', validateBody(updateMonitorSchema), async (req, res) => {
  const id = req.params.id;
  const [existing] = await db.select().from(monitors).where(eq(monitors.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: 'Monitor not found' });
    return;
  }

  const input = req.body;
  const updateData: Record<string, unknown> = {
    updatedAt: Date.now(),
  };

  const directFields = [
    'name',
    'groupId',
    'type',
    'url',
    'method',
    'expectedStatusCodes',
    'keyword',
    'jsonPath',
    'jsonExpectedValue',
    'body',
    'host',
    'port',
    'dnsRecordType',
    'dnsExpectedValue',
    'tlsExpiryWarnDays',
    'pushGraceSeconds',
    'intervalSeconds',
    'timeoutMs',
    'retryCount',
    'retryIntervalSeconds',
    'degradedThresholdMs',
    'autoIncident',
    'paused',
  ] as const;

  for (const field of directFields) {
    if (input[field] !== undefined) {
      updateData[field] = input[field] === '' ? null : input[field];
    }
  }

  if (typeof updateData.groupId === 'string') {
    const [grp] = await db
      .select({ id: monitorGroups.id })
      .from(monitorGroups)
      .where(eq(monitorGroups.id, updateData.groupId))
      .limit(1);
    if (!grp) {
      res.status(400).json({ error: 'Selected monitor group does not exist' });
      return;
    }
  }

  if (Array.isArray(input.headers)) {
    updateData.headersEncrypted = input.headers.length > 0 ? encryptJson(input.headers) : null;
  }

  if (input.config !== undefined) {
    updateData.configEncrypted = sanitizeMonitorConfig(input.config, existing.configEncrypted);
  }

  if ((input.type === 'push' || input.type === 'webhook') && !existing.pushToken) {
    updateData.pushToken = generateToken(24);
  }

  await db.update(monitors).set(updateData).where(eq(monitors.id, id));

  if (Array.isArray(input.alertChannelIds)) {
    await db.delete(monitorAlertChannels).where(eq(monitorAlertChannels.monitorId, id));
    for (const channelId of input.alertChannelIds) {
      await db
        .insert(monitorAlertChannels)
        .values({ monitorId: id, alertChannelId: channelId })
        .onConflictDoNothing();
    }
  }

  await monitorEngine.reloadMonitor(id);
  const [updated] = await db.select().from(monitors).where(eq(monitors.id, id)).limit(1);
  const [enriched] = await enrichMonitors([updated]);
  res.json({ monitor: enriched });
});

monitorsRouter.delete('/:id', async (req, res) => {
  const id = req.params.id;
  monitorEngine.unscheduleMonitor(id);
  await db.delete(monitors).where(eq(monitors.id, id));
  res.json({ ok: true });
});

monitorsRouter.post('/:id/pause', async (req, res) => {
  const id = req.params.id;
  const [existing] = await db.select().from(monitors).where(eq(monitors.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: 'Monitor not found' });
    return;
  }
  const paused = !existing.paused;
  await db
    .update(monitors)
    .set({ paused, updatedAt: Date.now() })
    .where(eq(monitors.id, id));
  await monitorEngine.reloadMonitor(id);
  res.json({ paused });
});

monitorsRouter.post('/:id/check-now', async (req, res) => {
  const id = req.params.id;
  const [existing] = await db.select().from(monitors).where(eq(monitors.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: 'Monitor not found' });
    return;
  }
  await monitorEngine.triggerCheckNow(id);
  const [updated] = await db.select().from(monitors).where(eq(monitors.id, id)).limit(1);
  const [enriched] = await enrichMonitors([updated]);
  res.json({ monitor: enriched });
});

monitorsRouter.get('/:id/checks', async (req, res) => {
  const limit = Math.min(200, Math.max(10, Number(req.query.limit || 60)));
  const rows = await db
    .select()
    .from(monitorChecks)
    .where(eq(monitorChecks.monitorId, req.params.id))
    .orderBy(desc(monitorChecks.checkedAt))
    .limit(limit);
  res.json({ checks: rows });
});

monitorsRouter.get('/:id/daily-stats', async (req, res) => {
  const dates = getLast90Dates();
  const startDate = dates[0];
  const todayStr = dates[dates.length - 1];
  const rows = await db
    .select()
    .from(monitorDailyStats)
    .where(and(eq(monitorDailyStats.monitorId, req.params.id), gte(monitorDailyStats.date, startDate)));

  const byDate = new Map(rows.map((r) => [r.date, r]));
  const dailyBars = dates.map((date) => {
    const stat = byDate.get(date);
    if (!stat || stat.totalChecks === 0) {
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
      };
    }
    return {
      date,
      totalChecks: stat.totalChecks,
      successfulChecks: stat.successfulChecks,
      degradedChecks: stat.degradedChecks,
      failedChecks: stat.failedChecks,
      downtimeSeconds: stat.downtimeSeconds,
      uptimePercent: computeDayUptimePercent(
        stat.totalChecks,
        stat.failedChecks,
        stat.downtimeSeconds,
        date === todayStr,
      ),
      avgResponseTimeMs: stat.avgResponseTimeMs,
      p95ResponseTimeMs: stat.p95ResponseTimeMs,
      incidentTitles: [],
    };
  });

  res.json({ dailyBars });
});
