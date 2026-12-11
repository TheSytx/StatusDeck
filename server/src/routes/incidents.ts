import { Router } from 'express';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  addIncidentUpdateSchema,
  bulkIncidentActionSchema,
  createIncidentSchema,
  updateIncidentSchema,
  updateIncidentUpdateSchema,
} from '@statusdeck/shared';
import { db } from '../db/index.js';
import {
  incidentComponents,
  incidents,
  incidentUpdates,
  statusPageComponents,
  statusPages,
} from '../db/schema.js';
import { generateId } from '../lib/crypto.js';
import { sseHub } from '../lib/sse.js';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { notifyPageSubscribers, sendGlobalAlert } from '../services/notification-service.js';

export const incidentsRouter = Router();
incidentsRouter.use(requireAuth);

incidentsRouter.get('/', async (_req, res) => {
  const [incRows, updates, links, pages, components] = await Promise.all([
    db.select().from(incidents).orderBy(desc(incidents.startedAt), sql`rowid DESC`),
    db.select().from(incidentUpdates).orderBy(desc(incidentUpdates.createdAt), sql`rowid DESC`),
    db.select().from(incidentComponents),
    db.select().from(statusPages),
    db.select().from(statusPageComponents),
  ]);

  const pageMap = new Map(pages.map((p) => [p.id, p]));
  const compMap = new Map(components.map((c) => [c.id, c]));

  const result = incRows.map((inc) => ({
    ...inc,
    statusPageName: pageMap.get(inc.statusPageId)?.name ?? 'Unknown Page',
    statusPageSlug: pageMap.get(inc.statusPageId)?.slug ?? '',
    affectedComponents: links
      .filter((l) => l.incidentId === inc.id)
      .map((l) => {
        const comp = compMap.get(l.componentId);
        return comp ? { id: comp.id, name: comp.name } : null;
      })
      .filter((x): x is { id: string; name: string } => x !== null),
    updates: updates.filter((u) => u.incidentId === inc.id),
  }));

  res.json({ incidents: result });
});

incidentsRouter.post('/', validateBody(createIncidentSchema), async (req, res) => {
  const input = req.body as {
    statusPageId: string;
    title: string;
    status: string;
    impact: string;
    message: string;
    componentIds?: string[];
    startedAt?: number;
  };
  const now = Date.now();
  const effectiveStart = input.startedAt ?? now;
  const id = generateId('inc');
  const isResolved = input.status === 'resolved';

  await db.insert(incidents).values({
    id,
    statusPageId: input.statusPageId,
    monitorId: null,
    title: input.title,
    status: input.status,
    impact: input.impact,
    isAuto: false,
    startedAt: effectiveStart,
    resolvedAt: isResolved ? effectiveStart : null,
    downtimeSeconds: isResolved ? 0 : null,
    createdAt: now,
    updatedAt: now,
  });

  await db.insert(incidentUpdates).values({
    id: generateId('upd'),
    incidentId: id,
    status: input.status,
    message: input.message,
    createdAt: effectiveStart,
  });

  if (Array.isArray(input.componentIds)) {
    for (const componentId of input.componentIds) {
      await db
        .insert(incidentComponents)
        .values({ incidentId: id, componentId })
        .onConflictDoNothing();
    }
  }

  sseHub.broadcast('incident.created', {
    incidentId: id,
    statusPageId: input.statusPageId,
    title: input.title,
    status: input.status,
  });

  const [page] = await db
    .select()
    .from(statusPages)
    .where(eq(statusPages.id, input.statusPageId))
    .limit(1);

  void sendGlobalAlert({
    event: 'incident.created',
    title: `Incident: ${input.title}`,
    message: input.message,
    severity: input.impact === 'minor' ? 'warning' : 'critical',
    statusPageName: page?.name,
    timestamp: now,
  });

  if (page) {
    void notifyPageSubscribers(page.id, page.name, page.slug, input.title, input.message);
  }

  res.status(201).json({ id });
});

