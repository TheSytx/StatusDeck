import { Router } from 'express';
import nodemailer from 'nodemailer';
import { eq } from 'drizzle-orm';
import { updateSettingsSchema } from '@statusdeck/shared';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { settings } from '../db/schema.js';
import { decryptSecret, encryptSecret, generateId, generateToken } from '../lib/crypto.js';
import { sseHub } from '../lib/sse.js';
import { getSystemVersionInfo } from '../lib/version.js';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  getDomainConfigSummary,
  getDomainSettings,
  getEffectiveCnameTarget,
  isAllowedTlsDomain,
  isInternalTlsCheckRequest,
  normalizeHostname,
  testDomainProviderConnection,
} from '../services/domain-service.js';

export const settingsRouter = Router();

// Internal Caddy On-Demand TLS "ask" endpoint (loopback/Docker private network or TLS_CHECK_SECRET)
settingsRouter.get('/internal/domain-check', async (req, res) => {
  if (!isInternalTlsCheckRequest(req)) {
    res.status(403).send('Forbidden');
    return;
  }
  const domain = typeof req.query.domain === 'string' ? req.query.domain : '';
  const allowed = await isAllowedTlsDomain(domain);
  if (allowed) {
    res.status(200).send('OK');
    return;
  }
  res.status(404).send('Not allowed');
});

// Admin SSE live event stream
settingsRouter.get('/events', requireAuth, (_req, res) => {
  const clientId = generateId('sse');
  sseHub.addClient(clientId, res);
});

// Version check with 6h LRU cache
settingsRouter.get('/system/version', requireAuth, async (req, res) => {
  const force = req.query.refresh === 'true';
  const info = await getSystemVersionInfo(force);
  res.json(info);
});

settingsRouter.get('/settings', requireAuth, async (_req, res) => {
  const rows = await db.select().from(settings);
  const map: Record<string, string | boolean | number> = {
    instanceName: 'StatusDeck',
    publicBaseUrl: '',
    dataRetentionDays: 7,
    smtpHost: '',
    smtpPort: 587,
    smtpUser: '',
    smtpFrom: '',
    smtpSecure: false,
    hasSmtpPass: false,
    prometheusEnabled: false,
    prometheusToken: '',
    domainProvider: 'manual',
    domainCnameTarget: '',
    domainAdminHostname: '',
    cfAccountId: '',
    cfTunnelId: '',
    cfTunnelServiceUrl: 'http://statusdeck:3000',
    cfAutoDns: true,
    cfZoneId: '',
    hasCfApiToken: false,
    effectiveCnameTarget: '',
    blockPrivateTargets: config.blockPrivateTargets,
    maxConcurrentChecks: config.maxConcurrentChecks,
    disableUpdateCheck: config.disableUpdateCheck,
  };

  for (const row of rows) {
    if (row.key === 'smtpPass') {
      map.hasSmtpPass = Boolean(row.value);
      continue;
    }
    if (row.key === 'cfApiToken') {
      map.hasCfApiToken = Boolean(row.value);
      continue;
    }
    if (row.key === 'prometheusToken') {
      try {
        map.prometheusToken = row.encrypted ? decryptSecret(row.value) : row.value;
      } catch {
        map.prometheusToken = '';
      }
      continue;
    }
    if (row.key === 'dataRetentionDays' || row.key === 'smtpPort') {
      map[row.key] = Number(row.value);
    } else if (
      row.key === 'smtpSecure' ||
      row.key === 'prometheusEnabled' ||
      row.key === 'cfAutoDns'
    ) {
      map[row.key] = row.value === 'true';
    } else {
      map[row.key] = row.value;
    }
  }

  const domainSettings = await getDomainSettings();
  map.effectiveCnameTarget = getEffectiveCnameTarget(domainSettings) ?? '';

  res.json({ settings: map });
});

settingsRouter.patch('/settings', requireAuth, validateBody(updateSettingsSchema), async (req, res) => {
  const input = req.body as Record<string, unknown>;
  const now = Date.now();

  for (const [key, rawValue] of Object.entries(input)) {
    if (rawValue === undefined) continue;
    if (key === 'smtpPass' || key === 'cfApiToken') {
      if (typeof rawValue === 'string' && rawValue.length > 0) {
        const encryptedValue = encryptSecret(rawValue);
        await db
          .insert(settings)
          .values({ key, value: encryptedValue, encrypted: true, updatedAt: now })
          .onConflictDoUpdate({
            target: settings.key,
            set: { value: encryptedValue, encrypted: true, updatedAt: now },
          });
      }
      continue;
    }

    const stringVal =
      key === 'domainCnameTarget' || key === 'domainAdminHostname'
        ? normalizeHostname(String(rawValue))
        : String(rawValue);
    await db
      .insert(settings)
      .values({ key, value: stringVal, encrypted: false, updatedAt: now })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value: stringVal, encrypted: false, updatedAt: now },
      });
  }

  // Ensure a Prometheus token exists automatically when enabling /metrics
  if (input.prometheusEnabled === true) {
    const [existingToken] = await db
      .select()
      .from(settings)
      .where(eq(settings.key, 'prometheusToken'))
      .limit(1);
    if (!existingToken?.value) {
      const generated = `sd_prom_${generateToken(24)}`;
      const encryptedToken = encryptSecret(generated);
      await db
        .insert(settings)
        .values({ key: 'prometheusToken', value: encryptedToken, encrypted: true, updatedAt: now })
        .onConflictDoUpdate({
          target: settings.key,
          set: { value: encryptedToken, encrypted: true, updatedAt: now },
        });
    }
  }

  res.json({ ok: true });
});

