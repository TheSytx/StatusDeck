import nodemailer from 'nodemailer';
import { eq, inArray } from 'drizzle-orm';
import type { AlertEventType } from '@statusdeck/shared';
import { db } from '../db/index.js';
import {
  alertChannels,
  monitorAlertChannels,
  settings,
  statusPages,
  subscribers,
} from '../db/schema.js';
import { decryptJson, decryptSecret, signHmacSha256 } from '../lib/crypto.js';

export interface NotificationPayload {
  event: AlertEventType;
  title: string;
  message: string;
  severity: 'ok' | 'warning' | 'critical' | 'info';
  monitorName?: string;
  target?: string;
  responseTimeMs?: number | null;
  error?: string | null;
  statusPageName?: string;
  statusPageUrl?: string;
  timestamp?: number;
}

function severityColorHex(severity: NotificationPayload['severity']): number {
  switch (severity) {
    case 'ok':
      return 0x10b981;
    case 'warning':
      return 0xf59e0b;
    case 'critical':
      return 0xef4444;
    default:
      return 0x38bdf8;
  }
}

function severityColorStr(severity: NotificationPayload['severity']): string {
  switch (severity) {
    case 'ok':
      return '#10b981';
    case 'warning':
      return '#f59e0b';
    case 'critical':
      return '#ef4444';
    default:
      return '#38bdf8';
  }
}

async function sendDiscord(config: Record<string, unknown>, payload: NotificationPayload): Promise<void> {
  const webhookUrl = String(config.webhookUrl || '').trim();
  if (!webhookUrl) throw new Error('Discord webhook URL is missing');

  const fields: Array<{ name: string; value: string; inline: boolean }> = [];
  if (payload.monitorName) {
    fields.push({ name: 'Monitor', value: payload.monitorName, inline: true });
  }
  if (payload.target) {
    fields.push({ name: 'Target', value: `\`${payload.target}\``, inline: true });
  }
  if (payload.responseTimeMs != null) {
    fields.push({ name: 'Latency', value: `${payload.responseTimeMs} ms`, inline: true });
  }
  if (payload.error) {
    fields.push({ name: 'Details', value: payload.error.slice(0, 500), inline: false });
  }

  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'StatusDeck',
      embeds: [
        {
          title: payload.title,
          description: payload.message,
          color: severityColorHex(payload.severity),
          fields,
          timestamp: new Date(payload.timestamp || Date.now()).toISOString(),
          footer: { text: 'StatusDeck Uptime Monitoring' },
        },
      ],
    }),
  });

  if (!res.ok) {
    throw new Error(`Discord webhook responded with HTTP ${res.status}`);
  }
}

async function sendTelegram(config: Record<string, unknown>, payload: NotificationPayload): Promise<void> {
  const botToken = String(config.botToken || '').trim();
  const chatId = String(config.chatId || '').trim();
  if (!botToken || !chatId) throw new Error('Telegram botToken and chatId are required');

  const escapeHtml = (str: string) =>
    str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const lines = [
    `<b>${escapeHtml(payload.title)}</b>`,
    escapeHtml(payload.message),
  ];
  if (payload.target) lines.push(`Target: <code>${escapeHtml(payload.target)}</code>`);
  if (payload.responseTimeMs != null) lines.push(`Latency: <code>${payload.responseTimeMs} ms</code>`);
  if (payload.error) lines.push(`Error: <code>${escapeHtml(payload.error.slice(0, 400))}</code>`);

  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: lines.join('\n'),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
  });

  if (!res.ok) {
    throw new Error(`Telegram API responded with HTTP ${res.status}`);
  }
}

async function sendSlack(config: Record<string, unknown>, payload: NotificationPayload): Promise<void> {
  const webhookUrl = String(config.webhookUrl || '').trim();
  if (!webhookUrl) throw new Error('Slack webhook URL is missing');

  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      attachments: [
        {
          color: severityColorStr(payload.severity),
          title: payload.title,
          text: payload.message,
          fields: [
            ...(payload.target ? [{ title: 'Target', value: payload.target, short: true }] : []),
            ...(payload.responseTimeMs != null
              ? [{ title: 'Latency', value: `${payload.responseTimeMs} ms`, short: true }]
              : []),
            ...(payload.error ? [{ title: 'Error', value: payload.error.slice(0, 500), short: false }] : []),
          ],
          footer: 'StatusDeck',
          ts: Math.floor((payload.timestamp || Date.now()) / 1000),
        },
      ],
    }),
  });

  if (!res.ok) {
    throw new Error(`Slack webhook responded with HTTP ${res.status}`);
  }
}

