import { Router } from 'express';
import { asc, eq } from 'drizzle-orm';
import { createMonitorGroupSchema, updateMonitorGroupSchema } from '@statusdeck/shared';
import { db, sqlite } from '../db/index.js';
import { monitorGroups } from '../db/schema.js';
import { generateId } from '../lib/crypto.js';
import { sseHub } from '../lib/sse.js';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';

export const monitorGroupsRouter = Router();
monitorGroupsRouter.use(requireAuth);

monitorGroupsRouter.get('/', async (_req, res) => {
  const rows = await db
    .select()
    .from(monitorGroups)
    .orderBy(asc(monitorGroups.sortOrder), asc(monitorGroups.createdAt));

  res.json({ groups: rows });
});

monitorGroupsRouter.post('/', validateBody(createMonitorGroupSchema), async (req, res) => {
  const now = Date.now();
  const id = generateId('mgrp');

  let sortOrder: number;
  if (typeof req.body.sortOrder === 'number') {
    sortOrder = req.body.sortOrder;
  } else {
    const row = sqlite
      .prepare(`SELECT COALESCE(MAX(sort_order), -1) AS maxSort FROM monitor_groups`)
      .get() as { maxSort: number } | undefined;
    sortOrder = (row?.maxSort ?? -1) + 1;
  }

  await db.insert(monitorGroups).values({
    id,
    name: req.body.name,
    sortOrder,
    createdAt: now,
  });

  const [created] = await db
    .select()
    .from(monitorGroups)
    .where(eq(monitorGroups.id, id))
    .limit(1);

  res.status(201).json({ group: created });
});

monitorGroupsRouter.patch('/:id', validateBody(updateMonitorGroupSchema), async (req, res) => {
  const id = req.params.id;
  const [existing] = await db
    .select()
    .from(monitorGroups)
    .where(eq(monitorGroups.id, id))
    .limit(1);

  if (!existing) {
    res.status(404).json({ error: 'Monitor group not found' });
    return;
  }

  const updateData: Record<string, unknown> = {};
  if (req.body.name !== undefined) {
    updateData.name = req.body.name;
  }
  if (req.body.sortOrder !== undefined) {
    updateData.sortOrder = req.body.sortOrder;
  }

  if (Object.keys(updateData).length > 0) {
    await db.update(monitorGroups).set(updateData).where(eq(monitorGroups.id, id));
  }

  const [updated] = await db
    .select()
    .from(monitorGroups)
    .where(eq(monitorGroups.id, id))
    .limit(1);

  res.json({ group: updated });
});

monitorGroupsRouter.delete('/:id', async (req, res) => {
  const id = req.params.id;
  const now = Date.now();

  const deleted = sqlite.transaction(() => {
    const existing = sqlite
      .prepare(`SELECT id FROM monitor_groups WHERE id = ? LIMIT 1`)
      .get(id) as { id: string } | undefined;
    if (!existing) return false;

    // Preserve all monitors inside this group by moving them to Ungrouped (group_id = NULL)
    sqlite
      .prepare(`UPDATE monitors SET group_id = NULL, updated_at = ? WHERE group_id = ?`)
      .run(now, id);

    sqlite.prepare(`DELETE FROM monitor_groups WHERE id = ?`).run(id);
    return true;
  })();

  if (!deleted) {
    res.status(404).json({ error: 'Monitor group not found' });
    return;
  }

  sseHub.broadcast('monitor.status', { groupDeleted: id });
  res.json({ ok: true });
});
