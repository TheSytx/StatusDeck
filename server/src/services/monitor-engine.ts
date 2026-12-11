import dns from 'node:dns/promises';
import net from 'node:net';
import tls from 'node:tls';
import { and, eq, gte, inArray, lt, lte, ne } from 'drizzle-orm';
import {
  ACTIVE_MONITOR_TYPES,
  type AgentDiscoveredServices,
  type DiscoveredDockerContainer,
  type DiscoveredSystemdService,
  type MonitorStatus,
} from '@statusdeck/shared';
import { config } from '../config.js';
import { db, sqlite } from '../db/index.js';
import {
  agents,
  maintenanceMonitors,
  maintenances,
  monitorChecks,
  monitorDailyStats,
  monitors,
  settings,
} from '../db/schema.js';
import { decryptJson } from '../lib/crypto.js';
import { assertTargetAllowed, assertUrlAllowed } from '../lib/ssrf.js';
import { sseHub } from '../lib/sse.js';
import { handleAutoIncidentOpen, handleAutoIncidentResolve } from './incident-engine.js';
import { sendGlobalAlert, sendMonitorAlert } from './notification-service.js';
import {
  executeDockerCheck,
  executeGrpcCheck,
  executeMongoCheck,
  executeMqttCheck,
  executeMssqlCheck,
  executeMysqlCheck,
  executePingCheck,
  executePostgresCheck,
  executeRedisCheck,
} from './protocol-checks.js';
import { formatUtcDate } from './status-calculator.js';

const ACTIVE_TYPE_SET = new Set<string>(ACTIVE_MONITOR_TYPES);

interface CheckExecutionResult {
  ok: boolean;
  status: 'up' | 'degraded' | 'down';
  statusCode: number | null;
  responseTimeMs: number;
  errorMessage: string | null;
  tlsExpiresAt: number | null;
  tlsDaysRemaining: number | null;
}

class Semaphore {
  private current = 0;
  private queue: Array<() => void> = [];

  constructor(private readonly max: number) {}

  async acquire(): Promise<void> {
    if (this.current < this.max) {
      this.current++;
      return;
    }
    await new Promise<void>((resolve) => this.queue.push(resolve));
    this.current++;
  }

  release(): void {
    this.current = Math.max(0, this.current - 1);
    const next = this.queue.shift();
    if (next) next();
  }
}

function matchesExpectedStatusCode(code: number, pattern: string | null): boolean {
  const raw = (pattern || '200-299').trim();
  const segments = raw.split(',').map((s) => s.trim()).filter(Boolean);
  for (const seg of segments) {
    if (seg.includes('-')) {
      const [startStr, endStr] = seg.split('-');
      const start = Number(startStr);
      const end = Number(endStr);
      if (!Number.isNaN(start) && !Number.isNaN(end) && code >= start && code <= end) {
        return true;
      }
    } else {
      const exact = Number(seg);
      if (!Number.isNaN(exact) && code === exact) {
        return true;
      }
    }
  }
  return false;
}