async function sendSmtp(config: Record<string, unknown>, payload: NotificationPayload): Promise<void> {
  const useGlobalSmtp = config.useGlobalSmtp === true || config.useGlobalSmtp === 'true';
  const to = String(config.to || '').trim();

  if (!to) {
    throw new Error('Recipient email address is required');
  }

  let host: string;
  let port: number;
  let user: string;
  let pass: string;
  let from: string;
  let secure: boolean;

  if (useGlobalSmtp) {
    const globalCfg = await getGlobalSmtpSettings();
    host = String(globalCfg.smtpHost || '').trim();
    port = Number(globalCfg.smtpPort || 587);
    user = String(globalCfg.smtpUser || '').trim();
    pass = String(globalCfg.smtpPass || '');
    from = String(config.from || globalCfg.smtpFrom || user || 'status@localhost').trim();
    secure = globalCfg.smtpSecure === 'true' || port === 465;

    if (!host) {
      throw new Error(
        'Global SMTP is not configured. Configure SMTP in Settings -> Email & SMTP first.',
      );
    }
  } else {
    host = String(config.host || '').trim();
    port = Number(config.port || 587);
    user = String(config.user || '').trim();
    pass = String(config.pass || '');
    from = String(config.from || user).trim();
    secure = Boolean(config.secure ?? port === 465);

    if (!host) {
      throw new Error('SMTP host and recipient address are required');
    }
  }

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: user ? { user, pass } : undefined,
  });

  await transporter.sendMail({
    from,
    to,
    subject: `[StatusDeck] ${payload.title}`,
    text: `${payload.title}\n\n${payload.message}${payload.error ? `\n\nError: ${payload.error}` : ''}`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; background: #09090b; color: #f4f4f5; border: 1px solid #222226; border-radius: 8px;">
        <div style="display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: #18181b; color: ${severityColorStr(payload.severity)}; border: 1px solid #222226; margin-bottom: 12px;">
          ${payload.event}
        </div>
        <h2 style="margin: 0 0 8px 0; font-size: 18px; color: #ffffff;">${payload.title}</h2>
        <p style="margin: 0 0 16px 0; color: #a1a1aa; line-height: 1.5;">${payload.message}</p>
        ${payload.error ? `<pre style="background: #111113; border: 1px solid #222226; padding: 12px; border-radius: 6px; color: #fca5a5; font-size: 12px; overflow-x: auto;">${payload.error}</pre>` : ''}
        <p style="margin-top: 20px; font-size: 12px; color: #71717a;">Sent by StatusDeck</p>
      </div>
    `,
  });
}

async function sendGenericWebhook(
  config: Record<string, unknown>,
  payload: NotificationPayload,
): Promise<void> {
  const url = String(config.url || '').trim();
  const secret = String(config.secret || '').trim();
  if (!url) throw new Error('Webhook URL is missing');

  const body = JSON.stringify({
    source: 'statusdeck',
    event: payload.event,
    title: payload.title,
    message: payload.message,
    severity: payload.severity,
    monitorName: payload.monitorName || null,
    target: payload.target || null,
    responseTimeMs: payload.responseTimeMs ?? null,
    error: payload.error || null,
    timestamp: payload.timestamp || Date.now(),
  });

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'StatusDeck-Webhook/1.0',
    'X-StatusDeck-Event': payload.event,
  };

  if (secret) {
    headers['X-StatusDeck-Signature'] = signHmacSha256(body, secret);
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body,
  });

  if (!res.ok) {
    throw new Error(`Webhook responded with HTTP ${res.status}`);
  }
}

export async function dispatchToChannel(
  type: string,
  config: Record<string, unknown>,
  payload: NotificationPayload,
): Promise<void> {
  switch (type) {
    case 'discord':
      await sendDiscord(config, payload);
      break;
    case 'telegram':
      await sendTelegram(config, payload);
      break;
    case 'slack':
      await sendSlack(config, payload);
      break;
    case 'smtp':
      await sendSmtp(config, payload);
      break;
    case 'webhook':
      await sendGenericWebhook(config, payload);
      break;
    default:
      throw new Error(`Unsupported alert channel type: ${type}`);
  }
}

export async function sendMonitorAlert(
  monitorId: string,
  payload: NotificationPayload,
): Promise<void> {
  const linked = await db
    .select({ alertChannelId: monitorAlertChannels.alertChannelId })
    .from(monitorAlertChannels)
    .where(eq(monitorAlertChannels.monitorId, monitorId));

  const channels =
    linked.length > 0
      ? await db
          .select()
          .from(alertChannels)
          .where(inArray(alertChannels.id, linked.map((l) => l.alertChannelId)))
      : await db.select().from(alertChannels).where(eq(alertChannels.isDefault, true));

  const enabledChannels = channels.filter((ch) => {
    if (!ch.enabled) return false;
    try {
      const events = JSON.parse(ch.eventsJson) as string[];
      return events.includes(payload.event);
    } catch {
      return true;
    }
  });

  await Promise.allSettled(
    enabledChannels.map(async (channel) => {
      try {
        const cfg = decryptJson<Record<string, unknown>>(channel.configEncrypted, {});
        await dispatchToChannel(channel.type, cfg, payload);
      } catch (err) {
        console.error(`[AlertChannel:${channel.name}] Delivery failed:`, err);
      }
    }),
  );
}

export async function sendGlobalAlert(payload: NotificationPayload): Promise<void> {
  const channels = await db
    .select()
    .from(alertChannels)
    .where(eq(alertChannels.enabled, true));

  const matched = channels.filter((ch) => {
    try {
      const events = JSON.parse(ch.eventsJson) as string[];
      return events.includes(payload.event);
    } catch {
      return true;
    }
  });

  await Promise.allSettled(
    matched.map(async (channel) => {
      try {
        const cfg = decryptJson<Record<string, unknown>>(channel.configEncrypted, {});
        await dispatchToChannel(channel.type, cfg, payload);
      } catch (err) {
        console.error(`[AlertChannel:${channel.name}] Delivery failed:`, err);
      }
    }),
  );
}

async function getGlobalSmtpSettings(): Promise<Record<string, string>> {
  const rows = await db.select().from(settings);
  const map: Record<string, string> = {};
  for (const row of rows) {
    if (row.encrypted) {
      try {
        map[row.key] = decryptSecret(row.value);
      } catch {
        map[row.key] = '';
      }
    } else {
      map[row.key] = row.value;
    }
  }
  return map;
}

function formatEmailTimestamp(
  timestampMs: number,
  timezone = 'UTC',
  timeFormat = '12h',
  locale = 'en',
): string {
  const safeTz = (() => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date(timestampMs));
      return timezone;
    } catch {
      return 'UTC';
    }
  })();

  const formatted = new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-US', {
    month: 'long',
    day: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: timeFormat !== '24h',
    timeZone: safeTz,
  }).format(new Date(timestampMs));

  return `${formatted} (${safeTz})`;
}

export async function notifyPageSubscribers(
  statusPageId: string,
  pageName: string,
  pageSlug: string,
  subject: string,
  message: string,
  timestampMs = Date.now(),
): Promise<void> {
  const [subs, [pageRow]] = await Promise.all([
    db.select().from(subscribers).where(eq(subscribers.statusPageId, statusPageId)),
    db.select().from(statusPages).where(eq(statusPages.id, statusPageId)).limit(1),
  ]);

  if (subs.length === 0) return;

  const cfg = await getGlobalSmtpSettings();
  const baseUrl = (cfg.publicBaseUrl || '').replace(/\/$/, '');
  const formattedTime = formatEmailTimestamp(
    timestampMs,
    pageRow?.timezone || 'UTC',
    pageRow?.timeFormat || '12h',
    pageRow?.language || 'en',
  );

  const emailSubs = subs.filter((s) => s.type === 'email');
  const webhookSubs = subs.filter((s) => s.type === 'webhook');

  if (emailSubs.length > 0 && cfg.smtpHost) {
    const transporter = nodemailer.createTransport({
      host: cfg.smtpHost,
      port: Number(cfg.smtpPort || 587),
      secure: cfg.smtpSecure === 'true' || Number(cfg.smtpPort) === 465,
      auth: cfg.smtpUser ? { user: cfg.smtpUser, pass: cfg.smtpPass || '' } : undefined,
    });

    await Promise.allSettled(
      emailSubs.map(async (sub) => {
        const unsubPath = `/api/v1/public/unsubscribe/${sub.unsubscribeToken}`;
        const unsubUrl = baseUrl ? `${baseUrl}${unsubPath}` : unsubPath;
        const pageUrl = baseUrl ? `${baseUrl}/s/${pageSlug}` : `/s/${pageSlug}`;

        await transporter.sendMail({
          from: cfg.smtpFrom || cfg.smtpUser || 'status@localhost',
          to: sub.endpoint,
          subject: `[${pageName}] ${subject}`,
          text: `${subject}\n${formattedTime}\n\n${message}\n\nView status page: ${pageUrl}\nUnsubscribe: ${unsubUrl}`,
          html: `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #18181b; border: 1px solid #e4e4e7; border-radius: 8px;">
              <h2 style="margin: 0 0 6px 0; font-size: 18px;">${pageName} — ${subject}</h2>
              <p style="margin: 0 0 14px 0; font-size: 12px; color: #71717a;">${formattedTime}</p>
              <p style="margin: 0 0 16px 0; color: #52525b; line-height: 1.6;">${message}</p>
              <a href="${pageUrl}" style="display: inline-block; padding: 8px 14px; background: #05d7a0; color: #09090b; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 13px;">View Status Page</a>
              <hr style="margin: 24px 0 12px 0; border: none; border-top: 1px solid #e4e4e7;" />
              <p style="font-size: 12px; color: #71717a;">You received this update because you subscribed to ${pageName}. <a href="${unsubUrl}" style="color: #71717a;">Unsubscribe</a></p>
            </div>
          `,
        });
      }),
    );
  }

  if (webhookSubs.length > 0) {
    await Promise.allSettled(
      webhookSubs.map(async (sub) => {
        await fetch(sub.endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'StatusDeck-Subscriber-Webhook/1.0',
          },
          body: JSON.stringify({
            page: { id: statusPageId, name: pageName, slug: pageSlug },
            subject,
            message,
            timestamp: Date.now(),
          }),
        });
      }),
    );
  }
}
