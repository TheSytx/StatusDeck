import dns from 'node:dns/promises';
import net from 'node:net';
import type { Request } from 'express';
import { eq } from 'drizzle-orm';
import {
  DOMAIN_PROVIDERS,
  type DomainConfigSummary,
  type DomainProvider,
  type DomainProviderStatus,
  type DomainReachabilityResult,
  type DomainSyncResult,
  type DomainVerificationRecord,
  type DomainVerifyResponse,
} from '@statusdeck/shared';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { settings, statusPages } from '../db/schema.js';
import { decryptSecret, timingSafeStringEqual } from '../lib/crypto.js';

const CF_API_BASE = 'https://api.cloudflare.com/client/v4';
const DOMAIN_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export interface DomainSettings {
  domainProvider: DomainProvider;
  domainCnameTarget: string;
  domainAdminHostname: string;
  publicBaseUrl: string;
  cfApiToken: string;
  cfAccountId: string;
  cfTunnelId: string;
  cfTunnelServiceUrl: string;
  cfAutoDns: boolean;
  cfZoneId: string;
}

export function normalizeHostname(raw: string | null | undefined): string {
  if (!raw) return '';
  let val = raw.trim().toLowerCase();
  if (!val) return '';
  if (val.includes('://')) {
    try {
      val = new URL(val).hostname.toLowerCase();
    } catch {
      val = val.replace(/^[a-z]+:\/\//, '');
    }
  }
  val = val.split('/')[0] ?? '';
  val = val.replace(/:\d+$/, '');
  val = val.replace(/\.+$/, '');
  return val;
}

export function isValidDomainName(hostname: string): boolean {
  if (!hostname || hostname.length > 253) return false;
  return DOMAIN_REGEX.test(hostname);
}

export async function getDomainSettings(): Promise<DomainSettings> {
  const rows = await db.select().from(settings);
  const raw: Record<string, string> = {};

  for (const row of rows) {
    if (row.encrypted) {
      try {
        raw[row.key] = decryptSecret(row.value);
      } catch {
        raw[row.key] = '';
      }
    } else {
      raw[row.key] = row.value;
    }
  }

  const providerRaw = raw.domainProvider as DomainProvider | undefined;
  const domainProvider: DomainProvider =
    providerRaw && (DOMAIN_PROVIDERS as readonly string[]).includes(providerRaw)
      ? providerRaw
      : 'manual';

  return {
    domainProvider,
    domainCnameTarget: normalizeHostname(raw.domainCnameTarget || config.publicCnameTarget),
    domainAdminHostname: normalizeHostname(raw.domainAdminHostname),
    publicBaseUrl: raw.publicBaseUrl || '',
    cfApiToken: (raw.cfApiToken || '').trim(),
    cfAccountId: (raw.cfAccountId || '').trim(),
    cfTunnelId: (raw.cfTunnelId || '').trim(),
    cfTunnelServiceUrl: (raw.cfTunnelServiceUrl || 'http://statusdeck:3000').trim(),
    cfAutoDns: raw.cfAutoDns !== undefined ? raw.cfAutoDns === 'true' : true,
    cfZoneId: (raw.cfZoneId || '').trim(),
  };
}

export function getEffectiveCnameTarget(s: DomainSettings): string | null {
  if (s.domainCnameTarget) return s.domainCnameTarget;
  if (s.domainProvider === 'cloudflare_tunnel' && s.cfTunnelId) {
    return `${s.cfTunnelId}.cfargotunnel.com`;
  }
  if (config.publicCnameTarget) return normalizeHostname(config.publicCnameTarget);
  return null;
}

export function isCloudflareConfigured(s: DomainSettings): boolean {
  if (!s.cfApiToken) return false;
  if (s.domainProvider === 'cloudflare_tunnel') {
    return Boolean(s.cfAccountId && s.cfTunnelId);
  }
  if (s.domainProvider === 'cloudflare_saas') {
    return Boolean(s.cfZoneId);
  }
  return false;
}

export async function getDomainConfigSummary(): Promise<DomainConfigSummary> {
  const s = await getDomainSettings();
  return {
    provider: s.domainProvider,
    cnameTarget: getEffectiveCnameTarget(s),
    adminHostname: s.domainAdminHostname || normalizeHostname(s.publicBaseUrl) || null,
    cloudflareConfigured: isCloudflareConfigured(s),
    cfAutoDns: s.cfAutoDns,
  };
}

function isPrivateOrLoopbackIp(rawIp: string | undefined): boolean {
  if (!rawIp) return false;
  const ip = rawIp.startsWith('::ffff:') ? rawIp.slice(7) : rawIp;
  if (ip === '127.0.0.1' || ip === '::1') return true;
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:');
  }
  return false;
}