incidentsRouter.post('/bulk', validateBody(bulkIncidentActionSchema), async (req, res) => {
  const { ids, action, payload } = req.body as {
    ids: string[];
    action: 'resolve' | 'update' | 'delete';
    payload?: {
      status?: 'investigating' | 'identified' | 'monitoring' | 'resolved';
      impact?: 'minor' | 'major' | 'critical';
      message?: string;
    };
  };

  const uniqueIds = Array.from(new Set(ids));
  const targetIncidents = await db
    .select()
    .from(incidents)
    .where(inArray(incidents.id, uniqueIds));

  if (targetIncidents.length === 0) {
    res.status(404).json({ error: 'No matching incidents found' });
    return;
  }

  const targetIds = targetIncidents.map((i) => i.id);
  const now = Date.now();

  if (action === 'resolve') {
    const openIncidents = targetIncidents.filter((inc) => inc.status !== 'resolved');
    const skipped = targetIncidents.length - openIncidents.length;
    const msg = payload?.message?.trim() || 'Incident resolved.';

    for (const inc of openIncidents) {
      const resolvedAt = Math.max(inc.startedAt, now);
      const downtimeSeconds = Math.max(0, Math.round((resolvedAt - inc.startedAt) / 1000));
      await db
        .update(incidents)
        .set({
          status: 'resolved',
          resolvedAt,
          downtimeSeconds,
          updatedAt: now,
        })
        .where(eq(incidents.id, inc.id));

      await db.insert(incidentUpdates).values({
        id: generateId('upd'),
        incidentId: inc.id,
        status: 'resolved',
        message: msg,
        createdAt: resolvedAt,
      });
    }

    sseHub.broadcast('incident.updated', {
      bulk: true,
      action: 'resolve',
      ids: openIncidents.map((i) => i.id),
    });

    res.json({ ok: true, action, affected: openIncidents.length, skipped });
    return;
  }

  if (action === 'update') {
    const hasStatus = payload?.status !== undefined;
    const hasImpact = payload?.impact !== undefined;
    const trimmedMessage = payload?.message?.trim() || '';

    if (!hasStatus && !hasImpact && !trimmedMessage) {
      res.status(400).json({ error: 'Provide at least one field to update' });
      return;
    }

    for (const inc of targetIncidents) {
      const nextStatus = payload?.status ?? inc.status;
      const isResolved = nextStatus === 'resolved';
      const nextResolvedAt = isResolved ? (inc.resolvedAt ?? Math.max(inc.startedAt, now)) : null;
      const nextDowntimeSeconds =
        nextResolvedAt !== null
          ? Math.max(0, Math.round((nextResolvedAt - inc.startedAt) / 1000))
          : null;

      await db
        .update(incidents)
        .set({
          ...(hasStatus ? { status: nextStatus, resolvedAt: nextResolvedAt, downtimeSeconds: nextDowntimeSeconds } : {}),
          ...(hasImpact ? { impact: payload!.impact } : {}),
          updatedAt: now,
        })
        .where(eq(incidents.id, inc.id));

      if (trimmedMessage) {
        await db.insert(incidentUpdates).values({
          id: generateId('upd'),
          incidentId: inc.id,
          status: nextStatus,
          message: trimmedMessage,
          createdAt: now,
        });
      }
    }

    sseHub.broadcast('incident.updated', {
      bulk: true,
      action: 'update',
      ids: targetIds,
    });

    res.json({ ok: true, action, affected: targetIds.length, skipped: 0 });
    return;
  }

  // action === 'delete'
  await db.delete(incidents).where(inArray(incidents.id, targetIds));

  sseHub.broadcast('incident.updated', {
    bulk: true,
    action: 'delete',
    ids: targetIds,
  });

  res.json({ ok: true, action, affected: targetIds.length, skipped: 0 });
});