function extractJsonPath(data: unknown, pathStr: string): unknown {
  const parts = pathStr.replace(/^\$\./, '').split('.').filter(Boolean);
  let cursor: unknown = data;
  for (const part of parts) {
    if (cursor === null || cursor === undefined || typeof cursor !== 'object') {
      return undefined;
    }
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return cursor;
}

async function inspectTlsCertificate(
  hostname: string,
  port: number,
  timeoutMs: number,
): Promise<{ expiresAt: number; daysRemaining: number } | null> {
  return new Promise((resolve) => {
    const socket = tls.connect(
      {
        host: hostname,
        port,
        servername: net.isIP(hostname) ? undefined : hostname,
        rejectUnauthorized: false,
      },
      () => {
        try {
          const cert = socket.getPeerCertificate();
          socket.end();
          if (cert && cert.valid_to) {
            const expiresAt = Date.parse(cert.valid_to);
            if (!Number.isNaN(expiresAt)) {
              const daysRemaining = Math.floor((expiresAt - Date.now()) / 86_400_000);
              resolve({ expiresAt, daysRemaining });
              return;
            }
          }
          resolve(null);
        } catch {
          socket.destroy();
          resolve(null);
        }
      },
    );
    socket.setTimeout(Math.min(timeoutMs, 5000), () => {
      socket.destroy();
      resolve(null);
    });
    socket.on('error', () => {
      socket.destroy();
      resolve(null);
    });
  });
}

async function executeHttpCheck(
  monitor: typeof monitors.$inferSelect,
): Promise<CheckExecutionResult> {
  const start = performance.now();
  if (!monitor.url) {
    return {
      ok: false,
      status: 'down',
      statusCode: null,
      responseTimeMs: 0,
      errorMessage: 'Monitor URL is not configured',
      tlsExpiresAt: null,
      tlsDaysRemaining: null,
    };
  }

  try {
    let currentUrl = await assertUrlAllowed(monitor.url);
    const decryptedHeaders = decryptJson<Array<{ key: string; value: string }>>(
      monitor.headersEncrypted,
      [],
    );
    const headers: Record<string, string> = {
      'User-Agent': `StatusDeck/${config.appVersion}`,
    };
    for (const h of decryptedHeaders) {
      if (h.key) headers[h.key] = h.value;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), monitor.timeoutMs);

    let response: globalThis.Response | null = null;
    try {
      for (let hops = 0; hops < 6; hops++) {
        response = await fetch(currentUrl.toString(), {
          method: monitor.method || 'GET',
          headers,
          body: monitor.method === 'POST' && monitor.body ? monitor.body : undefined,
          redirect: 'manual',
          signal: controller.signal,
        });

        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get('location');
          if (!location) break;
          const nextUrl = new URL(location, currentUrl).toString();
          currentUrl = await assertUrlAllowed(nextUrl);
          continue;
        }
        break;
      }
    } finally {
      clearTimeout(timer);
    }

    if (!response) {
      throw new Error('No HTTP response received');
    }

    const responseTimeMs = Math.max(1, Math.round(performance.now() - start));
    const statusCode = response.status;

    if (!matchesExpectedStatusCode(statusCode, monitor.expectedStatusCodes)) {
      return {
        ok: false,
        status: 'down',
        statusCode,
        responseTimeMs,
        errorMessage: `Unexpected HTTP status ${statusCode} (expected ${monitor.expectedStatusCodes || '200-299'})`,
        tlsExpiresAt: null,
        tlsDaysRemaining: null,
      };
    }

    if (monitor.keyword || monitor.jsonPath) {
      const text = await response.text();
      if (monitor.keyword && !text.includes(monitor.keyword)) {
        return {
          ok: false,
          status: 'down',
          statusCode,
          responseTimeMs,
          errorMessage: `Keyword "${monitor.keyword}" not found in response body`,
          tlsExpiresAt: null,
          tlsDaysRemaining: null,
        };
      }

      if (monitor.jsonPath) {
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(text);
        } catch {
          return {
            ok: false,
            status: 'down',
            statusCode,
            responseTimeMs,
            errorMessage: 'Response body is not valid JSON',
            tlsExpiresAt: null,
            tlsDaysRemaining: null,
          };
        }
        const extracted = extractJsonPath(parsedJson, monitor.jsonPath);
        if (extracted === undefined) {
          return {
            ok: false,
            status: 'down',
            statusCode,
            responseTimeMs,
            errorMessage: `JSON path "${monitor.jsonPath}" not found`,
            tlsExpiresAt: null,
            tlsDaysRemaining: null,
          };
        }
        if (
          monitor.jsonExpectedValue !== null &&
          monitor.jsonExpectedValue !== '' &&
          String(extracted) !== monitor.jsonExpectedValue
        ) {
          return {
            ok: false,
            status: 'down',
            statusCode,
            responseTimeMs,
            errorMessage: `JSON path "${monitor.jsonPath}" returned "${String(extracted)}" (expected "${monitor.jsonExpectedValue}")`,
            tlsExpiresAt: null,
            tlsDaysRemaining: null,
          };
        }
      }
    }

    let tlsExpiresAt: number | null = monitor.tlsExpiresAt;
    let tlsDaysRemaining: number | null = null;
    if (currentUrl.protocol === 'https:') {
      const tlsPort = currentUrl.port ? Number(currentUrl.port) : 443;
      const certInfo = await inspectTlsCertificate(currentUrl.hostname, tlsPort, monitor.timeoutMs);
      if (certInfo) {
        tlsExpiresAt = certInfo.expiresAt;
        tlsDaysRemaining = certInfo.daysRemaining;
      }
    }

    const isDegraded =
      monitor.degradedThresholdMs !== null &&
      monitor.degradedThresholdMs > 0 &&
      responseTimeMs > monitor.degradedThresholdMs;

    return {
      ok: true,
      status: isDegraded ? 'degraded' : 'up',
      statusCode,
      responseTimeMs,
      errorMessage: null,
      tlsExpiresAt,
      tlsDaysRemaining,
    };
  } catch (err) {
    const responseTimeMs = Math.max(1, Math.round(performance.now() - start));
    const message =
      err instanceof Error
        ? err.name === 'AbortError'
          ? `Request timed out after ${monitor.timeoutMs}ms`
          : err.message
        : 'HTTP check failed';
    return {
      ok: false,
      status: 'down',
      statusCode: null,
      responseTimeMs,
      errorMessage: message,
      tlsExpiresAt: null,
      tlsDaysRemaining: null,
    };
  }
}

async function executeTcpCheck(
  monitor: typeof monitors.$inferSelect,
): Promise<CheckExecutionResult> {
  const start = performance.now();
  const host = monitor.host?.trim();
  const port = monitor.port;

  if (!host || !port) {
    return {
      ok: false,
      status: 'down',
      statusCode: null,
      responseTimeMs: 0,
      errorMessage: 'TCP host and port are required',
      tlsExpiresAt: null,
      tlsDaysRemaining: null,
    };
  }

  try {
    await assertTargetAllowed(host);
    await new Promise<void>((resolve, reject) => {
      const socket = net.createConnection({ host, port });
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error(`TCP connection timed out after ${monitor.timeoutMs}ms`));
      }, monitor.timeoutMs);

      socket.once('connect', () => {
        clearTimeout(timer);
        socket.end();
        resolve();
      });

      socket.once('error', (error) => {
        clearTimeout(timer);
        socket.destroy();
        reject(error);
      });
    });

    const responseTimeMs = Math.max(1, Math.round(performance.now() - start));
    const isDegraded =
      monitor.degradedThresholdMs !== null &&
      monitor.degradedThresholdMs > 0 &&
      responseTimeMs > monitor.degradedThresholdMs;

    return {
      ok: true,
      status: isDegraded ? 'degraded' : 'up',
      statusCode: null,
      responseTimeMs,
      errorMessage: null,
      tlsExpiresAt: null,
      tlsDaysRemaining: null,
    };
  } catch (err) {
    return {
      ok: false,
      status: 'down',
      statusCode: null,
      responseTimeMs: Math.max(1, Math.round(performance.now() - start)),
      errorMessage: err instanceof Error ? err.message : 'TCP check failed',
      tlsExpiresAt: null,
      tlsDaysRemaining: null,
    };
  }
}

