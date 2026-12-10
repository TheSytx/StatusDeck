import { Router } from 'express';
import { desc, eq } from 'drizzle-orm';
import { createMaintenanceSchema, updateMaintenanceSchema } from '@statusdeck/shared';
import { db } from '../db/index.js';
import {
  maintenanceMonitors,
  maintenances,
  monitors,
  statusPages,
} from '../db/schema.js';
import { generateId } from '../lib/crypto.js';
import { sseHub } from '../lib/sse.js';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { notifyPageSubscribers, sendGlobalAlert } from '../services/notification-service.js';

export const maintenancesRouter = Router();
maintenancesRouter.use(requireAuth);

maintenancesRouter.get('/', async (_req, res) => {
  const [rows, links, pages, allMonitors] = await Promise.all([
    db.select().from(maintenances).orderBy(desc(maintenances.scheduledStart)),
    db.select().from(maintenanceMonitors),
    db.select().from(statusPages),
    db.select({ id: monitors.id, name: monitors.name }).from(monitors),
  ]);

  const pageMap = new Map(pages.map((p) => [p.id, p]));
  const monMap = new Map(allMonitors.map((m) => [m.id, m.name]));

  const result = rows.map((m) => ({
    ...m,
    statusPageName: pageMap.get(m.statusPageId)?.name ?? 'Unknown Page',
    monitorIds: links.filter((l) => l.maintenanceId === m.id).map((l) => l.monitorId),
    monitorNames: links
      .filter((l) => l.maintenanceId === m.id)
      .map((l) => monMap.get(l.monitorId))
      .filter((n): n is string => Boolean(n)),
  }));

  res.json({ maintenances: result });
});

maintenancesRouter.post('/', validateBody(createMaintenanceSchema), async (req, res) => {
  const input = req.body;
  if (input.scheduledEnd <= input.scheduledStart) {
    res.status(400).json({ error: 'End time must be after start time' });
    return;
  }

  const now = Date.now();
  const id = generateId('mnt');
  const computedStatus =
    now >= input.scheduledStart && now <= input.scheduledEnd
      ? 'in_progress'
      : input.status || 'scheduled';

  await db.insert(maintenances).values({
    id,
    statusPageId: input.statusPageId,
    title: input.title,
    description: input.description,
    status: computedStatus,
    scheduledStart: input.scheduledStart,
    scheduledEnd: input.scheduledEnd,
    suppressAlerts: input.suppressAlerts ?? true,
    createdAt: now,
    updatedAt: now,
  });

  if (Array.isArray(input.monitorIds)) {
    for (const monitorId of input.monitorIds) {
      await db
        .insert(maintenanceMonitors)
        .values({ maintenanceId: id, monitorId })
        .onConflictDoNothing();
    }
  }

  sseHub.broadcast('maintenance.updated', { id, status: computedStatus });

  const [page] = await db
    .select()
    .from(statusPages)
    .where(eq(statusPages.id, input.statusPageId))
    .limit(1);

  void sendGlobalAlert({
    event: 'maintenance.scheduled',
    title: `Scheduled Maintenance: ${input.title}`,
    message: input.description,
    severity: 'info',
    statusPageName: page?.name,
    timestamp: now,
  });

  if (page) {
    void notifyPageSubscribers(
      page.id,
      page.name,
      page.slug,
      `Scheduled Maintenance: ${input.title}`,
      input.description,
    );
  }

  res.status(201).json({ id });
});

maintenancesRouter.patch('/:id', validateBody(updateMaintenanceSchema), async (req, res) => {
  const id = req.params.id;
  const [existing] = await db.select().from(maintenances).where(eq(maintenances.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: 'Maintenance window not found' });
    return;
  }

  const input = req.body;
  const updateData: Record<string, unknown> = { updatedAt: Date.now() };
  for (const field of [
    'statusPageId',
    'title',
    'description',
    'status',
    'scheduledStart',
    'scheduledEnd',
    'suppressAlerts',
  ] as const) {
    if (input[field] !== undefined) {
      updateData[field] = input[field];
    }
  }

  await db.update(maintenances).set(updateData).where(eq(maintenances.id, id));

  if (Array.isArray(input.monitorIds)) {
    await db.delete(maintenanceMonitors).where(eq(maintenanceMonitors.maintenanceId, id));
    for (const monitorId of input.monitorIds) {
      await db
        .insert(maintenanceMonitors)
        .values({ maintenanceId: id, monitorId })
        .onConflictDoNothing();
    }
  }

  sseHub.broadcast('maintenance.updated', { id });
  res.json({ ok: true });
});

maintenancesRouter.delete('/:id', async (req, res) => {
  await db.delete(maintenances).where(eq(maintenances.id, req.params.id));
  sseHub.broadcast('maintenance.updated', { id: req.params.id, deleted: true });
  res.json({ ok: true });
});
