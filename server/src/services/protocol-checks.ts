import { execFile } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import { promisify } from 'node:util';
import * as grpc from '@grpc/grpc-js';
import { Redis } from 'ioredis';
import { MongoClient } from 'mongodb';
import mqtt from 'mqtt';
import mysql from 'mysql2/promise';
import pg from 'pg';
import { Connection as TediousConnection, Request as TediousRequest } from 'tedious';
import type { MonitorConfigInput } from '@statusdeck/shared';
import type { monitors } from '../db/schema.js';
import { decryptJson } from '../lib/crypto.js';
import { assertTargetAllowed } from '../lib/ssrf.js';

const execFileAsync = promisify(execFile);

export interface ProtocolCheckResult {
  ok: boolean;
  status: 'up' | 'degraded' | 'down';
  statusCode: number | null;
  responseTimeMs: number;
  errorMessage: string | null;
  tlsExpiresAt: number | null;
  tlsDaysRemaining: number | null;
}

function getMonitorConfig(monitor: typeof monitors.$inferSelect): MonitorConfigInput {
  return decryptJson<MonitorConfigInput>(monitor.configEncrypted, {});
}

function makeDegradedOrUp(
  monitor: typeof monitors.$inferSelect,
  responseTimeMs: number,
  statusCode: number | null = null,
): ProtocolCheckResult {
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
    tlsExpiresAt: null,
    tlsDaysRemaining: null,
  };
}

function makeDown(
  start: number,
  errorMessage: string,
  statusCode: number | null = null,
): ProtocolCheckResult {
  return {
    ok: false,
    status: 'down',
    statusCode,
    responseTimeMs: Math.max(1, Math.round(performance.now() - start)),
    errorMessage,
    tlsExpiresAt: null,
    tlsDaysRemaining: null,
  };
}

