import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  agentHeartbeatSchema,
  createAgentSchema,
  updateAgentSchema,
  watchAgentServiceSchema,
  type AgentDetail,
  type AgentDiscoveredServices,
  type AgentStatus,
  type AgentSummary,
  type AgentWatchedMonitor,
  type MonitorStatus,
} from '@statusdeck/shared';
import { db } from '../db/index.js';
import { agents, monitors, settings } from '../db/schema.js';
import {
  decryptJson,
  decryptSecret,
  encryptJson,
  encryptSecret,
  generateId,
  generateToken,
} from '../lib/crypto.js';
import { sseHub } from '../lib/sse.js';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { monitorEngine } from '../services/monitor-engine.js';
import { sendGlobalAlert } from '../services/notification-service.js';

export const agentsRouter = Router();

function hashAgentToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function parseDiscovered(raw: string | null | undefined): AgentDiscoveredServices {
  if (!raw) return { docker: [], systemd: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<AgentDiscoveredServices>;
    return {
      docker: Array.isArray(parsed.docker) ? parsed.docker : [],
      systemd: Array.isArray(parsed.systemd) ? parsed.systemd : [],
    };
  } catch {
    return { docker: [], systemd: [] };
  }
}

async function resolvePublicServerUrl(req: Request): Promise<string> {
  const [baseRow] = await db
    .select()
    .from(settings)
    .where(eq(settings.key, 'publicBaseUrl'))
    .limit(1);
  if (baseRow?.value && /^https?:\/\//i.test(baseRow.value.trim())) {
    return baseRow.value.trim().replace(/\/$/, '');
  }
  const [adminHostRow] = await db
    .select()
    .from(settings)
    .where(eq(settings.key, 'domainAdminHostname'))
    .limit(1);
  if (adminHostRow?.value && adminHostRow.value.trim()) {
    return `https://${adminHostRow.value.trim().replace(/^https?:\/\//i, '').replace(/\/$/, '')}`;
  }
  const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim() || req.protocol || 'http';
  const host = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim() || req.get('host') || 'localhost:3000';
  return `${proto}://${host}`;
}

function buildWatchedList(rows: Array<typeof monitors.$inferSelect>): AgentWatchedMonitor[] {
  return rows.map((m) => {
    const cfg = decryptJson<{ serviceName?: string; containerName?: string }>(m.configEncrypted, {});
    return {
      monitorId: m.id,
      name: m.name,
      kind: m.type === 'agent_docker' ? 'docker' : 'systemd',
      serviceName: cfg.serviceName || cfg.containerName || m.name,
      status: m.status as MonitorStatus,
      paused: m.paused,
      lastError: m.lastError,
    };
  });
}

// ─── Agent Heartbeat Ingestion (Bearer Token Auth, NO session cookie) ────────