export function isInternalTlsCheckRequest(req: Request): boolean {
  if (config.tlsCheckSecret) {
    const providedHeader = req.headers['x-tls-check-secret'];
    const providedQuery = typeof req.query.secret === 'string' ? req.query.secret : '';
    const candidate =
      (typeof providedHeader === 'string' ? providedHeader : '') || providedQuery;
    if (candidate && timingSafeStringEqual(candidate, config.tlsCheckSecret)) {
      return true;
    }
    return false;
  }

  // Reject externally proxied requests to prevent public enumeration of domains
  if (req.headers['x-forwarded-for']) {
    return false;
  }
  return isPrivateOrLoopbackIp(req.socket.remoteAddress);
}

export async function isAllowedTlsDomain(rawDomain: string | undefined): Promise<boolean> {
  const host = normalizeHostname(rawDomain);
  if (!isValidDomainName(host)) return false;

  const s = await getDomainSettings();
  const allowedStatic = new Set<string>();

  if (s.domainAdminHostname) allowedStatic.add(s.domainAdminHostname);
  if (s.domainCnameTarget) allowedStatic.add(s.domainCnameTarget);
  if (config.publicCnameTarget) allowedStatic.add(normalizeHostname(config.publicCnameTarget));
  const publicBaseHost = normalizeHostname(s.publicBaseUrl);
  if (publicBaseHost && isValidDomainName(publicBaseHost)) {
    allowedStatic.add(publicBaseHost);
  }

  if (allowedStatic.has(host)) {
    return true;
  }

  const [page] = await db
    .select({ id: statusPages.id, isPublic: statusPages.isPublic })
    .from(statusPages)
    .where(eq(statusPages.customDomain, host))
    .limit(1);

  return Boolean(page && page.isPublic);
}

interface CloudflareApiEnvelope<T> {
  success: boolean;
  errors?: Array<{ code: number; message: string }>;
  result?: T;
}

async function cfRequest<T>(
  token: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);

  try {
    const res = await fetch(`${CF_API_BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    const json = (await res.json().catch(() => null)) as CloudflareApiEnvelope<T> | null;
    if (!res.ok || !json?.success) {
      const errMsg =
        json?.errors?.map((e) => `${e.message} (${e.code})`).join('; ') ||
        `Cloudflare API HTTP ${res.status}`;
      throw new Error(errMsg);
    }

    return json.result as T;
  } finally {
    clearTimeout(timeout);
  }
}

interface CfIngressRule {
  hostname?: string;
  path?: string;
  service: string;
  originRequest?: Record<string, unknown>;
}

interface CfTunnelConfigResult {
  config?: {
    ingress?: CfIngressRule[];
    [key: string]: unknown;
  };
}

interface CfZoneSummary {
  id: string;
  name: string;
}

interface CfDnsRecord {
  id: string;
  type: string;
  name: string;
  content: string;
  proxied?: boolean;
}

interface CfCustomHostnameRecord {
  id: string;
  hostname: string;
  status?: string;
  verification_errors?: string[];
  ownership_verification?: {
    type?: string;
    name?: string;
    value?: string;
  };
  ownership_verification_http?: {
    http_url?: string;
    http_body?: string;
  };
  ssl?: {
    status?: string;
    method?: string;
    validation_errors?: Array<{ message?: string }>;
    validation_records?: Array<{
      txt_name?: string;
      txt_value?: string;
      http_url?: string;
      http_body?: string;
      cname?: string;
      cname_target?: string;
    }>;
  };
}

function extractSaasVerificationRecords(rec: CfCustomHostnameRecord): DomainVerificationRecord[] {
  const out: DomainVerificationRecord[] = [];
  const seen = new Set<string>();
  const pushUnique = (item: DomainVerificationRecord) => {
    const key = `${item.type}:${item.name}:${item.value}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  };

  if (rec.ownership_verification?.name && rec.ownership_verification?.value) {
    pushUnique({
      type: 'TXT',
      name: rec.ownership_verification.name,
      value: rec.ownership_verification.value,
      purpose: 'Hostname ownership verification',
    });
  }

  for (const v of rec.ssl?.validation_records ?? []) {
    if (v.txt_name && v.txt_value) {
      pushUnique({
        type: 'TXT',
        name: v.txt_name,
        value: v.txt_value,
        purpose: 'SSL certificate validation (DCV)',
      });
    } else if (v.cname && v.cname_target) {
      pushUnique({
        type: 'CNAME',
        name: v.cname,
        value: v.cname_target,
        purpose: 'SSL certificate validation (DCV)',
      });
    } else if (v.http_url && v.http_body) {
      pushUnique({
        type: 'HTTP',
        name: v.http_url,
        value: v.http_body,
        purpose: 'SSL HTTP validation',
      });
    }
  }

  return out;
}