function extractHostFromConnectionString(connStr: string): string | null {
  try {
    const parsed = new URL(connStr);
    return parsed.hostname || null;
  } catch {
    return null;
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ─── 1. ICMP Ping ────────────────────────────────────────────────────────────

export async function executePingCheck(
  monitor: typeof monitors.$inferSelect,
): Promise<ProtocolCheckResult> {
  const start = performance.now();
  const host = monitor.host?.trim();
  if (!host) {
    return makeDown(start, 'Ping host is required');
  }
  if (!/^[a-zA-Z0-9._:-]+$/.test(host)) {
    return makeDown(start, 'Invalid ping host format');
  }

  const cfg = getMonitorConfig(monitor);
  const count = Math.min(5, Math.max(1, Number(cfg.packetCount) || 1));
  const timeoutSec = Math.max(1, Math.ceil(monitor.timeoutMs / 1000));

  try {
    await assertTargetAllowed(host);
    const isWin = process.platform === 'win32';
    const isMac = process.platform === 'darwin';
    const args = isWin
      ? ['-n', String(count), '-w', String(monitor.timeoutMs), host]
      : isMac
        ? ['-c', String(count), '-W', String(monitor.timeoutMs), host]
        : ['-c', String(count), '-W', String(timeoutSec), host];

    const { stdout } = await execFileAsync('ping', args, {
      timeout: monitor.timeoutMs + 2000,
      windowsHide: true,
    });

    // Parse RTT from ping output (e.g. time=12.4 ms, time<1ms, Average = 14ms)
    let rttMs = Math.max(1, Math.round(performance.now() - start));
    const avgMatch = stdout.match(/(?:avg|Average)\s*[=:]\s*([\d.]+)/i);
    const slashStats = stdout.match(/=\s*[\d.]+\/([\d.]+)\/[\d.]+/);
    const singleMatch = stdout.match(/time[=<]\s*([\d.]+)\s*ms/i);
    if (slashStats?.[1]) {
      rttMs = Math.max(1, Math.round(Number(slashStats[1])));
    } else if (avgMatch?.[1]) {
      rttMs = Math.max(1, Math.round(Number(avgMatch[1])));
    } else if (singleMatch?.[1]) {
      rttMs = Math.max(1, Math.round(Number(singleMatch[1])));
    }

    return makeDegradedOrUp(monitor, rttMs);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'ICMP ping failed';
    return makeDown(start, msg.split('\n')[0].slice(0, 300));
  }
}

// ─── 2. Docker Container ─────────────────────────────────────────────────────

export async function executeDockerCheck(
  monitor: typeof monitors.$inferSelect,
): Promise<ProtocolCheckResult> {
  const start = performance.now();
  const cfg = getMonitorConfig(monitor);
  const containerName = (cfg.containerName || monitor.host || '').trim();
  const dockerHost = (cfg.dockerHost || '/var/run/docker.sock').trim();

  if (!containerName) {
    return makeDown(start, 'Docker container name or ID is required');
  }

  try {
    const requestPath = `/containers/${encodeURIComponent(containerName)}/json`;
    const isSocket =
      dockerHost.startsWith('/') ||
      dockerHost.startsWith('unix://') ||
      dockerHost.startsWith('\\\\.\\pipe\\');

    let responseBody = '';
    let statusCode = 0;

    if (isSocket) {
      const socketPath = dockerHost.replace(/^unix:\/\//, '');
      const result = await new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
        const req = http.request(
          {
            socketPath,
            path: requestPath,
            method: 'GET',
            timeout: monitor.timeoutMs,
          },
          (res) => {
            let data = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => {
              if (data.length < 256_000) data += chunk;
            });
            res.on('end', () => resolve({ statusCode: res.statusCode || 0, body: data }));
          },
        );
        req.on('timeout', () => {
          req.destroy(new Error(`Docker socket timed out after ${monitor.timeoutMs}ms`));
        });
        req.on('error', reject);
        req.end();
      });
      statusCode = result.statusCode;
      responseBody = result.body;
    } else {
      const normalizedUrl = dockerHost.startsWith('tcp://')
        ? `http://${dockerHost.slice(6)}`
        : /^https?:\/\//i.test(dockerHost)
          ? dockerHost
          : `http://${dockerHost}`;
      const parsed = new URL(normalizedUrl);
      await assertTargetAllowed(parsed.hostname);
      const client = parsed.protocol === 'https:' ? https : http;
      const result = await new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
        const req = client.request(
          {
            hostname: parsed.hostname,
            port: parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 2376 : 2375,
            path: requestPath,
            method: 'GET',
            timeout: monitor.timeoutMs,
            rejectUnauthorized: !cfg.insecure,
          },
          (res) => {
            let data = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => {
              if (data.length < 256_000) data += chunk;
            });
            res.on('end', () => resolve({ statusCode: res.statusCode || 0, body: data }));
          },
        );
        req.on('timeout', () => {
          req.destroy(new Error(`Docker daemon request timed out after ${monitor.timeoutMs}ms`));
        });
        req.on('error', reject);
        req.end();
      });
      statusCode = result.statusCode;
      responseBody = result.body;
    }

    const responseTimeMs = Math.max(1, Math.round(performance.now() - start));

    if (statusCode === 404) {
      return makeDown(start, `Docker container "${containerName}" not found`, statusCode);
    }
    if (statusCode < 200 || statusCode >= 300) {
      return makeDown(start, `Docker API returned HTTP ${statusCode}`, statusCode);
    }

    const parsed = JSON.parse(responseBody) as {
      State?: {
        Status?: string;
        Running?: boolean;
        Paused?: boolean;
        Restarting?: boolean;
        Health?: {
          Status?: string;
          Log?: Array<{ Output?: string }>;
        };
      };
    };

    const state = parsed.State;
    if (!state || !state.Running) {
      return makeDown(
        start,
        `Container "${containerName}" is not running (status: ${state?.Status || 'unknown'})`,
        statusCode,
      );
    }
    if (state.Paused) {
      return makeDown(start, `Container "${containerName}" is paused`, statusCode);
    }
    if (state.Restarting) {
      return makeDown(start, `Container "${containerName}" is restarting`, statusCode);
    }

    const healthStatus = state.Health?.Status?.toLowerCase();
    if (healthStatus === 'unhealthy') {
      const lastLog = state.Health?.Log?.[state.Health.Log.length - 1]?.Output?.trim();
      return makeDown(
        start,
        lastLog
          ? `Container unhealthy: ${lastLog.slice(0, 220)}`
          : `Container "${containerName}" healthcheck is unhealthy`,
        statusCode,
      );
    }
    if (healthStatus === 'starting') {
      return {
        ok: true,
        status: 'degraded',
        statusCode,
        responseTimeMs,
        errorMessage: 'Container healthcheck is starting',
        tlsExpiresAt: null,
        tlsDaysRemaining: null,
      };
    }

    return makeDegradedOrUp(monitor, responseTimeMs, statusCode);
  } catch (err) {
    return makeDown(start, err instanceof Error ? err.message : 'Docker check failed');
  }
}