agentsRouter.post('/heartbeat', validateBody(agentHeartbeatSchema), async (req, res) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Missing Bearer agent token' });
    return;
  }

  const tokenHash = hashAgentToken(token);
  const [agent] = await db
    .select()
    .from(agents)
    .where(eq(agents.tokenHash, tokenHash))
    .limit(1);

  if (!agent) {
    res.status(401).json({ error: 'Invalid agent token' });
    return;
  }

  const body = req.body as {
    agentVersion?: string;
    hostname?: string;
    os?: string;
    arch?: string;
    intervalSeconds?: number;
    dockerAvailable: boolean;
    systemdAvailable: boolean;
    docker: AgentDiscoveredServices['docker'];
    systemd: AgentDiscoveredServices['systemd'];
  };

  const now = Date.now();
  const discovered: AgentDiscoveredServices = {
    docker: body.docker ?? [],
    systemd: body.systemd ?? [],
  };
  const effectiveInterval = body.intervalSeconds ?? agent.heartbeatIntervalSeconds ?? 15;
  const previousStatus = agent.status as AgentStatus;

  await db
    .update(agents)
    .set({
      hostname: body.hostname || agent.hostname,
      os: body.os || agent.os,
      arch: body.arch || agent.arch,
      agentVersion: body.agentVersion || agent.agentVersion,
      status: 'online',
      heartbeatIntervalSeconds: effectiveInterval,
      dockerAvailable: body.dockerAvailable,
      systemdAvailable: body.systemdAvailable,
      discoveredJson: JSON.stringify(discovered),
      lastSeenAt: now,
      updatedAt: now,
    })
    .where(eq(agents.id, agent.id));

  const wasOffline = previousStatus === 'offline';

  // Suppress per-service recovery storm on reconnect; emit one single agent recovery alert instead
  await monitorEngine.handleAgentHeartbeatReport(
    agent.id,
    agent.name,
    discovered,
    effectiveInterval,
    wasOffline ? { suppressAlerts: true } : undefined,
  );

  if (previousStatus !== 'online') {
    sseHub.broadcast('agent.status', {
      agentId: agent.id,
      name: agent.name,
      status: 'online',
    });

    if (wasOffline) {
      void sendGlobalAlert({
        event: 'monitor.up',
        title: `Agent "${agent.name}" is back ONLINE`,
        message: `Heartbeat resumed from agent "${agent.name}" (${body.hostname || agent.hostname || agent.id}). Normal per-service alerting has resumed.`,
        severity: 'ok',
        monitorName: `Agent: ${agent.name}`,
        target: body.hostname || agent.hostname || agent.id,
        timestamp: now,
      });
    }
  }

  sseHub.broadcast('agent.heartbeat', {
    agentId: agent.id,
    lastSeenAt: now,
    dockerCount: discovered.docker.length,
    systemdCount: discovered.systemd.length,
  });

  res.json({ ok: true, receivedAt: now });
});

// ─── Admin Routes (Session Auth Required) ────────────────────────────────────

agentsRouter.use(requireAuth);

agentsRouter.get('/', async (_req, res) => {
  const [agentRows, watchedRows] = await Promise.all([
    db.select().from(agents).orderBy(desc(agents.createdAt)),
    db
      .select({ id: monitors.id, host: monitors.host })
      .from(monitors)
      .where(inArray(monitors.type, ['agent_docker', 'agent_systemd'])),
  ]);

  const watchedCountMap = new Map<string, number>();
  for (const m of watchedRows) {
    if (!m.host) continue;
    watchedCountMap.set(m.host, (watchedCountMap.get(m.host) || 0) + 1);
  }

  const list: AgentSummary[] = agentRows.map((a) => {
    const discovered = parseDiscovered(a.discoveredJson);
    return {
      id: a.id,
      name: a.name,
      hostname: a.hostname,
      os: a.os,
      arch: a.arch,
      agentVersion: a.agentVersion,
      status: a.status as AgentStatus,
      heartbeatIntervalSeconds: a.heartbeatIntervalSeconds,
      dockerAvailable: a.dockerAvailable,
      systemdAvailable: a.systemdAvailable,
      dockerCount: discovered.docker.length,
      systemdCount: discovered.systemd.length,
      watchedCount: watchedCountMap.get(a.id) || 0,
      lastSeenAt: a.lastSeenAt,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    };
  });

  res.json({ agents: list });
});