async function findMatchingCloudflareZone(
  token: string,
  hostname: string,
): Promise<CfZoneSummary | null> {
  const labels = hostname.split('.');
  // Try increasingly broader parent domains (e.g. a.b.example.com -> b.example.com -> example.com)
  for (let i = 0; i <= labels.length - 2; i++) {
    const candidate = labels.slice(i).join('.');
    try {
      const zones = await cfRequest<CfZoneSummary[]>(
        token,
        'GET',
        `/zones?name=${encodeURIComponent(candidate)}&status=active&per_page=1`,
      );
      if (Array.isArray(zones) && zones.length > 0) {
        return zones[0];
      }
    } catch {
      // Token may lack Zone:Read permissions; stop silently and fall back
      return null;
    }
  }
  return null;
}

async function syncTunnelDnsRecord(
  s: DomainSettings,
  action: 'upsert' | 'remove',
  hostname: string,
): Promise<boolean> {
  if (!s.cfAutoDns || !s.cfTunnelId) return false;
  const zone = await findMatchingCloudflareZone(s.cfApiToken, hostname);
  if (!zone) return false;

  const targetContent = `${s.cfTunnelId}.cfargotunnel.com`;
  const existing = await cfRequest<CfDnsRecord[]>(
    s.cfApiToken,
    'GET',
    `/zones/${zone.id}/dns_records?type=CNAME&name=${encodeURIComponent(hostname)}`,
  );

  if (action === 'remove') {
    for (const rec of existing) {
      if (normalizeHostname(rec.content) === normalizeHostname(targetContent)) {
        await cfRequest(s.cfApiToken, 'DELETE', `/zones/${zone.id}/dns_records/${rec.id}`);
      }
    }
    return true;
  }

  if (existing.length > 0) {
    const current = existing[0];
    if (normalizeHostname(current.content) !== normalizeHostname(targetContent) || !current.proxied) {
      await cfRequest(s.cfApiToken, 'PATCH', `/zones/${zone.id}/dns_records/${current.id}`, {
        type: 'CNAME',
        name: hostname,
        content: targetContent,
        proxied: true,
        ttl: 1,
      });
    }
    return true;
  }

  await cfRequest(s.cfApiToken, 'POST', `/zones/${zone.id}/dns_records`, {
    type: 'CNAME',
    name: hostname,
    content: targetContent,
    proxied: true,
    ttl: 1,
  });
  return true;
}