// ─── 3. PostgreSQL ───────────────────────────────────────────────────────────

export async function executePostgresCheck(
  monitor: typeof monitors.$inferSelect,
): Promise<ProtocolCheckResult> {
  const start = performance.now();
  const cfg = getMonitorConfig(monitor);
  const connStr = cfg.connectionString?.trim();
  const host = monitor.host?.trim();

  if (!connStr && !host) {
    return makeDown(start, 'PostgreSQL host or connection string is required');
  }

  let client: pg.Client | null = null;
  try {
    const targetHost = connStr ? extractHostFromConnectionString(connStr) : host;
    if (targetHost) await assertTargetAllowed(targetHost);

    client = connStr
      ? new pg.Client({
          connectionString: connStr,
          connectionTimeoutMillis: monitor.timeoutMs,
          query_timeout: monitor.timeoutMs,
          ssl: cfg.tls ? { rejectUnauthorized: !cfg.insecure } : undefined,
        })
      : new pg.Client({
          host,
          port: monitor.port || 5432,
          database: cfg.database || 'postgres',
          user: cfg.username || undefined,
          password: cfg.password || undefined,
          connectionTimeoutMillis: monitor.timeoutMs,
          query_timeout: monitor.timeoutMs,
          ssl: cfg.tls ? { rejectUnauthorized: !cfg.insecure } : undefined,
        });

    await withTimeout(
      (async () => {
        await client!.connect();
        await client!.query(cfg.query?.trim() || 'SELECT 1');
      })(),
      monitor.timeoutMs,
      'PostgreSQL check',
    );

    const responseTimeMs = Math.max(1, Math.round(performance.now() - start));
    return makeDegradedOrUp(monitor, responseTimeMs);
  } catch (err) {
    return makeDown(start, err instanceof Error ? err.message : 'PostgreSQL check failed');
  } finally {
    if (client) {
      await client.end().catch(() => undefined);
    }
  }
}

// ─── 4. MySQL / MariaDB ──────────────────────────────────────────────────────

export async function executeMysqlCheck(
  monitor: typeof monitors.$inferSelect,
): Promise<ProtocolCheckResult> {
  const start = performance.now();
  const cfg = getMonitorConfig(monitor);
  const connStr = cfg.connectionString?.trim();
  const host = monitor.host?.trim();

  if (!connStr && !host) {
    return makeDown(start, 'MySQL/MariaDB host or connection string is required');
  }

  let conn: mysql.Connection | null = null;
  try {
    const targetHost = connStr ? extractHostFromConnectionString(connStr) : host;
    if (targetHost) await assertTargetAllowed(targetHost);

    await withTimeout(
      (async () => {
        conn = connStr
          ? await mysql.createConnection(connStr)
          : await mysql.createConnection({
              host,
              port: monitor.port || 3306,
              user: cfg.username || undefined,
              password: cfg.password || undefined,
              database: cfg.database || undefined,
              connectTimeout: monitor.timeoutMs,
              ssl: cfg.tls ? { rejectUnauthorized: !cfg.insecure } : undefined,
            });
        await conn.query(cfg.query?.trim() || 'SELECT 1');
      })(),
      monitor.timeoutMs,
      'MySQL check',
    );

    const responseTimeMs = Math.max(1, Math.round(performance.now() - start));
    return makeDegradedOrUp(monitor, responseTimeMs);
  } catch (err) {
    return makeDown(start, err instanceof Error ? err.message : 'MySQL check failed');
  } finally {
    if (conn) {
      await (conn as mysql.Connection).end().catch(() => undefined);
    }
  }
}

// ─── 5. Redis ────────────────────────────────────────────────────────────────