agentsRouter.post('/', validateBody(createAgentSchema), async (req, res) => {
  const input = req.body as { name: string; heartbeatIntervalSeconds: number };
  const now = Date.now();
  const id = generateId('agt');
  const rawToken = `sda_${generateToken(28)}`;

  await db.insert(agents).values({
    id,
    name: input.name,
    tokenHash: hashAgentToken(rawToken),
    tokenEncrypted: encryptSecret(rawToken),
    status: 'pending',
    heartbeatIntervalSeconds: input.heartbeatIntervalSeconds ?? 15,
    dockerAvailable: false,
    systemdAvailable: false,
    discoveredJson: '{"docker":[],"systemd":[]}',
    createdAt: now,
    updatedAt: now,
  });

  const serverUrl = await resolvePublicServerUrl(req);
  const detail: AgentDetail = {
    id,
    name: input.name,
    hostname: null,
    os: null,
    arch: null,
    agentVersion: null,
    status: 'pending',
    heartbeatIntervalSeconds: input.heartbeatIntervalSeconds ?? 15,
    dockerAvailable: false,
    systemdAvailable: false,
    dockerCount: 0,
    systemdCount: 0,
    watchedCount: 0,
    lastSeenAt: null,
    createdAt: now,
    updatedAt: now,
    token: rawToken,
    serverUrl,
    discovered: { docker: [], systemd: [] },
    watched: [],
  };

  res.status(201).json({ agent: detail });
});

agentsRouter.get('/:id', async (req, res) => {
  const [agent] = await db.select().from(agents).where(eq(agents.id, req.params.id)).limit(1);
  if (!agent) {
    res.status(404).json({ error: 'Agent not found' });
    return;
  }

  const [watchedRows, serverUrl] = await Promise.all([
    db
      .select()
      .from(monitors)
      .where(
        and(
          eq(monitors.host, agent.id),
          inArray(monitors.type, ['agent_docker', 'agent_systemd']),
        ),
      ),
    resolvePublicServerUrl(req),
  ]);

  const discovered = parseDiscovered(agent.discoveredJson);
  let token = '';
  try {
    token = decryptSecret(agent.tokenEncrypted);
  } catch {
    token = '';
  }

  const detail: AgentDetail = {
    id: agent.id,
    name: agent.name,
    hostname: agent.hostname,
    os: agent.os,
    arch: agent.arch,
    agentVersion: agent.agentVersion,
    status: agent.status as AgentStatus,
    heartbeatIntervalSeconds: agent.heartbeatIntervalSeconds,
    dockerAvailable: agent.dockerAvailable,
    systemdAvailable: agent.systemdAvailable,
    dockerCount: discovered.docker.length,
    systemdCount: discovered.systemd.length,
    watchedCount: watchedRows.length,
    lastSeenAt: agent.lastSeenAt,
    createdAt: agent.createdAt,
    updatedAt: agent.updatedAt,
    token,
    serverUrl,
    discovered,
    watched: buildWatchedList(watchedRows),
  };

  res.json({ agent: detail });
});

agentsRouter.patch('/:id', validateBody(updateAgentSchema), async (req, res) => {
  const [existing] = await db.select().from(agents).where(eq(agents.id, req.params.id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: 'Agent not found' });
    return;
  }

  const input = req.body as { name?: string; heartbeatIntervalSeconds?: number };
  await db
    .update(agents)
    .set({
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.heartbeatIntervalSeconds !== undefined
        ? { heartbeatIntervalSeconds: input.heartbeatIntervalSeconds }
        : {}),
      updatedAt: Date.now(),
    })
    .where(eq(agents.id, existing.id));

  res.json({ ok: true });
});

agentsRouter.post('/:id/rotate-token', async (req, res) => {
  const [existing] = await db.select().from(agents).where(eq(agents.id, req.params.id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: 'Agent not found' });
    return;
  }

  const rawToken = `sda_${generateToken(28)}`;
  await db
    .update(agents)
    .set({
      tokenHash: hashAgentToken(rawToken),
      tokenEncrypted: encryptSecret(rawToken),
      updatedAt: Date.now(),
    })
    .where(eq(agents.id, existing.id));

  res.json({ ok: true, token: rawToken });
});