async function executeDnsCheck(
  monitor: typeof monitors.$inferSelect,
): Promise<CheckExecutionResult> {
  const start = performance.now();
  const host = monitor.host?.trim();
  const recordType = (monitor.dnsRecordType || 'A') as 'A' | 'AAAA' | 'CNAME' | 'TXT' | 'MX';

  if (!host) {
    return {
      ok: false,
      status: 'down',
      statusCode: null,
      responseTimeMs: 0,
      errorMessage: 'DNS hostname is required',
      tlsExpiresAt: null,
      tlsDaysRemaining: null,
    };
  }

  try {
    let values: string[] = [];
    if (recordType === 'A') {
      values = await dns.resolve4(host);
    } else if (recordType === 'AAAA') {
      values = await dns.resolve6(host);
    } else if (recordType === 'CNAME') {
      values = await dns.resolveCname(host);
    } else if (recordType === 'TXT') {
      const txt = await dns.resolveTxt(host);
      values = txt.map((chunks) => chunks.join(''));
    } else if (recordType === 'MX') {
      const mx = await dns.resolveMx(host);
      values = mx.map((entry) => entry.exchange);
    }

    const responseTimeMs = Math.max(1, Math.round(performance.now() - start));
    if (values.length === 0) {
      return {
        ok: false,
        status: 'down',
        statusCode: null,
        responseTimeMs,
        errorMessage: `No ${recordType} records returned for ${host}`,
        tlsExpiresAt: null,
        tlsDaysRemaining: null,
      };
    }

    if (monitor.dnsExpectedValue && monitor.dnsExpectedValue.trim().length > 0) {
      const expected = monitor.dnsExpectedValue.trim().toLowerCase();
      const matched = values.some((v) => v.toLowerCase().includes(expected));
      if (!matched) {
        return {
          ok: false,
          status: 'down',
          statusCode: null,
          responseTimeMs,
          errorMessage: `Expected ${recordType} record "${monitor.dnsExpectedValue}", got [${values.join(', ')}]`,
          tlsExpiresAt: null,
          tlsDaysRemaining: null,
        };
      }
    }

    return {
      ok: true,
      status: 'up',
      statusCode: null,
      responseTimeMs,
      errorMessage: null,
      tlsExpiresAt: null,
      tlsDaysRemaining: null,
    };
  } catch (err) {
    return {
      ok: false,
      status: 'down',
      statusCode: null,
      responseTimeMs: Math.max(1, Math.round(performance.now() - start)),
      errorMessage: err instanceof Error ? err.message : 'DNS lookup failed',
      tlsExpiresAt: null,
      tlsDaysRemaining: null,
    };
  }
}

function computeP95(samples: number[]): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[index];
}

export function recordCheckAndRollupAtomic(params: {
  monitorId: string;
  status: 'up' | 'degraded' | 'down' | 'maintenance';
  statusCode: number | null;
  responseTimeMs: number | null;
  errorMessage: string | null;
  tlsDaysRemaining: number | null;
  downtimeDeltaSeconds: number;
  checkedAt: number;
}): void {
  const dateStr = formatUtcDate(params.checkedAt);

  const tx = sqlite.transaction(() => {
    db.insert(monitorChecks)
      .values({
        monitorId: params.monitorId,
        status: params.status,
        statusCode: params.statusCode,
        responseTimeMs: params.responseTimeMs,
        errorMessage: params.errorMessage,
        tlsDaysRemaining: params.tlsDaysRemaining,
        checkedAt: params.checkedAt,
      })
      .run();

    const existing = db
      .select()
      .from(monitorDailyStats)
      .where(
        and(
          eq(monitorDailyStats.monitorId, params.monitorId),
          eq(monitorDailyStats.date, dateStr),
        ),
      )
      .get();

    const isSuccess = params.status === 'up' || params.status === 'degraded' || params.status === 'maintenance';
    const isDegraded = params.status === 'degraded';
    const isFailed = params.status === 'down';
    const rt = params.responseTimeMs ?? 0;

    if (!existing) {
      const samples = params.responseTimeMs !== null ? [params.responseTimeMs] : [];
      db.insert(monitorDailyStats)
        .values({
          monitorId: params.monitorId,
          date: dateStr,
          totalChecks: 1,
          successfulChecks: isSuccess ? 1 : 0,
          degradedChecks: isDegraded ? 1 : 0,
          failedChecks: isFailed ? 1 : 0,
          downtimeSeconds: Math.min(86400, Math.max(0, params.downtimeDeltaSeconds)),
          totalResponseTimeMs: rt,
          avgResponseTimeMs: rt,
          p95ResponseTimeMs: rt,
          responseSamplesJson: JSON.stringify(samples),
          updatedAt: params.checkedAt,
        })
        .run();
    } else {
      const totalChecks = existing.totalChecks + 1;
      const successfulChecks = existing.successfulChecks + (isSuccess ? 1 : 0);
      const degradedChecks = existing.degradedChecks + (isDegraded ? 1 : 0);
      const failedChecks = existing.failedChecks + (isFailed ? 1 : 0);
      const downtimeSeconds = Math.min(
        86400,
        existing.downtimeSeconds + Math.max(0, params.downtimeDeltaSeconds),
      );
      const totalResponseTimeMs = existing.totalResponseTimeMs + rt;
      const avgResponseTimeMs = Math.round(totalResponseTimeMs / totalChecks);

      let samples: number[] = [];
      try {
        samples = JSON.parse(existing.responseSamplesJson) as number[];
      } catch {
        samples = [];
      }
      if (params.responseTimeMs !== null) {
        if (samples.length < 200) {
          samples.push(params.responseTimeMs);
        } else {
          // Reservoir sampling for accurate low-memory P95
          const idx = Math.floor(Math.random() * totalChecks);
          if (idx < 200) {
            samples[idx] = params.responseTimeMs;
          }
        }
      }
      const p95ResponseTimeMs = computeP95(samples);

      db.update(monitorDailyStats)
        .set({
          totalChecks,
          successfulChecks,
          degradedChecks,
          failedChecks,
          downtimeSeconds,
          totalResponseTimeMs,
          avgResponseTimeMs,
          p95ResponseTimeMs,
          responseSamplesJson: JSON.stringify(samples),
          updatedAt: params.checkedAt,
        })
        .where(eq(monitorDailyStats.id, existing.id))
        .run();
    }
  });

  tx();
}