incidentsRouter.post(
  '/:id/updates',
  validateBody(addIncidentUpdateSchema),
  async (req, res) => {
    const id = req.params.id;
    const [incident] = await db.select().from(incidents).where(eq(incidents.id, id)).limit(1);
    if (!incident) {
      res.status(404).json({ error: 'Incident not found' });
      return;
    }

    const { status, message, createdAt } = req.body as {
      status: string;
      message: string;
      createdAt?: number;
    };
    const now = Date.now();
    const effectiveTs = createdAt ?? now;

    await db.insert(incidentUpdates).values({
      id: generateId('upd'),
      incidentId: id,
      status,
      message,
      createdAt: effectiveTs,
    });

    // Recompute incident status / bounds from chronologically ordered updates (createdAt DESC, rowid DESC)
    const allUpdates = await db
      .select()
      .from(incidentUpdates)
      .where(eq(incidentUpdates.incidentId, id))
      .orderBy(desc(incidentUpdates.createdAt), sql`rowid DESC`);

    const newest = allUpdates[0];
    const effectiveStatus = newest ? newest.status : status;
    const isResolved = effectiveStatus === 'resolved';
    const nextStartedAt = Math.min(incident.startedAt, effectiveTs);
    const nextResolvedAt = isResolved
      ? Math.max(nextStartedAt, newest ? newest.createdAt : effectiveTs)
      : null;
    const nextDowntimeSeconds =
      nextResolvedAt !== null
        ? Math.max(0, Math.round((nextResolvedAt - nextStartedAt) / 1000))
        : null;

    await db
      .update(incidents)
      .set({
        status: effectiveStatus,
        startedAt: nextStartedAt,
        resolvedAt: nextResolvedAt,
        downtimeSeconds: nextDowntimeSeconds,
        updatedAt: now,
      })
      .where(eq(incidents.id, id));

    sseHub.broadcast('incident.updated', {
      incidentId: id,
      statusPageId: incident.statusPageId,
      status,
    });

    const [page] = await db
      .select()
      .from(statusPages)
      .where(eq(statusPages.id, incident.statusPageId))
      .limit(1);

    void sendGlobalAlert({
      event: isResolved ? 'incident.resolved' : 'incident.updated',
      title: `${isResolved ? 'Resolved' : 'Update'}: ${incident.title}`,
      message,
      severity: isResolved ? 'ok' : 'warning',
      statusPageName: page?.name,
      timestamp: now,
    });

    if (page) {
      void notifyPageSubscribers(
        page.id,
        page.name,
        page.slug,
        `${isResolved ? 'Resolved' : 'Update'}: ${incident.title}`,
        message,
      );
    }

    res.status(201).json({ ok: true });
  },
);

incidentsRouter.patch('/:id', validateBody(updateIncidentSchema), async (req, res) => {
  const id = req.params.id;
  const [existing] = await db.select().from(incidents).where(eq(incidents.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: 'Incident not found' });
    return;
  }

  const input = req.body as {
    title?: string;
    status?: string;
    impact?: string;
    componentIds?: string[];
    startedAt?: number;
    resolvedAt?: number | null;
  };
  const now = Date.now();
  const nextStatus = input.status ?? existing.status;
  const nextStartedAt = input.startedAt ?? existing.startedAt;
  let nextResolvedAt: number | null;

  if (nextStatus === 'resolved') {
    if (input.resolvedAt !== undefined) {
      nextResolvedAt = input.resolvedAt ?? existing.resolvedAt ?? now;
    } else {
      nextResolvedAt = existing.resolvedAt ?? now;
    }
    if (nextResolvedAt < nextStartedAt) {
      res.status(400).json({ error: 'Resolved time cannot be earlier than start time' });
      return;
    }
  } else {
    nextResolvedAt = null;
  }

  const nextDowntimeSeconds =
    nextResolvedAt !== null
      ? Math.max(0, Math.round((nextResolvedAt - nextStartedAt) / 1000))
      : null;

  const updateData: Record<string, unknown> = {
    updatedAt: now,
    startedAt: nextStartedAt,
    resolvedAt: nextResolvedAt,
    downtimeSeconds: nextDowntimeSeconds,
  };

  if (input.title !== undefined) updateData.title = input.title;
  if (input.impact !== undefined) updateData.impact = input.impact;
  if (input.status !== undefined) updateData.status = input.status;

  await db.update(incidents).set(updateData).where(eq(incidents.id, id));

  if (Array.isArray(input.componentIds)) {
    await db.delete(incidentComponents).where(eq(incidentComponents.incidentId, id));
    for (const componentId of input.componentIds) {
      await db
        .insert(incidentComponents)
        .values({ incidentId: id, componentId })
        .onConflictDoNothing();
    }
  }

  sseHub.broadcast('incident.updated', {
    incidentId: id,
    statusPageId: existing.statusPageId,
    status: input.status ?? existing.status,
  });

  res.json({ ok: true });
});