agentsRouter.delete('/:id', async (req, res) => {
  const [existing] = await db.select().from(agents).where(eq(agents.id, req.params.id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: 'Agent not found' });
    return;
  }

  // Delete agent-backed monitors cleanly so no orphaned rows remain
  const linked = await db
    .select({ id: monitors.id })
    .from(monitors)
    .where(
      and(
        eq(monitors.host, existing.id),
        inArray(monitors.type, ['agent_docker', 'agent_systemd']),
      ),
    );
  for (const m of linked) {
    monitorEngine.unscheduleMonitor(m.id);
    await db.delete(monitors).where(eq(monitors.id, m.id));
  }

  await db.delete(agents).where(eq(agents.id, existing.id));
  res.json({ ok: true });
});

// ─── Watch / Unwatch a Discovered Docker Container or systemd Service ────────

agentsRouter.post('/:id/watch', validateBody(watchAgentServiceSchema), async (req, res) => {
  const [agent] = await db.select().from(agents).where(eq(agents.id, req.params.id)).limit(1);
  if (!agent) {
    res.status(404).json({ error: 'Agent not found' });
    return;
  }

  const input = req.body as {
    kind: 'docker' | 'systemd';
    serviceName: string;
    name?: string;
    autoIncident?: boolean;
  };
  const monitorType = input.kind === 'docker' ? 'agent_docker' : 'agent_systemd';

  // Prevent duplicate watch for the same service on the same agent
  const existingLinked = await db
    .select()
    .from(monitors)
    .where(and(eq(monitors.host, agent.id), eq(monitors.type, monitorType)));

  for (const m of existingLinked) {
    const cfg = decryptJson<{ serviceName?: string; containerName?: string }>(m.configEncrypted, {});
    if ((cfg.serviceName || cfg.containerName) === input.serviceName) {
      res.json({ monitorId: m.id, alreadyWatched: true });
      return;
    }
  }

  const now = Date.now();
  const monitorId = generateId('mon');
  const cleanLabel =
    input.kind === 'systemd'
      ? input.serviceName.replace(/\.service$/, '')
      : input.serviceName;
  const displayName = input.name?.trim() || `${agent.name} / ${cleanLabel}`;

  const cfgPayload = {
    agentId: agent.id,
    agentName: agent.name,
    serviceName: input.serviceName,
    ...(input.kind === 'docker' ? { containerName: input.serviceName } : {}),
  };

  await db.insert(monitors).values({
    id: monitorId,
    name: displayName,
    type: monitorType,
    host: agent.id,
    configEncrypted: encryptJson(cfgPayload),
    intervalSeconds: agent.heartbeatIntervalSeconds || 15,
    timeoutMs: 10000,
    retryCount: 1,
    retryIntervalSeconds: 10,
    autoIncident: input.autoIncident ?? true,
    paused: false,
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  });

  // Immediately seed status from latest discovered snapshot if agent is online
  if (agent.status === 'online') {
    const [created] = await db.select().from(monitors).where(eq(monitors.id, monitorId)).limit(1);
    if (created) {
      const discovered = parseDiscovered(agent.discoveredJson);
      const evaluated =
        input.kind === 'docker'
          ? monitorEngine.evaluateAgentDockerStatus(agent.name, input.serviceName, discovered.docker)
          : monitorEngine.evaluateAgentSystemdStatus(agent.name, input.serviceName, discovered.systemd);
      await monitorEngine.applyAgentMonitorEvaluation(created, evaluated.status, evaluated.error, 0, now);
    }
  }

  res.status(201).json({ monitorId, name: displayName });
});

agentsRouter.delete('/:id/watch/:monitorId', async (req, res) => {
  const [monitor] = await db
    .select()
    .from(monitors)
    .where(
      and(
        eq(monitors.id, req.params.monitorId),
        eq(monitors.host, req.params.id),
        inArray(monitors.type, ['agent_docker', 'agent_systemd']),
      ),
    )
    .limit(1);

  if (!monitor) {
    res.status(404).json({ error: 'Watched service monitor not found' });
    return;
  }

  monitorEngine.unscheduleMonitor(monitor.id);
  await db.delete(monitors).where(eq(monitors.id, monitor.id));
  res.json({ ok: true });
});
