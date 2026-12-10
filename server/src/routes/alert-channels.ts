import { Router } from 'express';
import { desc, eq } from 'drizzle-orm';
import { createAlertChannelSchema, updateAlertChannelSchema } from '@statusdeck/shared';
import { db } from '../db/index.js';
import { alertChannels } from '../db/schema.js';
import { decryptJson, encryptJson, generateId } from '../lib/crypto.js';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { dispatchToChannel } from '../services/notification-service.js';

export const alertChannelsRouter = Router();
alertChannelsRouter.use(requireAuth);

function maskConfig(type: string, cfg: Record<string, unknown>): Record<string, unknown> {
  const masked: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cfg)) {
    const lower = k.toLowerCase();
    if (
      typeof v === 'string' &&
      v.length > 0 &&
      (lower.includes('secret') ||
        lower.includes('pass') ||
        lower.includes('token') ||
        lower.includes('webhook'))
    ) {
      masked[k] = v.length > 10 ? `${v.slice(0, 4)}••••${v.slice(-4)}` : '••••••••';
    } else {
      masked[k] = v;
    }
  }
  masked._type = type;
  return masked;
}

alertChannelsRouter.get('/', async (_req, res) => {
  const rows = await db.select().from(alertChannels).orderBy(desc(alertChannels.createdAt));
  const result = rows.map((row) => {
    const decrypted = decryptJson<Record<string, unknown>>(row.configEncrypted, {});
    let events: string[] = [];
    try {
      events = JSON.parse(row.eventsJson) as string[];
    } catch {
      events = [];
    }
    return {
      id: row.id,
      name: row.name,
      type: row.type,
      enabled: row.enabled,
      isDefault: row.isDefault,
      events,
      configPreview: maskConfig(row.type, decrypted),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  });
  res.json({ alertChannels: result });
});

alertChannelsRouter.post('/', validateBody(createAlertChannelSchema), async (req, res) => {
  const input = req.body;
  const now = Date.now();
  const id = generateId('ach');

  await db.insert(alertChannels).values({
    id,
    name: input.name,
    type: input.type,
    configEncrypted: encryptJson(input.config),
    enabled: input.enabled ?? true,
    isDefault: input.isDefault ?? true,
    eventsJson: JSON.stringify(input.events),
    createdAt: now,
    updatedAt: now,
  });

  res.status(201).json({ id });
});

alertChannelsRouter.patch('/:id', validateBody(updateAlertChannelSchema), async (req, res) => {
  const id = req.params.id;
  const [existing] = await db.select().from(alertChannels).where(eq(alertChannels.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: 'Alert channel not found' });
    return;
  }

  const input = req.body;
  const updateData: Record<string, unknown> = { updatedAt: Date.now() };
  if (input.name !== undefined) updateData.name = input.name;
  if (input.type !== undefined) updateData.type = input.type;
  if (input.enabled !== undefined) updateData.enabled = input.enabled;
  if (input.isDefault !== undefined) updateData.isDefault = input.isDefault;
  if (Array.isArray(input.events)) updateData.eventsJson = JSON.stringify(input.events);

  if (input.config && Object.keys(input.config).length > 0) {
    const prev = decryptJson<Record<string, unknown>>(existing.configEncrypted, {});
    const merged: Record<string, unknown> = { ...prev };
    for (const [k, v] of Object.entries(input.config as Record<string, unknown>)) {
      if (v !== undefined && v !== '') {
        merged[k] = v;
      }
    }
    updateData.configEncrypted = encryptJson(merged);
  }

  await db.update(alertChannels).set(updateData).where(eq(alertChannels.id, id));
  res.json({ ok: true });
});

alertChannelsRouter.delete('/:id', async (req, res) => {
  await db.delete(alertChannels).where(eq(alertChannels.id, req.params.id));
  res.json({ ok: true });
});

alertChannelsRouter.post('/:id/test', async (req, res) => {
  const [channel] = await db
    .select()
    .from(alertChannels)
    .where(eq(alertChannels.id, req.params.id))
    .limit(1);

  if (!channel) {
    res.status(404).json({ error: 'Alert channel not found' });
    return;
  }

  try {
    const cfg = decryptJson<Record<string, unknown>>(channel.configEncrypted, {});
    await dispatchToChannel(channel.type, cfg, {
      event: 'monitor.up',
      title: `Test notification from StatusDeck`,
      message: `Your alert channel "${channel.name}" (${channel.type}) is configured correctly and ready to deliver alerts.`,
      severity: 'ok',
      monitorName: 'StatusDeck Self-Test',
      responseTimeMs: 42,
      timestamp: Date.now(),
    });
    res.json({ ok: true, message: 'Test notification delivered successfully' });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to deliver test notification',
    });
  }
});