incidentsRouter.patch(
  '/:id/updates/:updateId',
  validateBody(updateIncidentUpdateSchema),
  async (req, res) => {
    const { id, updateId } = req.params;
    const [incident] = await db.select().from(incidents).where(eq(incidents.id, id)).limit(1);
    if (!incident) {
      res.status(404).json({ error: 'Incident not found' });
      return;
    }

    const [existingUpdate] = await db
      .select()
      .from(incidentUpdates)
      .where(and(eq(incidentUpdates.id, updateId), eq(incidentUpdates.incidentId, id)))
      .limit(1);

    if (!existingUpdate) {
      res.status(404).json({ error: 'Incident update not found' });
      return;
    }

    const { status, message, createdAt } = req.body as {
      status: string;
      message: string;
      createdAt?: number;
    };

    // Remember previous earliest update before editing
    const beforeUpdates = await db
      .select()
      .from(incidentUpdates)
      .where(eq(incidentUpdates.incidentId, id))
      .orderBy(desc(incidentUpdates.createdAt), sql`rowid DESC`);
    const prevEarliestId = beforeUpdates[beforeUpdates.length - 1]?.id;

    await db
      .update(incidentUpdates)
      .set({
        status,
        message,
        ...(createdAt !== undefined ? { createdAt } : {}),
      })
      .where(eq(incidentUpdates.id, updateId));

    // Re-query ordered updates (createdAt DESC, rowid DESC) and keep incident status, bounds & duration in sync
    const afterUpdates = await db
      .select()
      .from(incidentUpdates)
      .where(eq(incidentUpdates.incidentId, id))
      .orderBy(desc(incidentUpdates.createdAt), sql`rowid DESC`);

    const newest = afterUpdates[0];
    const earliest = afterUpdates[afterUpdates.length - 1];
    if (newest && earliest) {
      const now = Date.now();
      const isResolved = newest.status === 'resolved';
      let nextStartedAt = incident.startedAt;
      if (createdAt !== undefined) {
        if (prevEarliestId === updateId || earliest.createdAt < incident.startedAt) {
          nextStartedAt = earliest.createdAt;
        }
      }
      let nextResolvedAt: number | null = null;
      if (isResolved) {
        if (newest.id === updateId && createdAt !== undefined) {
          nextResolvedAt = newest.createdAt;
        } else {
          nextResolvedAt = incident.resolvedAt ?? newest.createdAt;
        }
        if (nextResolvedAt < nextStartedAt) {
          nextStartedAt = Math.min(nextStartedAt, nextResolvedAt);
        }
      }
      const nextDowntimeSeconds =
        nextResolvedAt !== null
          ? Math.max(0, Math.round((nextResolvedAt - nextStartedAt) / 1000))
          : null;

      await db
        .update(incidents)
        .set({
          status: newest.status,
          startedAt: nextStartedAt,
          resolvedAt: nextResolvedAt,
          downtimeSeconds: nextDowntimeSeconds,
          updatedAt: now,
        })
        .where(eq(incidents.id, id));
    }

    sseHub.broadcast('incident.updated', { incidentId: id, statusPageId: incident.statusPageId });
    res.json({ ok: true });
  },
);

incidentsRouter.delete('/:id/updates/:updateId', async (req, res) => {
  const { id, updateId } = req.params;
  const [incident] = await db.select().from(incidents).where(eq(incidents.id, id)).limit(1);
  if (!incident) {
    res.status(404).json({ error: 'Incident not found' });
    return;
  }

  const allUpdates = await db
    .select()
    .from(incidentUpdates)
    .where(eq(incidentUpdates.incidentId, id))
    .orderBy(desc(incidentUpdates.createdAt), sql`rowid DESC`);

  if (allUpdates.length <= 1) {
    res.status(400).json({ error: 'An incident must have at least one timeline update' });
    return;
  }

  await db
    .delete(incidentUpdates)
    .where(and(eq(incidentUpdates.id, updateId), eq(incidentUpdates.incidentId, id)));

  const remaining = allUpdates.filter((u) => u.id !== updateId);
  const newest = remaining[0];
  if (newest) {
    const now = Date.now();
    const isResolved = newest.status === 'resolved';
    await db
      .update(incidents)
      .set({
        status: newest.status,
        resolvedAt: isResolved ? incident.resolvedAt ?? now : null,
        downtimeSeconds: isResolved ? incident.downtimeSeconds : null,
        updatedAt: now,
      })
      .where(eq(incidents.id, id));
  }

  sseHub.broadcast('incident.updated', { incidentId: id, statusPageId: incident.statusPageId });
  res.json({ ok: true });
});

incidentsRouter.delete('/:id', async (req, res) => {
  await db.delete(incidents).where(eq(incidents.id, req.params.id));
  res.json({ ok: true });
});