async function isMonitorInSuppressedMaintenance(monitorId: string, now: number): Promise<boolean> {
  const rows = await db
    .select({
      suppressAlerts: maintenances.suppressAlerts,
      status: maintenances.status,
      scheduledStart: maintenances.scheduledStart,
      scheduledEnd: maintenances.scheduledEnd,
    })
    .from(maintenanceMonitors)
    .innerJoin(maintenances, eq(maintenanceMonitors.maintenanceId, maintenances.id))
    .where(
      and(
        eq(maintenanceMonitors.monitorId, monitorId),
        ne(maintenances.status, 'completed'),
        lte(maintenances.scheduledStart, now),
        gte(maintenances.scheduledEnd, now),
      ),
    );

  return rows.some((r) => r.suppressAlerts);
}

class MonitorEngine {
  private timers = new Map<string, NodeJS.Timeout>();
  private inFlight = new Set<string>();
  private semaphore = new Semaphore(config.maxConcurrentChecks);
  private pushWatchdogTimer: NodeJS.Timeout | null = null;
  private maintenanceSyncTimer: NodeJS.Timeout | null = null;
  private pruneTimer: NodeJS.Timeout | null = null;
  private running = false;

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;

    const allMonitors = await db.select().from(monitors);
    for (const monitor of allMonitors) {
      if (!monitor.paused && ACTIVE_TYPE_SET.has(monitor.type)) {
        const initialJitterMs = Math.floor(Math.random() * Math.min(5000, monitor.intervalSeconds * 250));
        this.scheduleMonitor(monitor.id, initialJitterMs);
      }
    }

    // Watchdog for Push (Heartbeat) monitors and Remote Agents every 15s
    this.pushWatchdogTimer = setInterval(() => {
      void this.checkPushHeartbeats();
      void this.checkOfflineAgents();
    }, 15_000);
    this.pushWatchdogTimer.unref();

    // Sync maintenance window statuses every 30s
    this.maintenanceSyncTimer = setInterval(() => {
      void this.syncMaintenanceStatuses();
    }, 30_000);
    this.maintenanceSyncTimer.unref();