settingsRouter.post('/settings/prometheus-token/rotate', requireAuth, async (_req, res) => {
  const now = Date.now();
  const token = `sd_prom_${generateToken(24)}`;
  const encryptedToken = encryptSecret(token);
  await db
    .insert(settings)
    .values({ key: 'prometheusToken', value: encryptedToken, encrypted: true, updatedAt: now })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value: encryptedToken, encrypted: true, updatedAt: now },
    });
  res.json({ token });
});

settingsRouter.delete('/settings/smtp-password', requireAuth, async (_req, res) => {
  await db.delete(settings).where(eq(settings.key, 'smtpPass'));
  res.json({ ok: true });
});

settingsRouter.delete('/settings/cloudflare-token', requireAuth, async (_req, res) => {
  await db.delete(settings).where(eq(settings.key, 'cfApiToken'));
  res.json({ ok: true });
});

settingsRouter.get('/settings/domains/summary', requireAuth, async (_req, res) => {
  const summary = await getDomainConfigSummary();
  res.json(summary);
});

settingsRouter.post('/settings/domains/test', requireAuth, async (req, res) => {
  const body = (req.body || {}) as Record<string, unknown>;
  try {
    const result = await testDomainProviderConnection({
      ...(typeof body.domainProvider === 'string'
        ? { domainProvider: body.domainProvider as never }
        : {}),
      ...(typeof body.cfApiToken === 'string' && body.cfApiToken.trim().length > 0
        ? { cfApiToken: body.cfApiToken.trim() }
        : {}),
      ...(typeof body.cfAccountId === 'string' ? { cfAccountId: body.cfAccountId.trim() } : {}),
      ...(typeof body.cfTunnelId === 'string' ? { cfTunnelId: body.cfTunnelId.trim() } : {}),
      ...(typeof body.cfZoneId === 'string' ? { cfZoneId: body.cfZoneId.trim() } : {}),
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Domain provider connection test failed',
    });
  }
});

settingsRouter.post('/settings/test-smtp', requireAuth, async (req, res) => {
  const rows = await db.select().from(settings);
  const stored: Record<string, string> = {};
  for (const row of rows) {
    if (row.encrypted) {
      try {
        stored[row.key] = decryptSecret(row.value);
      } catch {
        stored[row.key] = '';
      }
    } else {
      stored[row.key] = row.value;
    }
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const host = String(body.smtpHost ?? stored.smtpHost ?? '').trim();
  const port = Number(body.smtpPort ?? stored.smtpPort ?? 587);
  const user = String(body.smtpUser ?? stored.smtpUser ?? '').trim();
  const pass =
    typeof body.smtpPass === 'string' && body.smtpPass.length > 0
      ? body.smtpPass
      : stored.smtpPass || '';
  const from = String(body.smtpFrom ?? stored.smtpFrom ?? user).trim() || 'status@localhost';
  const secure =
    body.smtpSecure !== undefined
      ? Boolean(body.smtpSecure)
      : stored.smtpSecure === 'true' || port === 465;
  const to = String(body.to ?? req.user?.email ?? '').trim();

  if (!host) {
    res.status(400).json({ error: 'SMTP host is required before sending a test email' });
    return;
  }
  if (!to) {
    res.status(400).json({ error: 'Recipient email address is required' });
    return;
  }

  try {
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: user ? { user, pass } : undefined,
    });

    await transporter.sendMail({
      from,
      to,
      subject: '[StatusDeck] SMTP Test Email',
      text: 'This is a test email from StatusDeck. Your global subscriber SMTP settings are working correctly.',
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; background: #09090b; color: #f4f4f5; border: 1px solid #222226; border-radius: 8px;">
          <h2 style="margin: 0 0 8px 0; font-size: 16px; color: #05d7a0;">StatusDeck SMTP Test</h2>
          <p style="margin: 0; font-size: 13px; color: #a1a1aa; line-height: 1.5;">
            Your global SMTP delivery configuration is working correctly and ready to notify status page subscribers.
          </p>
        </div>
      `,
    });

    res.json({ ok: true, sentTo: to });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to send test email',
    });
  }
});