async function syncTunnelDomain(
  s: DomainSettings,
  action: 'upsert' | 'remove',
  domain: string,
  previousDomain?: string | null,
): Promise<DomainSyncResult> {
  if (!isCloudflareConfigured(s)) {
    return {
      attempted: false,
      ok: false,
      provider: 'cloudflare_tunnel',
      error: 'Cloudflare Tunnel credentials are incomplete in Settings → Domains',
    };
  }

  const normalizedDomain = normalizeHostname(domain);
  const normalizedPrev = normalizeHostname(previousDomain);
  const serviceUrl = s.cfTunnelServiceUrl || 'http://statusdeck:3000';

  try {
    const currentCfg = await cfRequest<CfTunnelConfigResult>(
      s.cfApiToken,
      'GET',
      `/accounts/${encodeURIComponent(s.cfAccountId)}/cfd_tunnel/${encodeURIComponent(s.cfTunnelId)}/configurations`,
    );

    const existingConfig = currentCfg?.config ?? {};
    const existingIngress = Array.isArray(existingConfig.ingress) ? [...existingConfig.ingress] : [];

    // Separate catch-all rules (rules without a hostname) from hostname-scoped rules
    const catchAllRules = existingIngress.filter((r) => !r.hostname);
    let hostRules = existingIngress.filter((r) => Boolean(r.hostname));

    // Remove previous domain rule if it changed
    if (normalizedPrev && normalizedPrev !== normalizedDomain) {
      hostRules = hostRules.filter((r) => normalizeHostname(r.hostname) !== normalizedPrev);
    }

    if (action === 'remove') {
      hostRules = hostRules.filter((r) => normalizeHostname(r.hostname) !== normalizedDomain);
    } else if (normalizedDomain) {
      const idx = hostRules.findIndex((r) => normalizeHostname(r.hostname) === normalizedDomain);
      const nextRule: CfIngressRule = {
        hostname: normalizedDomain,
        service: serviceUrl,
      };
      if (idx >= 0) {
        hostRules[idx] = { ...hostRules[idx], ...nextRule };
      } else {
        hostRules.push(nextRule);
      }
    }

    const finalCatchAll: CfIngressRule[] =
      catchAllRules.length > 0 ? catchAllRules : [{ service: 'http_status:404' }];

    await cfRequest(
      s.cfApiToken,
      'PUT',
      `/accounts/${encodeURIComponent(s.cfAccountId)}/cfd_tunnel/${encodeURIComponent(s.cfTunnelId)}/configurations`,
      {
        config: {
          ...existingConfig,
          ingress: [...hostRules, ...finalCatchAll],
        },
      },
    );

    let dnsSynced = false;
    try {
      if (normalizedPrev && normalizedPrev !== normalizedDomain) {
        await syncTunnelDnsRecord(s, 'remove', normalizedPrev);
      }
      if (normalizedDomain) {
        dnsSynced = await syncTunnelDnsRecord(s, action, normalizedDomain);
      }
    } catch {
      // DNS sync is best-effort (token may only have Tunnel edit scope)
      dnsSynced = false;
    }

    return {
      attempted: true,
      ok: true,
      provider: 'cloudflare_tunnel',
      dnsSynced,
      message:
        action === 'remove'
          ? 'Removed hostname from Cloudflare Tunnel'
          : dnsSynced
            ? 'Synced Tunnel ingress and Cloudflare DNS CNAME'
            : 'Synced Cloudflare Tunnel ingress rule',
    };
  } catch (err) {
    return {
      attempted: true,
      ok: false,
      provider: 'cloudflare_tunnel',
      error: err instanceof Error ? err.message : 'Cloudflare Tunnel sync failed',
    };
  }
}

async function findSaasHostname(
  s: DomainSettings,
  hostname: string,
): Promise<CfCustomHostnameRecord | null> {
  const list = await cfRequest<CfCustomHostnameRecord[]>(
    s.cfApiToken,
    'GET',
    `/zones/${encodeURIComponent(s.cfZoneId)}/custom_hostnames?hostname=${encodeURIComponent(hostname)}`,
  );
  return Array.isArray(list) && list.length > 0 ? list[0] : null;
}