export async function executeRedisCheck(
  monitor: typeof monitors.$inferSelect,
): Promise<ProtocolCheckResult> {
  const start = performance.now();
  const cfg = getMonitorConfig(monitor);
  const connStr = cfg.connectionString?.trim();
  const host = monitor.host?.trim();

  if (!connStr && !host) {
    return makeDown(start, 'Redis host or connection string is required');
  }

  let client: Redis | null = null;
  try {
    const targetHost = connStr ? extractHostFromConnectionString(connStr) : host;
    if (targetHost) await assertTargetAllowed(targetHost);

    const commonOpts = {
      lazyConnect: true,
      connectTimeout: monitor.timeoutMs,
      commandTimeout: monitor.timeoutMs,
      maxRetriesPerRequest: 0,
      enableOfflineQueue: false,
      retryStrategy: () => null,
    };

    client = connStr
      ? new Redis(connStr, commonOpts)
      : new Redis({
          ...commonOpts,
          host,
          port: monitor.port || 6379,
          username: cfg.username || undefined,
          password: cfg.password || undefined,
          tls: cfg.tls ? { rejectUnauthorized: !cfg.insecure } : undefined,
        });

    client.on('error', () => {
      // Handled via promise rejection
    });

    const pong = await withTimeout(
      (async () => {
        await client!.connect();
        return client!.ping();
      })(),
      monitor.timeoutMs,
      'Redis check',
    );

    if (String(pong).toUpperCase() !== 'PONG') {
      return makeDown(start, `Unexpected Redis PING response: ${String(pong)}`);
    }

    const responseTimeMs = Math.max(1, Math.round(performance.now() - start));
    return makeDegradedOrUp(monitor, responseTimeMs);
  } catch (err) {
    return makeDown(start, err instanceof Error ? err.message : 'Redis check failed');
  } finally {
    if (client) {
      try {
        client.disconnect();
      } catch {
        // ignore
      }
    }
  }
}

// ─── 6. MongoDB ──────────────────────────────────────────────────────────────

export async function executeMongoCheck(
  monitor: typeof monitors.$inferSelect,
): Promise<ProtocolCheckResult> {
  const start = performance.now();
  const cfg = getMonitorConfig(monitor);
  const connStr = cfg.connectionString?.trim();
  const host = monitor.host?.trim();

  if (!connStr && !host) {
    return makeDown(start, 'MongoDB connection string or host is required');
  }

  let uri = connStr || '';
  if (!uri && host) {
    const authPart = cfg.username
      ? `${encodeURIComponent(cfg.username)}:${encodeURIComponent(cfg.password || '')}@`
      : '';
    const dbPart = cfg.database ? `/${encodeURIComponent(cfg.database)}` : '/admin';
    uri = `mongodb://${authPart}${host}:${monitor.port || 27017}${dbPart}`;
  }

  let client: MongoClient | null = null;
  try {
    const targetHost = extractHostFromConnectionString(uri) || host;
    if (targetHost) await assertTargetAllowed(targetHost);

    client = new MongoClient(uri, {
      connectTimeoutMS: monitor.timeoutMs,
      serverSelectionTimeoutMS: monitor.timeoutMs,
      socketTimeoutMS: monitor.timeoutMs,
      maxPoolSize: 1,
      tls: cfg.tls ? true : undefined,
      tlsAllowInvalidCertificates: cfg.insecure ? true : undefined,
    });

    await withTimeout(
      (async () => {
        await client!.connect();
        await client!.db(cfg.database || 'admin').command({ ping: 1 });
      })(),
      monitor.timeoutMs,
      'MongoDB check',
    );

    const responseTimeMs = Math.max(1, Math.round(performance.now() - start));
    return makeDegradedOrUp(monitor, responseTimeMs);
  } catch (err) {
    return makeDown(start, err instanceof Error ? err.message : 'MongoDB check failed');
  } finally {
    if (client) {
      await client.close().catch(() => undefined);
    }
  }
}

// ─── 7. Microsoft SQL Server (MSSQL) ─────────────────────────────────────────