    // Prune raw monitor_checks older than retention period every 6 hours
    void this.pruneOldChecks();
    this.pruneTimer = setInterval(() => {
      void this.pruneOldChecks();
    }, 6 * 60 * 60 * 1000);
    this.pruneTimer.unref();
  }

  stop(): void {
    this.running = false;
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
    if (this.pushWatchdogTimer) clearInterval(this.pushWatchdogTimer);
    if (this.maintenanceSyncTimer) clearInterval(this.maintenanceSyncTimer);
    if (this.pruneTimer) clearInterval(this.pruneTimer);
  }

  scheduleMonitor(monitorId: string, delayMs: number): void {
    if (!this.running) return;
    this.unscheduleMonitor(monitorId);
    const timer = setTimeout(() => {
      void this.runScheduledMonitor(monitorId);
    }, Math.max(500, delayMs));
    timer.unref();
    this.timers.set(monitorId, timer);
  }

  unscheduleMonitor(monitorId: string): void {
    const existing = this.timers.get(monitorId);
    if (existing) {
      clearTimeout(existing);
      this.timers.delete(monitorId);
    }
  }

  async reloadMonitor(monitorId: string): Promise<void> {
    this.unscheduleMonitor(monitorId);
    const [monitor] = await db.select().from(monitors).where(eq(monitors.id, monitorId)).limit(1);
    if (!monitor || monitor.paused) return;
    if (ACTIVE_TYPE_SET.has(monitor.type)) {
      this.scheduleMonitor(monitor.id, 1000);
    }
  }

  async triggerCheckNow(monitorId: string): Promise<void> {
    await this.executeMonitorCheck(monitorId);
  }

  private async runScheduledMonitor(monitorId: string): Promise<void> {
    if (!this.running) return;
    const nextDelayMs = await this.executeMonitorCheck(monitorId);
    if (nextDelayMs !== null && this.running) {
      this.scheduleMonitor(monitorId, nextDelayMs);
    }
  }

  private async executeMonitorCheck(monitorId: string): Promise<number | null> {
    if (this.inFlight.has(monitorId)) {
      return 5000;
    }

    const [monitor] = await db.select().from(monitors).where(eq(monitors.id, monitorId)).limit(1);
    if (!monitor || monitor.paused || !ACTIVE_TYPE_SET.has(monitor.type)) {
      return null;
    }

    this.inFlight.add(monitorId);
    await this.semaphore.acquire();

    try {
      const now = Date.now();
      const inMaintenance = await isMonitorInSuppressedMaintenance(monitor.id, now);

      let result: CheckExecutionResult;
      switch (monitor.type) {
        case 'http':
          result = await executeHttpCheck(monitor);
          break;
        case 'tcp':
          result = await executeTcpCheck(monitor);
          break;
        case 'dns':
          result = await executeDnsCheck(monitor);
          break;
        case 'ping':
          result = await executePingCheck(monitor);
          break;
        case 'docker':
          result = await executeDockerCheck(monitor);
          break;
        case 'postgres':
          result = await executePostgresCheck(monitor);
          break;
        case 'mysql':
          result = await executeMysqlCheck(monitor);
          break;
        case 'redis':
          result = await executeRedisCheck(monitor);
          break;
        case 'mongodb':
          result = await executeMongoCheck(monitor);
          break;
        case 'mssql':
          result = await executeMssqlCheck(monitor);
          break;
        case 'mqtt':
          result = await executeMqttCheck(monitor);
          break;
        case 'grpc':
          result = await executeGrpcCheck(monitor);
          break;
        default:
          return null;
      }

      const previousStatus = monitor.status as MonitorStatus;
      let nextStatus: MonitorStatus = previousStatus;
      let consecutiveFailures = monitor.consecutiveFailures;
      let consecutiveSuccesses = monitor.consecutiveSuccesses;
      let retrySoon = false;

      if (inMaintenance) {
        nextStatus = 'maintenance';
        consecutiveFailures = 0;
        consecutiveSuccesses = 0;
      } else if (!result.ok) {
        consecutiveFailures += 1;
        consecutiveSuccesses = 0;
        if (consecutiveFailures >= monitor.retryCount) {
          nextStatus = 'down';
        } else {
          // Stay in previous status while retrying to prevent false positives
          retrySoon = true;
        }
      } else {
        consecutiveFailures = 0;
        consecutiveSuccesses += 1;
        if (previousStatus === 'down') {
          // Require 2 consecutive successes to recover from down
          if (consecutiveSuccesses >= 2) {
            nextStatus = result.status;
          } else {
            retrySoon = true;
          }
        } else {
          nextStatus = result.status;
        }
      }

      const statusChanged = nextStatus !== previousStatus;
      const elapsedSec = monitor.lastCheckedAt
        ? Math.min(monitor.intervalSeconds * 2, Math.max(1, Math.round((now - monitor.lastCheckedAt) / 1000)))
        : monitor.intervalSeconds;

      const recordedStatus: 'up' | 'degraded' | 'down' | 'maintenance' = inMaintenance
        ? 'maintenance'
        : nextStatus === 'down'
          ? 'down'
          : result.status;

      const downtimeDelta = recordedStatus === 'down' ? elapsedSec : 0;

      recordCheckAndRollupAtomic({
        monitorId: monitor.id,
        status: recordedStatus,
        statusCode: result.statusCode,
        responseTimeMs: result.responseTimeMs,
        errorMessage: result.errorMessage,
        tlsDaysRemaining: result.tlsDaysRemaining,
        downtimeDeltaSeconds: downtimeDelta,
        checkedAt: now,
      });

      await db
        .update(monitors)
        .set({
          status: nextStatus,
          consecutiveFailures,
          consecutiveSuccesses,
          lastCheckedAt: now,
          lastResponseTimeMs: result.responseTimeMs,
          lastError: result.errorMessage,
          tlsExpiresAt: result.tlsExpiresAt ?? monitor.tlsExpiresAt,
          statusChangedAt: statusChanged ? now : monitor.statusChangedAt,
          updatedAt: now,
        })
        .where(eq(monitors.id, monitor.id));

      sseHub.broadcast('monitor.checked', {
        monitorId: monitor.id,
        status: nextStatus,
        responseTimeMs: result.responseTimeMs,
        statusCode: result.statusCode,
        error: result.errorMessage,
        checkedAt: now,
      });

      if (statusChanged && !inMaintenance) {
        sseHub.broadcast('monitor.status', {
          monitorId: monitor.id,
          name: monitor.name,
          previousStatus,
          status: nextStatus,
          error: result.errorMessage,
        });

        const targetLabel = monitor.url || (monitor.host ? `${monitor.host}${monitor.port ? `:${monitor.port}` : ''}` : undefined);

        if (nextStatus === 'down') {
          void sendMonitorAlert(monitor.id, {
            event: 'monitor.down',
            title: `${monitor.name} is DOWN`,
            message: `${monitor.name} failed ${monitor.retryCount} consecutive checks.`,
            severity: 'critical',
            monitorName: monitor.name,
            target: targetLabel,
            responseTimeMs: result.responseTimeMs,
            error: result.errorMessage,
            timestamp: now,
          });
          if (monitor.autoIncident) {
            void handleAutoIncidentOpen(monitor.id, monitor.name, result.errorMessage);
          }
        } else if (previousStatus === 'down' && (nextStatus === 'up' || nextStatus === 'degraded')) {
          void sendMonitorAlert(monitor.id, {
            event: 'monitor.up',
            title: `${monitor.name} is UP`,
            message: `${monitor.name} has recovered after 2 consecutive healthy checks.`,
            severity: 'ok',
            monitorName: monitor.name,
            target: targetLabel,
            responseTimeMs: result.responseTimeMs,
            timestamp: now,
          });
          if (monitor.autoIncident) {
            void handleAutoIncidentResolve(monitor.id, monitor.name);
          }
        } else if (nextStatus === 'degraded' && previousStatus !== 'degraded') {
          void sendMonitorAlert(monitor.id, {
            event: 'monitor.degraded',
            title: `${monitor.name} is DEGRADED`,
            message: `Response time (${result.responseTimeMs}ms) exceeded threshold (${monitor.degradedThresholdMs}ms).`,
            severity: 'warning',
            monitorName: monitor.name,
            target: targetLabel,
            responseTimeMs: result.responseTimeMs,
            timestamp: now,
          });
        }
      }

      // TLS Expiry warning (at most once per 24h)
      if (
        result.tlsDaysRemaining !== null &&
        monitor.tlsExpiryWarnDays !== null &&
        result.tlsDaysRemaining <= monitor.tlsExpiryWarnDays &&
        (!monitor.tlsLastWarnedAt || now - monitor.tlsLastWarnedAt > 86_400_000)
      ) {
        await db
          .update(monitors)
          .set({ tlsLastWarnedAt: now })
          .where(eq(monitors.id, monitor.id));

        void sendMonitorAlert(monitor.id, {
          event: 'tls.expiring',
          title: `TLS certificate expiring soon: ${monitor.name}`,
          message: `The TLS certificate for ${monitor.url} expires in ${result.tlsDaysRemaining} day(s).`,
          severity: 'warning',
          monitorName: monitor.name,
          target: monitor.url || undefined,
          timestamp: now,
        });
      }

      if (retrySoon) {
        return monitor.retryIntervalSeconds * 1000;
      }

      const baseMs = monitor.intervalSeconds * 1000;
      const jitter = Math.round((Math.random() - 0.5) * Math.min(2000, baseMs * 0.1));
      return Math.max(5000, baseMs + jitter);
    } finally {
      this.semaphore.release();
      this.inFlight.delete(monitorId);
    }
  }

  async handlePushHeartbeat(token: string, responseTimeMs?: number, message?: string): Promise<boolean> {
    const [monitor] = await db
      .select()
      .from(monitors)
      .where(and(eq(monitors.pushToken, token), eq(monitors.type, 'push')))
      .limit(1);

    if (!monitor || monitor.paused) {
      return false;
    }

    const now = Date.now();
    const previousStatus = monitor.status as MonitorStatus;
    const inMaintenance = await isMonitorInSuppressedMaintenance(monitor.id, now);
    const nextStatus: MonitorStatus = inMaintenance ? 'maintenance' : 'up';

    recordCheckAndRollupAtomic({
      monitorId: monitor.id,
      status: nextStatus === 'maintenance' ? 'maintenance' : 'up',
      statusCode: 200,
      responseTimeMs: responseTimeMs ?? 0,
      errorMessage: message ?? null,
      tlsDaysRemaining: null,
      downtimeDeltaSeconds: 0,
      checkedAt: now,
    });

    await db
      .update(monitors)
      .set({
        status: nextStatus,
        lastPushAt: now,
        lastCheckedAt: now,
        lastResponseTimeMs: responseTimeMs ?? 0,
        lastError: null,
        consecutiveFailures: 0,
        consecutiveSuccesses: 2,
        statusChangedAt: previousStatus !== nextStatus ? now : monitor.statusChangedAt,
        updatedAt: now,
      })
      .where(eq(monitors.id, monitor.id));

    sseHub.broadcast('monitor.checked', {
      monitorId: monitor.id,
      status: nextStatus,
      responseTimeMs: responseTimeMs ?? 0,
      checkedAt: now,
    });

    if (previousStatus === 'down' && nextStatus === 'up') {
      void sendMonitorAlert(monitor.id, {
        event: 'monitor.up',
        title: `${monitor.name} heartbeat resumed`,
        message: `${monitor.name} received a heartbeat ping and is back online.`,
        severity: 'ok',
        monitorName: monitor.name,
        timestamp: now,
      });
      if (monitor.autoIncident) {
        void handleAutoIncidentResolve(monitor.id, monitor.name);
      }
    }

    return true;
  }

  async handleIncomingWebhook(
    token: string,
    status: 'up' | 'degraded' | 'down',
    message?: string,
    responseTimeMs?: number,
  ): Promise<boolean> {
    const [monitor] = await db
      .select()
      .from(monitors)
      .where(and(eq(monitors.pushToken, token), eq(monitors.type, 'webhook')))
      .limit(1);

    if (!monitor || monitor.paused) {
      return false;
    }

    const now = Date.now();
    const previousStatus = monitor.status as MonitorStatus;
    const inMaintenance = await isMonitorInSuppressedMaintenance(monitor.id, now);
    const nextStatus: MonitorStatus = inMaintenance ? 'maintenance' : status;

    const elapsedSec = monitor.lastCheckedAt
      ? Math.min(3600, Math.max(1, Math.round((now - monitor.lastCheckedAt) / 1000)))
      : 60;

    recordCheckAndRollupAtomic({
      monitorId: monitor.id,
      status: nextStatus === 'maintenance' ? 'maintenance' : status,
      statusCode: null,
      responseTimeMs: responseTimeMs ?? null,
      errorMessage: status === 'down' ? message || 'Reported down via webhook' : null,
      tlsDaysRemaining: null,
      downtimeDeltaSeconds: nextStatus === 'down' ? elapsedSec : 0,
      checkedAt: now,
    });

    await db
      .update(monitors)
      .set({
        status: nextStatus,
        lastCheckedAt: now,
        lastResponseTimeMs: responseTimeMs ?? monitor.lastResponseTimeMs,
        lastError: status === 'down' ? message || 'Reported down via webhook' : null,
        statusChangedAt: previousStatus !== nextStatus ? now : monitor.statusChangedAt,
        updatedAt: now,
      })
      .where(eq(monitors.id, monitor.id));

    sseHub.broadcast('monitor.checked', {
      monitorId: monitor.id,
      status: nextStatus,
      responseTimeMs: responseTimeMs ?? null,
      checkedAt: now,
    });

    if (!inMaintenance && previousStatus !== nextStatus) {
      if (nextStatus === 'down') {
        void sendMonitorAlert(monitor.id, {
          event: 'monitor.down',
          title: `${monitor.name} reported DOWN`,
          message: message || 'Status updated to DOWN via incoming webhook.',
          severity: 'critical',
          monitorName: monitor.name,
          error: message || null,
          timestamp: now,
        });
        if (monitor.autoIncident) {
          void handleAutoIncidentOpen(monitor.id, monitor.name, message || null);
        }
      } else if (previousStatus === 'down' && nextStatus === 'up') {
        void sendMonitorAlert(monitor.id, {
          event: 'monitor.up',
          title: `${monitor.name} reported UP`,
          message: message || 'Status updated to UP via incoming webhook.',
          severity: 'ok',
          monitorName: monitor.name,
          timestamp: now,
        });
        if (monitor.autoIncident) {
          void handleAutoIncidentResolve(monitor.id, monitor.name);
        }
      }
    }

    return true;
  }

  evaluateAgentDockerStatus(
    agentName: string,
    serviceName: string,
    containers: DiscoveredDockerContainer[],
  ): { status: 'up' | 'degraded' | 'down'; error: string | null } {
    const clean = (v: string) => v.replace(/^\/+/, '').trim();
    const target = clean(serviceName);
    // Match strictly by stable container name first so container recreations (--force-recreate) never cause false downtime
    const match =
      containers.find((c) => clean(c.name) === target) ??
      containers.find((c) => c.id === target);
    if (!match) {
      return { status: 'down', error: `Container "${target}" not found on agent ${agentName}` };
    }
    const st = (match.state || '').toLowerCase();
    if (st === 'running') {
      if ((match.health || '').toLowerCase() === 'unhealthy') {
        return {
          status: 'degraded',
          error: `Container "${target}" is unhealthy${match.statusText ? ` (${match.statusText})` : ''}`,
        };
      }
      return { status: 'up', error: null };
    }
    if (st === 'restarting') {
      return { status: 'degraded', error: `Container "${target}" is restarting` };
    }
    return {
      status: 'down',
      error: `Container "${target}" is ${st || 'stopped'}${match.statusText ? ` (${match.statusText})` : ''}`,
    };
  }

  evaluateAgentSystemdStatus(
    agentName: string,
    serviceName: string,
    services: DiscoveredSystemdService[],
  ): { status: 'up' | 'degraded' | 'down'; error: string | null } {
    const normalized = serviceName.endsWith('.service') ? serviceName : `${serviceName}.service`;
    const match = services.find((s) => s.name === serviceName || s.name === normalized);
    if (!match) {
      return { status: 'down', error: `Service "${serviceName}" not found on agent ${agentName}` };
    }
    const active = (match.activeState || '').toLowerCase();
    const sub = (match.subState || '').toLowerCase();
    if (active === 'active') {
      return { status: 'up', error: null };
    }
    if (active === 'reloading' || active === 'activating') {
      return { status: 'degraded', error: `Service "${serviceName}" is ${active} (${sub || 'starting'})` };
    }
    return {
      status: 'down',
      error: `Service "${serviceName}" is ${active || 'inactive'}${sub ? ` (${sub})` : ''}`,
    };
  }

  async applyAgentMonitorEvaluation(
    monitor: typeof monitors.$inferSelect,
    evalStatus: 'up' | 'degraded' | 'down',
    errorMsg: string | null,
    downtimeDeltaSeconds: number,
    now: number,
    options?: { suppressAlerts?: boolean },
  ): Promise<void> {
    const previousStatus = monitor.status as MonitorStatus;
    const inMaintenance = await isMonitorInSuppressedMaintenance(monitor.id, now);
    const nextStatus: MonitorStatus = inMaintenance ? 'maintenance' : evalStatus;

    recordCheckAndRollupAtomic({
      monitorId: monitor.id,
      status: nextStatus === 'maintenance' ? 'maintenance' : evalStatus,
      statusCode: null,
      responseTimeMs: null,
      errorMessage: nextStatus === 'up' ? null : errorMsg,
      tlsDaysRemaining: null,
      downtimeDeltaSeconds: nextStatus === 'down' ? downtimeDeltaSeconds : 0,
      checkedAt: now,
    });

    await db
      .update(monitors)
      .set({
        status: nextStatus,
        lastCheckedAt: now,
        lastPushAt: now,
        lastError: nextStatus === 'up' ? null : errorMsg,
        consecutiveFailures: nextStatus === 'down' ? monitor.consecutiveFailures + 1 : 0,
        consecutiveSuccesses: nextStatus === 'up' ? 2 : 0,
        statusChangedAt: previousStatus !== nextStatus ? now : monitor.statusChangedAt,
        updatedAt: now,
      })
      .where(eq(monitors.id, monitor.id));

    sseHub.broadcast('monitor.checked', {
      monitorId: monitor.id,
      status: nextStatus,
      responseTimeMs: null,
      checkedAt: now,
    });

    if (!inMaintenance && previousStatus !== nextStatus) {
      sseHub.broadcast('monitor.status', {
        monitorId: monitor.id,
        name: monitor.name,
        previousStatus,
        status: nextStatus,
        error: errorMsg,
      });

      if (options?.suppressAlerts) {
        return;
      }

      if (nextStatus === 'down') {
        void sendMonitorAlert(monitor.id, {
          event: 'monitor.down',
          title: `${monitor.name} is DOWN`,
          message: errorMsg || `${monitor.name} reported down by agent.`,
          severity: 'critical',
          monitorName: monitor.name,
          error: errorMsg,
          timestamp: now,
        });
        if (monitor.autoIncident) {
          void handleAutoIncidentOpen(monitor.id, monitor.name, errorMsg);
        }
      } else if (previousStatus === 'down' && (nextStatus === 'up' || nextStatus === 'degraded')) {
        void sendMonitorAlert(monitor.id, {
          event: 'monitor.up',
          title: `${monitor.name} is UP`,
          message: `${monitor.name} recovered and is healthy again.`,
          severity: 'ok',
          monitorName: monitor.name,
          timestamp: now,
        });
        if (monitor.autoIncident) {
          void handleAutoIncidentResolve(monitor.id, monitor.name);
        }
      } else if (nextStatus === 'degraded' && previousStatus !== 'degraded') {
        void sendMonitorAlert(monitor.id, {
          event: 'monitor.degraded',
          title: `${monitor.name} is DEGRADED`,
          message: errorMsg || `${monitor.name} is degraded.`,
          severity: 'warning',
          monitorName: monitor.name,
          error: errorMsg,
          timestamp: now,
        });
      }
    }
  }

  async handleAgentHeartbeatReport(
    agentId: string,
    agentName: string,
    discovered: AgentDiscoveredServices,
    intervalSeconds: number,
    options?: { suppressAlerts?: boolean },
  ): Promise<void> {
    const linked = await db
      .select()
      .from(monitors)
      .where(
        and(
          eq(monitors.host, agentId),
          eq(monitors.paused, false),
          inArray(monitors.type, ['agent_docker', 'agent_systemd']),
        ),
      );

    if (linked.length === 0) return;

    const now = Date.now();
    for (const monitor of linked) {
      const cfg = decryptJson<{ serviceName?: string; containerName?: string }>(
        monitor.configEncrypted,
        {},
      );
      const targetName = (cfg.serviceName || cfg.containerName || monitor.name).trim();
      const elapsedSec = monitor.lastCheckedAt
        ? Math.min(3600, Math.max(1, Math.round((now - monitor.lastCheckedAt) / 1000)))
        : Math.max(5, intervalSeconds);

      const evaluated =
        monitor.type === 'agent_docker'
          ? this.evaluateAgentDockerStatus(agentName, targetName, discovered.docker)
          : this.evaluateAgentSystemdStatus(agentName, targetName, discovered.systemd);

      await this.applyAgentMonitorEvaluation(
        monitor,
        evaluated.status,
        evaluated.error,
        elapsedSec,
        now,
        options,
      );
    }
  }

  private async checkOfflineAgents(): Promise<void> {
    const onlineAgents = await db
      .select()
      .from(agents)
      .where(eq(agents.status, 'online'));

    const now = Date.now();
    for (const agent of onlineAgents) {
      if (!agent.lastSeenAt) continue;
      const timeoutMs = Math.max(45, (agent.heartbeatIntervalSeconds || 15) * 3) * 1000;
      if (now - agent.lastSeenAt <= timeoutMs) continue;

      await db
        .update(agents)
        .set({ status: 'offline', updatedAt: now })
        .where(eq(agents.id, agent.id));

      sseHub.broadcast('agent.status', {
        agentId: agent.id,
        name: agent.name,
        status: 'offline',
      });

      const linked = await db
        .select()
        .from(monitors)
        .where(
          and(
            eq(monitors.host, agent.id),
            eq(monitors.paused, false),
            inArray(monitors.type, ['agent_docker', 'agent_systemd']),
          ),
        );

      const missedSec = Math.round((now - agent.lastSeenAt) / 1000);
      const errMsg = `Agent "${agent.name}" is offline (no heartbeat for ${missedSec}s)`;

      // Suppress individual service alerts/incidents to prevent alert storm; emit ONE node-level alert instead
      for (const monitor of linked) {
        await this.applyAgentMonitorEvaluation(monitor, 'down', errMsg, 15, now, {
          suppressAlerts: true,
        });
      }

      const affectedNames = linked
        .slice(0, 6)
        .map((m) => m.name)
        .join(', ');
      const suffix =
        linked.length > 0
          ? ` ${linked.length} watched service(s) affected (${affectedNames}${linked.length > 6 ? ', ...' : ''}). Per-service alerts suppressed to prevent alert storm.`
          : '';

      void sendGlobalAlert({
        event: 'monitor.down',
        title: `Agent "${agent.name}" is OFFLINE`,
        message: `Lost heartbeat from agent "${agent.name}" (${agent.hostname || agent.id}) for ${missedSec}s.${suffix}`,
        severity: 'critical',
        monitorName: `Agent: ${agent.name}`,
        target: agent.hostname || agent.id,
        error: errMsg,
        timestamp: now,
      });
    }
  }

  private async checkPushHeartbeats(): Promise<void> {
    const pushMonitors = await db
      .select()
      .from(monitors)
      .where(and(eq(monitors.type, 'push'), eq(monitors.paused, false)));

    const now = Date.now();
    for (const monitor of pushMonitors) {
      if (!monitor.lastPushAt) {
        // Never pinged yet -> stay pending
        continue;
      }
      const allowedGapMs = (monitor.intervalSeconds + (monitor.pushGraceSeconds ?? 60)) * 1000;
      if (now - monitor.lastPushAt <= allowedGapMs) {
        continue;
      }

      const inMaintenance = await isMonitorInSuppressedMaintenance(monitor.id, now);
      if (inMaintenance) continue;

      const previousStatus = monitor.status as MonitorStatus;
      const errMsg = `Heartbeat missed for more than ${Math.round(allowedGapMs / 1000)}s`;

      recordCheckAndRollupAtomic({
        monitorId: monitor.id,
        status: 'down',
        statusCode: null,
        responseTimeMs: null,
        errorMessage: errMsg,
        tlsDaysRemaining: null,
        downtimeDeltaSeconds: 15,
        checkedAt: now,
      });

      await db
        .update(monitors)
        .set({
          status: 'down',
          lastCheckedAt: now,
          lastError: errMsg,
          statusChangedAt: previousStatus !== 'down' ? now : monitor.statusChangedAt,
          updatedAt: now,
        })
        .where(eq(monitors.id, monitor.id));

      if (previousStatus !== 'down') {
        sseHub.broadcast('monitor.status', {
          monitorId: monitor.id,
          name: monitor.name,
          previousStatus,
          status: 'down',
          error: errMsg,
        });

        void sendMonitorAlert(monitor.id, {
          event: 'monitor.down',
          title: `${monitor.name} heartbeat missed`,
          message: errMsg,
          severity: 'critical',
          monitorName: monitor.name,
          timestamp: now,
        });

        if (monitor.autoIncident) {
          void handleAutoIncidentOpen(monitor.id, monitor.name, errMsg);
        }
      }
    }
  }

  private async syncMaintenanceStatuses(): Promise<void> {
    const now = Date.now();
    const active = await db
      .select()
      .from(maintenances)
      .where(ne(maintenances.status, 'completed'));

    for (const m of active) {
      if (now >= m.scheduledEnd && m.status !== 'completed') {
        await db
          .update(maintenances)
          .set({ status: 'completed', updatedAt: now })
          .where(eq(maintenances.id, m.id));
        sseHub.broadcast('maintenance.updated', { id: m.id, status: 'completed' });
      } else if (now >= m.scheduledStart && now < m.scheduledEnd && m.status === 'scheduled') {
        await db
          .update(maintenances)
          .set({ status: 'in_progress', updatedAt: now })
          .where(eq(maintenances.id, m.id));
        sseHub.broadcast('maintenance.updated', { id: m.id, status: 'in_progress' });
      }
    }
  }

  private async pruneOldChecks(): Promise<void> {
    try {
      const [retentionRow] = await db
        .select()
        .from(settings)
        .where(eq(settings.key, 'dataRetentionDays'))
        .limit(1);
      const retentionDays = Math.max(1, Math.min(30, Number(retentionRow?.value || 7)));
      const cutoff = Date.now() - retentionDays * 86_400_000;
      await db.delete(monitorChecks).where(lt(monitorChecks.checkedAt, cutoff));
    } catch (err) {
      console.error('[MonitorEngine] Failed to prune old checks:', err);
    }
  }
}

export const monitorEngine = new MonitorEngine();