async function syncSaasDomain(
  s: DomainSettings,
  action: 'upsert' | 'remove',
  domain: string,
  previousDomain?: string | null,
): Promise<DomainSyncResult> {
  if (!isCloudflareConfigured(s)) {
    return {
      attempted: false,
      ok: false,
      provider: 'cloudflare_saas',
      error: 'Cloudflare for SaaS credentials are incomplete in Settings → Domains',
    };
  }

  const normalizedDomain = normalizeHostname(domain);
  const normalizedPrev = normalizeHostname(previousDomain);

  try {
    if (normalizedPrev && normalizedPrev !== normalizedDomain) {
      const prevRec = await findSaasHostname(s, normalizedPrev);
      if (prevRec?.id) {
        await cfRequest(
          s.cfApiToken,
          'DELETE',
          `/zones/${encodeURIComponent(s.cfZoneId)}/custom_hostnames/${encodeURIComponent(prevRec.id)}`,
        );
      }
    }

    if (action === 'remove') {
      if (normalizedDomain) {
        const rec = await findSaasHostname(s, normalizedDomain);
        if (rec?.id) {
          await cfRequest(
            s.cfApiToken,
            'DELETE',
            `/zones/${encodeURIComponent(s.cfZoneId)}/custom_hostnames/${encodeURIComponent(rec.id)}`,
          );
        }
      }
      return {
        attempted: true,
        ok: true,
        provider: 'cloudflare_saas',
        message: 'Removed Custom Hostname from Cloudflare for SaaS',
      };
    }

    if (!normalizedDomain) {
      return { attempted: false, ok: true, provider: 'cloudflare_saas' };
    }

    let record = await findSaasHostname(s, normalizedDomain);
    if (!record) {
      record = await cfRequest<CfCustomHostnameRecord>(
        s.cfApiToken,
        'POST',
        `/zones/${encodeURIComponent(s.cfZoneId)}/custom_hostnames`,
        {
          hostname: normalizedDomain,
          ssl: {
            method: 'http',
            type: 'dv',
            settings: {
              min_tls_version: '1.2',
            },
          },
        },
      );
    }

    return {
      attempted: true,
      ok: true,
      provider: 'cloudflare_saas',
      sslStatus: record.ssl?.status ?? null,
      verificationRecords: extractSaasVerificationRecords(record),
      message:
        record.ssl?.status === 'active'
          ? 'Cloudflare Custom Hostname is active'
          : 'Registered Custom Hostname in Cloudflare for SaaS',
    };
  } catch (err) {
    return {
      attempted: true,
      ok: false,
      provider: 'cloudflare_saas',
      error: err instanceof Error ? err.message : 'Cloudflare for SaaS sync failed',
    };
  }
}

export async function syncDomainWithProvider(
  action: 'upsert' | 'remove',
  domain: string,
  previousDomain?: string | null,
): Promise<DomainSyncResult> {
  const s = await getDomainSettings();
  if (s.domainProvider === 'cloudflare_tunnel') {
    return syncTunnelDomain(s, action, domain, previousDomain);
  }
  if (s.domainProvider === 'cloudflare_saas') {
    return syncSaasDomain(s, action, domain, previousDomain);
  }
  return {
    attempted: false,
    ok: true,
    provider: s.domainProvider,
  };
}

export async function getProviderDomainStatus(
  s: DomainSettings,
  domain: string,
): Promise<DomainProviderStatus | null> {
  const normalized = normalizeHostname(domain);
  if (s.domainProvider === 'manual') {
    return null;
  }

  if (s.domainProvider === 'caddy_auto_tls') {
    const allowed = await isAllowedTlsDomain(normalized);
    return {
      provider: 'caddy_auto_tls',
      configured: true,
      synced: allowed,
      status: allowed ? 'allowed_for_tls' : 'not_allowed',
      sslStatus: allowed ? 'on_demand' : null,
      verificationRecords: [],
      errors: allowed ? [] : ['Status page must be public and saved for Auto-TLS issuance'],
    };
  }

  if (!isCloudflareConfigured(s)) {
    return {
      provider: s.domainProvider,
      configured: false,
      synced: false,
      status: 'unconfigured',
      sslStatus: null,
      verificationRecords: [],
      errors: ['Cloudflare provider credentials are not configured in Settings → Domains'],
    };
  }

  if (s.domainProvider === 'cloudflare_tunnel') {
    try {
      const cfg = await cfRequest<CfTunnelConfigResult>(
        s.cfApiToken,
        'GET',
        `/accounts/${encodeURIComponent(s.cfAccountId)}/cfd_tunnel/${encodeURIComponent(s.cfTunnelId)}/configurations`,
      );
      const ingress = cfg?.config?.ingress ?? [];
      const matchedRule = ingress.find((r) => normalizeHostname(r.hostname) === normalized);
      return {
        provider: 'cloudflare_tunnel',
        configured: true,
        synced: Boolean(matchedRule),
        status: matchedRule ? 'ingress_active' : 'not_in_tunnel',
        sslStatus: matchedRule ? 'cloudflare_edge' : null,
        verificationRecords: [],
        errors: matchedRule
          ? []
          : ['Hostname is not yet in Tunnel ingress rules. Click "Sync Provider" to add it.'],
      };
    } catch (err) {
      return {
        provider: 'cloudflare_tunnel',
        configured: true,
        synced: false,
        status: 'error',
        sslStatus: null,
        verificationRecords: [],
        errors: [err instanceof Error ? err.message : 'Failed to query Cloudflare Tunnel'],
      };
    }
  }

  // cloudflare_saas
  try {
    const rec = await findSaasHostname(s, normalized);
    if (!rec) {
      return {
        provider: 'cloudflare_saas',
        configured: true,
        synced: false,
        status: 'not_registered',
        sslStatus: null,
        verificationRecords: [],
        errors: [
          'Hostname is not yet registered in Cloudflare for SaaS. Click "Sync Provider" to register it.',
        ],
      };
    }
    const errors: string[] = [
      ...(rec.verification_errors ?? []),
      ...(rec.ssl?.validation_errors?.map((e) => e.message).filter((m): m is string => Boolean(m)) ??
        []),
    ];
    return {
      provider: 'cloudflare_saas',
      configured: true,
      synced: true,
      status: rec.status ?? 'pending',
      sslStatus: rec.ssl?.status ?? 'pending',
      verificationRecords: extractSaasVerificationRecords(rec),
      errors,
    };
  } catch (err) {
    return {
      provider: 'cloudflare_saas',
      configured: true,
      synced: false,
      status: 'error',
      sslStatus: null,
      verificationRecords: [],
      errors: [err instanceof Error ? err.message : 'Failed to query Cloudflare for SaaS'],
    };
  }
}