export async function executeMssqlCheck(
  monitor: typeof monitors.$inferSelect,
): Promise<ProtocolCheckResult> {
  const start = performance.now();
  const cfg = getMonitorConfig(monitor);

  let serverHost = monitor.host?.trim() || '';
  let port = monitor.port || 1433;
  let username = cfg.username || '';
  let password = cfg.password || '';
  let database = cfg.database || 'master';
  let encrypt = Boolean(cfg.tls);

  if (cfg.connectionString?.trim()) {
    try {
      const parsed = new URL(cfg.connectionString.trim());
      if (parsed.hostname) serverHost = parsed.hostname;
      if (parsed.port) port = Number(parsed.port);
      if (parsed.username) username = decodeURIComponent(parsed.username);
      if (parsed.password) password = decodeURIComponent(parsed.password);
      const dbPath = parsed.pathname.replace(/^\//, '');
      if (dbPath) database = dbPath;
      if (parsed.searchParams.get('encrypt') === 'true') encrypt = true;
    } catch {
      return makeDown(start, 'Invalid MSSQL connection string (expected mssql://user:pass@host:1433/db)');
    }
  }

  if (!serverHost) {
    return makeDown(start, 'MSSQL host or connection string is required');
  }

  try {
    await assertTargetAllowed(serverHost);

    await withTimeout(
      new Promise<void>((resolve, reject) => {
        let settled = false;
        const conn = new TediousConnection({
          server: serverHost,
          authentication: {
            type: 'default',
            options: {
              userName: username,
              password,
            },
          },
          options: {
            port,
            database,
            encrypt,
            trustServerCertificate: cfg.insecure ?? true,
            connectTimeout: monitor.timeoutMs,
            requestTimeout: monitor.timeoutMs,
          },
        });

        const finish = (err?: Error) => {
          if (settled) return;
          settled = true;
          try {
            conn.close();
          } catch {
            // ignore
          }
          if (err) reject(err);
          else resolve();
        };

        conn.on('connect', (err) => {
          if (err) {
            finish(err);
            return;
          }
          const req = new TediousRequest(cfg.query?.trim() || 'SELECT 1', (reqErr) => {
            if (reqErr) finish(reqErr);
            else finish();
          });
          conn.execSql(req);
        });

        conn.on('error', (err) => finish(err));
        conn.connect();
      }),
      monitor.timeoutMs,
      'MSSQL check',
    );

    const responseTimeMs = Math.max(1, Math.round(performance.now() - start));
    return makeDegradedOrUp(monitor, responseTimeMs);
  } catch (err) {
    return makeDown(start, err instanceof Error ? err.message : 'MSSQL check failed');
  }
}

// ─── 8. MQTT Broker ──────────────────────────────────────────────────────────

export async function executeMqttCheck(
  monitor: typeof monitors.$inferSelect,
): Promise<ProtocolCheckResult> {
  const start = performance.now();
  const cfg = getMonitorConfig(monitor);
  const host = monitor.host?.trim();

  if (!host) {
    return makeDown(start, 'MQTT broker hostname is required');
  }

  const useTls = Boolean(cfg.tls);
  const port = monitor.port || (useTls ? 8883 : 1883);
  const protocol = useTls ? 'mqtts' : 'mqtt';
  const brokerUrl = `${protocol}://${host}:${port}`;

  try {
    await assertTargetAllowed(host);

    await withTimeout(
      new Promise<void>((resolve, reject) => {
        let settled = false;
        const client = mqtt.connect(brokerUrl, {
          username: cfg.username || undefined,
          password: cfg.password || undefined,
          connectTimeout: monitor.timeoutMs,
          reconnectPeriod: 0,
          rejectUnauthorized: !cfg.insecure,
          clientId: `statusdeck_${Math.random().toString(16).slice(2, 10)}`,
        });

        const done = (err?: Error) => {
          if (settled) return;
          settled = true;
          try {
            client.end(true);
          } catch {
            // ignore
          }
          if (err) reject(err);
          else resolve();
        };

        client.on('connect', () => {
          const topic = cfg.topic?.trim();
          if (!topic) {
            done();
            return;
          }
          client.subscribe(topic, (subErr) => {
            if (subErr) {
              done(subErr);
            }
          });
        });

        client.on('message', (_topic, payloadBuf) => {
          const expected = cfg.successMessage?.trim();
          const text = payloadBuf.toString('utf8');
          if (expected && !text.includes(expected)) {
            done(new Error(`MQTT payload did not match expected "${expected}"`));
            return;
          }
          done();
        });

        client.on('error', (err) => done(err));
      }),
      monitor.timeoutMs,
      'MQTT check',
    );

    const responseTimeMs = Math.max(1, Math.round(performance.now() - start));
    return makeDegradedOrUp(monitor, responseTimeMs);
  } catch (err) {
    return makeDown(start, err instanceof Error ? err.message : 'MQTT check failed');
  }
}

// ─── 9. gRPC Health Check v1 (grpc.health.v1.Health/Check) ───────────────────

function encodeGrpcHealthRequest(serviceName: string): Buffer {
  if (!serviceName) return Buffer.alloc(0);
  const strBuf = Buffer.from(serviceName, 'utf8');
  // Protobuf field #1 (wire type 2 = length-delimited): tag = (1 << 3) | 2 = 0x0a
  const lenBytes: number[] = [];
  let len = strBuf.length;
  while (len > 0x7f) {
    lenBytes.push((len & 0x7f) | 0x80);
    len >>>= 7;
  }
  lenBytes.push(len);
  return Buffer.concat([Buffer.from([0x0a, ...lenBytes]), strBuf]);
}

function decodeGrpcHealthResponse(buf: Buffer): number {
  // Protobuf field #1 (wire type 0 = varint): tag = (1 << 3) | 0 = 0x08
  let i = 0;
  while (i < buf.length) {
    const tag = buf[i++];
    const fieldNumber = tag >>> 3;
    const wireType = tag & 0x07;
    if (wireType === 0) {
      let value = 0;
      let shift = 0;
      while (i < buf.length) {
        const b = buf[i++];
        value |= (b & 0x7f) << shift;
        if ((b & 0x80) === 0) break;
        shift += 7;
      }
      if (fieldNumber === 1) return value;
    } else if (wireType === 2) {
      let len = 0;
      let shift = 0;
      while (i < buf.length) {
        const b = buf[i++];
        len |= (b & 0x7f) << shift;
        if ((b & 0x80) === 0) break;
        shift += 7;
      }
      i += len;
    } else {
      break;
    }
  }
  return 0; // UNKNOWN
}

export async function executeGrpcCheck(
  monitor: typeof monitors.$inferSelect,
): Promise<ProtocolCheckResult> {
  const start = performance.now();
  const cfg = getMonitorConfig(monitor);
  const host = monitor.host?.trim();
  const port = monitor.port || (cfg.tls ? 443 : 50051);

  if (!host) {
    return makeDown(start, 'gRPC hostname is required');
  }

  let client: grpc.Client | null = null;
  try {
    await assertTargetAllowed(host);
    const target = `${host}:${port}`;
    const creds = cfg.tls
      ? grpc.credentials.createSsl(
          null,
          null,
          null,
          cfg.insecure ? { checkServerIdentity: () => undefined } : undefined,
        )
      : grpc.credentials.createInsecure();

    client = new grpc.Client(target, creds);
    const serviceName = cfg.serviceName?.trim() || '';
    const deadline = new Date(Date.now() + monitor.timeoutMs);

    const servingStatus = await new Promise<number>((resolve, reject) => {
      client!.makeUnaryRequest<string, number>(
        '/grpc.health.v1.Health/Check',
        (arg) => encodeGrpcHealthRequest(arg),
        (buf) => decodeGrpcHealthResponse(buf),
        serviceName,
        new grpc.Metadata(),
        { deadline },
        (err, response) => {
          if (err) reject(err);
          else resolve(response ?? 0);
        },
      );
    });

    // ServingStatus enum: 0=UNKNOWN, 1=SERVING, 2=NOT_SERVING, 3=SERVICE_UNKNOWN
    if (servingStatus !== 1) {
      const names: Record<number, string> = {
        0: 'UNKNOWN',
        2: 'NOT_SERVING',
        3: 'SERVICE_UNKNOWN',
      };
      return makeDown(
        start,
        `gRPC health status is ${names[servingStatus] || String(servingStatus)} (expected SERVING)`,
      );
    }

    const responseTimeMs = Math.max(1, Math.round(performance.now() - start));
    return makeDegradedOrUp(monitor, responseTimeMs);
  } catch (err) {
    return makeDown(start, err instanceof Error ? err.message : 'gRPC health check failed');
  } finally {
    if (client) {
      try {
        client.close();
      } catch {
        // ignore
      }
    }
  }
}