export async function testDomainProviderConnection(
  overrides?: Partial<DomainSettings>,
): Promise<{ ok: boolean; summary: string; details?: Record<string, unknown> }> {
  const stored = await getDomainSettings();
  const s: DomainSettings = {
    ...stored,
    ...overrides,
    cfApiToken: overrides?.cfApiToken?.trim() ? overrides.cfApiToken.trim() : stored.cfApiToken,
  };

  if (s.domainProvider === 'cloudflare_tunnel') {
    if (!s.cfApiToken || !s.cfAccountId || !s.cfTunnelId) {
      throw new Error('Cloudflare API Token, Account ID, and Tunnel ID are required');
    }
    const [tunnel, cfg] = await Promise.all([
      cfRequest<{ name?: string; status?: string }>(
        s.cfApiToken,
        'GET',
        `/accounts/${encodeURIComponent(s.cfAccountId)}/cfd_tunnel/${encodeURIComponent(s.cfTunnelId)}`,
      ),
      cfRequest<CfTunnelConfigResult>(
        s.cfApiToken,
        'GET',
        `/accounts/${encodeURIComponent(s.cfAccountId)}/cfd_tunnel/${encodeURIComponent(s.cfTunnelId)}/configurations`,
      ),
    ]);

    const rulesCount = (cfg?.config?.ingress ?? []).filter((r) => Boolean(r.hostname)).length;
    return {
      ok: true,
      summary: `Connected to tunnel "${tunnel.name || s.cfTunnelId}" (${tunnel.status || 'ok'}, ${rulesCount} hostname rule${rulesCount === 1 ? '' : 's'})`,
      details: {
        tunnelName: tunnel.name ?? null,
        tunnelStatus: tunnel.status ?? null,
        hostnameRules: rulesCount,
        cnameTarget: `${s.cfTunnelId}.cfargotunnel.com`,
      },
    };
  }

  if (s.domainProvider === 'cloudflare_saas') {
    if (!s.cfApiToken || !s.cfZoneId) {
      throw new Error('Cloudflare API Token and Zone ID are required');
    }
    const [zone, hostnames] = await Promise.all([
      cfRequest<{ name?: string; status?: string }>(
        s.cfApiToken,
        'GET',
        `/zones/${encodeURIComponent(s.cfZoneId)}`,
      ),
      cfRequest<CfCustomHostnameRecord[]>(
        s.cfApiToken,
        'GET',
        `/zones/${encodeURIComponent(s.cfZoneId)}/custom_hostnames?per_page=1`,
      ),
    ]);

    return {
      ok: true,
      summary: `Connected to Cloudflare for SaaS on zone "${zone.name || s.cfZoneId}" (${zone.status || 'active'})`,
      details: {
        zoneName: zone.name ?? null,
        zoneStatus: zone.status ?? null,
        saasEnabled: Array.isArray(hostnames),
      },
    };
  }

  return {
    ok: true,
    summary:
      s.domainProvider === 'caddy_auto_tls'
        ? 'Auto-TLS Sidecar mode is ready (/api/internal/domain-check active)'
        : 'Manual Reverse Proxy mode is active',
  };
}

async function probeLiveDomain(
  domain: string,
  expectedSlug: string,
): Promise<DomainReachabilityResult> {
  const tryScheme = async (scheme: 'https' | 'http'): Promise<DomainReachabilityResult> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_500);
    try {
      const res = await fetch(`${scheme}://${domain}/api/v1/public/resolve-host`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        redirect: 'follow',
        signal: controller.signal,
      });
      let matchedSlug = false;
      try {
        const data = (await res.json()) as { customDomainSlug?: string | null };
        matchedSlug = data?.customDomainSlug === expectedSlug;
      } catch {
        matchedSlug = false;
      }
      return {
        reachable: res.ok,
        https: scheme === 'https' && res.ok,
        statusCode: res.status,
        matchedSlug,
        error: res.ok
          ? matchedSlug
            ? null
            : 'Reached server, but Host header did not resolve to this status page'
          : `HTTP ${res.status}`,
      };
    } catch (err) {
      const cause =
        err instanceof Error && 'cause' in err
          ? (err as Error & { cause?: { code?: string; message?: string } }).cause
          : undefined;
      const code = cause?.code || '';
      let msg = err instanceof Error ? err.message : 'Connection failed';
      if (err instanceof Error && err.name === 'AbortError') {
        msg = 'Connection timed out';
      } else if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
        msg = `Could not resolve ${domain} — DNS records may not have propagated yet`;
      } else if (code === 'ECONNREFUSED') {
        msg = `Connection refused on ${scheme.toUpperCase()} port`;
      } else if (code.startsWith('ERR_TLS') || code.includes('CERT')) {
        msg = `TLS certificate error (${cause?.message || code})`;
      } else if (cause?.message) {
        msg = cause.message;
      }
      return {
        reachable: false,
        https: false,
        statusCode: null,
        matchedSlug: false,
        error: msg,
      };
    } finally {
      clearTimeout(timer);
    }
  };

  const httpsResult = await tryScheme('https');
  if (httpsResult.reachable) {
    return httpsResult;
  }

  const httpResult = await tryScheme('http');
  if (httpResult.reachable) {
    return {
      ...httpResult,
      error: httpResult.matchedSlug
        ? 'Reachable over HTTP only (HTTPS/TLS not ready yet)'
        : httpResult.error,
    };
  }

  return httpsResult;
}

export async function verifyStatusPageDomain(
  rawDomain: string,
  expectedSlug: string,
): Promise<DomainVerifyResponse> {
  const domain = normalizeHostname(rawDomain);
  const s = await getDomainSettings();
  const expectedTarget = getEffectiveCnameTarget(s);

  const [cnameRecords, aRecords, aaaaRecords, reachability, providerStatus] = await Promise.all([
    dns.resolveCname(domain).catch(() => [] as string[]),
    dns.resolve4(domain).catch(() => [] as string[]),
    dns.resolve6(domain).catch(() => [] as string[]),
    probeLiveDomain(domain, expectedSlug),
    getProviderDomainStatus(s, domain),
  ]);

  const normalizedCnames = cnameRecords.map((c) => normalizeHostname(c));
  const resolved = normalizedCnames.length > 0 || aRecords.length > 0 || aaaaRecords.length > 0;

  let matchesTarget: boolean | null = null;
  if (expectedTarget) {
    if (normalizedCnames.includes(expectedTarget)) {
      matchesTarget = true;
    } else if (
      (s.domainProvider === 'cloudflare_tunnel' || s.domainProvider === 'cloudflare_saas') &&
      (aRecords.length > 0 || aaaaRecords.length > 0) &&
      reachability.matchedSlug
    ) {
      // Proxied Cloudflare CNAME records flatten to A/AAAA edge IPs; live routing confirms target match
      matchesTarget = true;
    } else if (aRecords.length > 0 && expectedTarget) {
      // If expectedTarget resolves to the same A record (e.g. CNAME flattening or apex A record)
      const targetIps = await dns.resolve4(expectedTarget).catch(() => [] as string[]);
      matchesTarget = targetIps.length > 0 && aRecords.some((ip) => targetIps.includes(ip));
    } else {
      matchesTarget = false;
    }
  }

  return {
    domain,
    provider: s.domainProvider,
    expectedTarget,
    resolved,
    matchesTarget,
    cnameRecords: normalizedCnames,
    aRecords,
    aaaaRecords,
    reachability,
    providerStatus,
    checkedAt: Date.now(),
  };
}
