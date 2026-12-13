import { Router } from 'express';
import { desc, eq } from 'drizzle-orm';
import {
  createComponentGroupSchema,
  createComponentSchema,
  createStatusPageSchema,
  DEFAULT_UPDATE_CHANNELS,
  reorderStatusPageComponentsSchema,
  reorderStatusPageItemsSchema,
  UPDATE_CHANNEL_TYPES,
  updateComponentGroupSchema,
  updateComponentSchema,
  updateStatusPageSchema,
  type UpdateChannelType,
} from '@statusdeck/shared';
import { db, sqlite } from '../db/index.js';
import {
  componentGroups,
  statusPageComponents,
  statusPages,
  subscribers,
} from '../db/schema.js';
import { generateId } from '../lib/crypto.js';
import { sseHub } from '../lib/sse.js';
import { requireAuth } from '../middleware/auth.js';
import { invalidateCustomDomainCache } from '../middleware/custom-domain.js';
import { validateBody } from '../middleware/validate.js';
import {
  normalizeHostname,
  syncDomainWithProvider,
  verifyStatusPageDomain,
} from '../services/domain-service.js';

export const statusPagesRouter = Router();
statusPagesRouter.use(requireAuth);

function parseEnabledUpdateChannels(raw: string | null | undefined): UpdateChannelType[] {
  if (!raw) return [...DEFAULT_UPDATE_CHANNELS];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_UPDATE_CHANNELS];
    const allowed = new Set<string>(UPDATE_CHANNEL_TYPES);
    return parsed.filter((v): v is UpdateChannelType => typeof v === 'string' && allowed.has(v));
  } catch {
    return [...DEFAULT_UPDATE_CHANNELS];
  }
}

function serializeStatusPage<T extends typeof statusPages.$inferSelect>(p: T) {
  return {
    ...p,
    enabledUpdateChannels: parseEnabledUpdateChannels(p.enabledUpdateChannels),
  };
}

statusPagesRouter.get('/', async (_req, res) => {
  const [pages, groups, components, subs] = await Promise.all([
    db.select().from(statusPages).orderBy(desc(statusPages.createdAt)),
    db.select().from(componentGroups),
    db.select().from(statusPageComponents),
    db.select().from(subscribers),
  ]);

  const enriched = pages.map((p) => ({
    ...serializeStatusPage(p),
    groupCount: groups.filter((g) => g.statusPageId === p.id).length,
    componentCount: components.filter((c) => c.statusPageId === p.id).length,
    subscriberCount: subs.filter((s) => s.statusPageId === p.id).length,
  }));

  res.json({ statusPages: enriched });
});

statusPagesRouter.get('/:id', async (req, res) => {
  const [page] = await db
    .select()
    .from(statusPages)
    .where(eq(statusPages.id, req.params.id))
    .limit(1);

  if (!page) {
    res.status(404).json({ error: 'Status page not found' });
    return;
  }

  const [groups, components] = await Promise.all([
    db
      .select()
      .from(componentGroups)
      .where(eq(componentGroups.statusPageId, page.id))
      .orderBy(componentGroups.sortOrder, componentGroups.createdAt),
    db
      .select()
      .from(statusPageComponents)
      .where(eq(statusPageComponents.statusPageId, page.id))
      .orderBy(statusPageComponents.sortOrder, statusPageComponents.createdAt),
  ]);

  res.json({ statusPage: serializeStatusPage(page), groups, components });
});

statusPagesRouter.post('/', validateBody(createStatusPageSchema), async (req, res) => {
  const input = req.body;
  const now = Date.now();
  const id = generateId('sp');

  const normalizedCustomDomain = input.customDomain ? normalizeHostname(input.customDomain) : null;

  try {
    await db.insert(statusPages).values({
      id,
      name: input.name,
      slug: input.slug.toLowerCase(),
      customDomain: normalizedCustomDomain || null,
      description: input.description || null,
      logoUrl: input.logoUrl || null,
      logoLinkUrl: input.logoLinkUrl || null,
      faviconUrl: input.faviconUrl || null,
      brandColor: input.brandColor || '#05d7a0',
      theme: input.theme || 'light',
      layoutStyle: input.layoutStyle === 'boxed' ? 'boxed' : 'free',
      allowThemeToggle: input.allowThemeToggle ?? true,
      uptimeDays: input.uptimeDays ?? 90,
      uptimeDecimals: input.uptimeDecimals ?? 2,
      uptimeDataSource:
        input.uptimeDataSource === 'incidents_only' ? 'incidents_only' : 'monitor_checks',
      recentNoticesDays: input.recentNoticesDays ?? 7,
      historyDepth: input.historyDepth || 'all',
      serviceStartedDate: input.serviceStartedDate || null,
      dateFormat: input.dateFormat || 'MMMM DD, YYYY',
      shortDateFormat: input.shortDateFormat || 'MMM DD, YYYY',
      timeFormat: input.timeFormat || '12h',
      timezone: input.timezone || 'UTC',
      enableUpdates: input.enableUpdates ?? true,
      enabledUpdateChannels: JSON.stringify(
        Array.isArray(input.enabledUpdateChannels)
          ? input.enabledUpdateChannels
          : DEFAULT_UPDATE_CHANNELS,
      ),
      language: input.language || 'en',
      isPublic: input.isPublic ?? true,
      showUptimePercentage: input.showUptimePercentage ?? true,
      autoCreateIncidents: input.autoCreateIncidents ?? true,
      footerText: input.footerText || null,
      createdAt: now,
      updatedAt: now,
    });
    invalidateCustomDomainCache();
    const domainSync = normalizedCustomDomain
      ? await syncDomainWithProvider('upsert', normalizedCustomDomain)
      : null;
    const [created] = await db.select().from(statusPages).where(eq(statusPages.id, id)).limit(1);
    res.status(201).json({
      statusPage: created ? serializeStatusPage(created) : null,
      domainSync,
    });
  } catch (err) {
    res.status(409).json({
      error: err instanceof Error ? err.message : 'Slug or custom domain already in use',
    });
  }
});

statusPagesRouter.patch('/:id', validateBody(updateStatusPageSchema), async (req, res) => {
  const id = req.params.id;
  const [existing] = await db.select().from(statusPages).where(eq(statusPages.id, id)).limit(1);
  if (!existing) {
    res.status(404).json({ error: 'Status page not found' });
    return;
  }

  const input = req.body;
  const updateData: Record<string, unknown> = { updatedAt: Date.now() };
  const fields = [
    'name',
    'slug',
    'customDomain',
    'description',
    'logoUrl',
    'logoLinkUrl',
    'faviconUrl',
    'brandColor',
    'theme',
    'layoutStyle',
    'allowThemeToggle',
    'uptimeDays',
    'uptimeDecimals',
    'uptimeDataSource',
    'recentNoticesDays',
    'historyDepth',
    'serviceStartedDate',
    'dateFormat',
    'shortDateFormat',
    'timeFormat',
    'timezone',
    'enableUpdates',
    'enabledUpdateChannels',
    'language',
    'isPublic',
    'showUptimePercentage',
    'autoCreateIncidents',
    'footerText',
  ] as const;

  for (const field of fields) {
    if (input[field] !== undefined) {
      if (field === 'customDomain') {
        updateData[field] = input[field] ? normalizeHostname(String(input[field])) || null : null;
      } else if (field === 'slug') {
        updateData[field] = input[field] ? String(input[field]).toLowerCase() : null;
      } else if (field === 'enabledUpdateChannels') {
        updateData[field] = JSON.stringify(
          Array.isArray(input[field]) ? input[field] : DEFAULT_UPDATE_CHANNELS,
        );
      } else {
        updateData[field] = input[field] === '' ? null : input[field];
      }
    }
  }

  try {
    await db.update(statusPages).set(updateData).where(eq(statusPages.id, id));
    invalidateCustomDomainCache();

    let domainSync = null;
    if (input.customDomain !== undefined) {
      const prevDomain = existing.customDomain || null;
      const nextDomain = (updateData.customDomain as string | null) || null;
      if (nextDomain !== prevDomain) {
        if (nextDomain) {
          domainSync = await syncDomainWithProvider('upsert', nextDomain, prevDomain);
        } else if (prevDomain) {
          domainSync = await syncDomainWithProvider('remove', prevDomain);
        }
      }
    }

    const [updated] = await db.select().from(statusPages).where(eq(statusPages.id, id)).limit(1);
    res.json({
      statusPage: updated ? serializeStatusPage(updated) : null,
      domainSync,
    });
  } catch (err) {
    res.status(409).json({
      error: err instanceof Error ? err.message : 'Slug or custom domain conflict',
    });
  }
});

statusPagesRouter.delete('/:id', async (req, res) => {
  const [existing] = await db
    .select({ customDomain: statusPages.customDomain })
    .from(statusPages)
    .where(eq(statusPages.id, req.params.id))
    .limit(1);
  await db.delete(statusPages).where(eq(statusPages.id, req.params.id));
  invalidateCustomDomainCache();
  if (existing?.customDomain) {
    await syncDomainWithProvider('remove', existing.customDomain).catch(() => null);
  }
  res.json({ ok: true });
});

// Sync custom domain with active external provider (Cloudflare Tunnel / Cloudflare for SaaS)
statusPagesRouter.post('/:id/sync-domain', async (req, res) => {
  const [page] = await db
    .select()
    .from(statusPages)
    .where(eq(statusPages.id, req.params.id))
    .limit(1);

  if (!page) {
    res.status(404).json({ error: 'Status page not found' });
    return;
  }

  if (!page.customDomain) {
    res.status(400).json({ error: 'No custom domain configured on this status page' });
    return;
  }

  const syncResult = await syncDomainWithProvider('upsert', page.customDomain);
  if (!syncResult.ok) {
    res.status(400).json({ error: syncResult.error || 'Provider sync failed', sync: syncResult });
    return;
  }
  res.json({ sync: syncResult });
});

// Comprehensive DNS + Target + Live HTTPS Routing + Provider verification
statusPagesRouter.post('/:id/verify-domain', async (req, res) => {
  const [page] = await db
    .select()
    .from(statusPages)
    .where(eq(statusPages.id, req.params.id))
    .limit(1);

  if (!page) {
    res.status(404).json({ error: 'Status page not found' });
    return;
  }

  if (!page.customDomain) {
    res.status(400).json({ error: 'No custom domain configured on this status page' });
    return;
  }

  const result = await verifyStatusPageDomain(page.customDomain, page.slug);
  res.json(result);
});

function getNextTopLevelSortOrder(statusPageId: string): number {
  const grpMax = sqlite
    .prepare(
      `SELECT COALESCE(MAX(sort_order), -1) AS maxSort FROM component_groups WHERE status_page_id = ?`,
    )
    .get(statusPageId) as { maxSort: number } | undefined;
  const compMax = sqlite
    .prepare(
      `SELECT COALESCE(MAX(sort_order), -1) AS maxSort FROM status_page_components WHERE status_page_id = ? AND group_id IS NULL`,
    )
    .get(statusPageId) as { maxSort: number } | undefined;
  return Math.max(grpMax?.maxSort ?? -1, compMax?.maxSort ?? -1) + 1;
}

function getNextGroupComponentSortOrder(statusPageId: string, groupId: string): number {
  const row = sqlite
    .prepare(
      `SELECT COALESCE(MAX(sort_order), -1) AS maxSort FROM status_page_components WHERE status_page_id = ? AND group_id = ?`,
    )
    .get(statusPageId, groupId) as { maxSort: number } | undefined;
  return (row?.maxSort ?? -1) + 1;
}

// Component Groups
statusPagesRouter.post(
  '/:id/groups',
  validateBody(createComponentGroupSchema),
  async (req, res) => {
    const now = Date.now();
    const id = generateId('grp');
    const sortOrder =
      typeof req.body.sortOrder === 'number'
        ? req.body.sortOrder
        : getNextTopLevelSortOrder(req.params.id);
    await db.insert(componentGroups).values({
      id,
      statusPageId: req.params.id,
      name: req.body.name,
      description: req.body.description || null,
      collapsedByDefault: req.body.collapsedByDefault ?? true,
      sortOrder,
      createdAt: now,
      updatedAt: now,
    });
    const [created] = await db
      .select()
      .from(componentGroups)
      .where(eq(componentGroups.id, id))
      .limit(1);
    res.status(201).json({ group: created });
  },
);

statusPagesRouter.patch(
  '/:id/groups/:groupId',
  validateBody(updateComponentGroupSchema),
  async (req, res) => {
    const updateData: Record<string, unknown> = { updatedAt: Date.now() };
    for (const f of ['name', 'description', 'collapsedByDefault', 'sortOrder'] as const) {
      if (req.body[f] !== undefined) {
        updateData[f] = req.body[f] === '' ? null : req.body[f];
      }
    }
    await db
      .update(componentGroups)
      .set(updateData)
      .where(eq(componentGroups.id, req.params.groupId));
    const [updated] = await db
      .select()
      .from(componentGroups)
      .where(eq(componentGroups.id, req.params.groupId))
      .limit(1);
    res.json({ group: updated });
  },
);

statusPagesRouter.delete('/:id/groups/:groupId', async (req, res) => {
  const statusPageId = req.params.id;
  const groupId = req.params.groupId;
  const now = Date.now();

  sqlite.transaction(() => {
    const childComps = sqlite
      .prepare(
        `SELECT id FROM status_page_components WHERE status_page_id = ? AND group_id = ? ORDER BY sort_order ASC, created_at ASC`,
      )
      .all(statusPageId, groupId) as Array<{ id: string }>;

    if (childComps.length > 0) {
      let nextOrder = getNextTopLevelSortOrder(statusPageId);
      const detachStmt = sqlite.prepare(
        `UPDATE status_page_components SET group_id = NULL, sort_order = ?, updated_at = ? WHERE id = ? AND status_page_id = ?`,
      );
      for (const child of childComps) {
        detachStmt.run(nextOrder++, now, child.id, statusPageId);
      }
    }

    sqlite
      .prepare(`DELETE FROM component_groups WHERE id = ? AND status_page_id = ?`)
      .run(groupId, statusPageId);
  })();

  res.json({ ok: true });
});

// Atomic unified top-level + cross-group reorder
statusPagesRouter.put(
  '/:id/components/reorder',
  validateBody(reorderStatusPageComponentsSchema),
  async (req, res) => {
    const statusPageId = req.params.id;
    const [page] = await db
      .select({ id: statusPages.id })
      .from(statusPages)
      .where(eq(statusPages.id, statusPageId))
      .limit(1);

    if (!page) {
      res.status(404).json({ error: 'Status page not found' });
      return;
    }

    const items = req.body.items as Array<
      | { type: 'group'; id: string; componentIds: string[] }
      | { type: 'component'; id: string }
    >;
    const now = Date.now();

    sqlite.transaction(() => {
      const updateGroupStmt = sqlite.prepare(
        `UPDATE component_groups SET sort_order = ?, updated_at = ? WHERE id = ? AND status_page_id = ?`,
      );
      const updateGroupedCompStmt = sqlite.prepare(
        `UPDATE status_page_components SET group_id = ?, sort_order = ?, updated_at = ? WHERE id = ? AND status_page_id = ?`,
      );
      const updateStandaloneCompStmt = sqlite.prepare(
        `UPDATE status_page_components SET group_id = NULL, sort_order = ?, updated_at = ? WHERE id = ? AND status_page_id = ?`,
      );

      for (let topIndex = 0; topIndex < items.length; topIndex++) {
        const item = items[topIndex];
        if (item.type === 'group') {
          updateGroupStmt.run(topIndex, now, item.id, statusPageId);
          for (let compIndex = 0; compIndex < item.componentIds.length; compIndex++) {
            updateGroupedCompStmt.run(
              item.id,
              compIndex,
              now,
              item.componentIds[compIndex],
              statusPageId,
            );
          }
        } else {
          updateStandaloneCompStmt.run(topIndex, now, item.id, statusPageId);
        }
      }
    })();

    res.json({ ok: true });
  },
);

// Components
statusPagesRouter.post(
  '/:id/components',
  validateBody(createComponentSchema),
  async (req, res) => {
    const now = Date.now();
    const id = generateId('cmp');
    const groupId = req.body.groupId || null;
    const sortOrder =
      typeof req.body.sortOrder === 'number'
        ? req.body.sortOrder
        : groupId
          ? getNextGroupComponentSortOrder(req.params.id, groupId)
          : getNextTopLevelSortOrder(req.params.id);
    await db.insert(statusPageComponents).values({
      id,
      statusPageId: req.params.id,
      groupId,
      monitorId: req.body.monitorId || null,
      name: req.body.name,
      description: req.body.description || null,
      manualStatus: req.body.manualStatus || null,
      sortOrder,
      createdAt: now,
      updatedAt: now,
    });
    const [created] = await db
      .select()
      .from(statusPageComponents)
      .where(eq(statusPageComponents.id, id))
      .limit(1);
    res.status(201).json({ component: created });
  },
);

statusPagesRouter.patch(
  '/:id/components/:componentId',
  validateBody(updateComponentSchema),
  async (req, res) => {
    const [existing] = await db
      .select()
      .from(statusPageComponents)
      .where(eq(statusPageComponents.id, req.params.componentId))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Component not found' });
      return;
    }

    const updateData: Record<string, unknown> = { updatedAt: Date.now() };
    for (const f of [
      'groupId',
      'monitorId',
      'name',
      'description',
      'manualStatus',
      'sortOrder',
    ] as const) {
      if (req.body[f] !== undefined) {
        updateData[f] = req.body[f] === '' ? null : req.body[f];
      }
    }

    // Keep unified/group sort order collision-free when moving between groups via Edit dialog
    if (req.body.groupId !== undefined && req.body.sortOrder === undefined) {
      const nextGroupId = (updateData.groupId as string | null) ?? null;
      if (nextGroupId !== existing.groupId) {
        updateData.sortOrder = nextGroupId
          ? getNextGroupComponentSortOrder(req.params.id, nextGroupId)
          : getNextTopLevelSortOrder(req.params.id);
      }
    }

    await db
      .update(statusPageComponents)
      .set(updateData)
      .where(eq(statusPageComponents.id, req.params.componentId));
    const [updated] = await db
      .select()
      .from(statusPageComponents)
      .where(eq(statusPageComponents.id, req.params.componentId))
      .limit(1);
    res.json({ component: updated });
  },
);

statusPagesRouter.delete('/:id/components/:componentId', async (req, res) => {
  const statusPageId = req.params.id;
  const componentId = req.params.componentId;
  const deleteAutoIncidents = req.query.deleteAutoIncidents === 'true';

  const result = sqlite.transaction(() => {
    const existing = sqlite
      .prepare(
        `SELECT id FROM status_page_components WHERE id = ? AND status_page_id = ? LIMIT 1`,
      )
      .get(componentId, statusPageId) as { id: string } | undefined;

    if (!existing) {
      return { found: false, deletedAutoIncidents: 0 };
    }

    let deletedAutoIncidents = 0;

    if (deleteAutoIncidents) {
      const exclusiveAutoRows = sqlite
        .prepare(
          `SELECT i.id
           FROM incidents i
           INNER JOIN incident_components ic ON ic.incident_id = i.id AND ic.component_id = ?
           WHERE i.status_page_id = ?
             AND i.is_auto = 1
             AND (SELECT COUNT(*) FROM incident_components ic2 WHERE ic2.incident_id = i.id) = 1`,
        )
        .all(componentId, statusPageId) as Array<{ id: string }>;

      if (exclusiveAutoRows.length > 0) {
        const delUpdates = sqlite.prepare(`DELETE FROM incident_updates WHERE incident_id = ?`);
        const delLinks = sqlite.prepare(`DELETE FROM incident_components WHERE incident_id = ?`);
        const delIncident = sqlite.prepare(`DELETE FROM incidents WHERE id = ?`);

        for (const row of exclusiveAutoRows) {
          delUpdates.run(row.id);
          delLinks.run(row.id);
          const info = delIncident.run(row.id);
          deletedAutoIncidents += info.changes;
        }
      }
    }

    sqlite
      .prepare(`DELETE FROM status_page_components WHERE id = ? AND status_page_id = ?`)
      .run(componentId, statusPageId);

    return { found: true, deletedAutoIncidents };
  })();

  if (!result.found) {
    res.status(404).json({ error: 'Component not found' });
    return;
  }

  sseHub.broadcast('incident.updated', {
    statusPageId,
    componentId,
    deletedAutoIncidents: result.deletedAutoIncidents,
  });

  res.json({ ok: true, deletedAutoIncidents: result.deletedAutoIncidents });
});

statusPagesRouter.post(
  '/:id/reorder',
  validateBody(reorderStatusPageItemsSchema),
  async (req, res) => {
    const now = Date.now();
    for (const g of req.body.groups as Array<{ id: string; sortOrder: number }>) {
      await db
        .update(componentGroups)
        .set({ sortOrder: g.sortOrder, updatedAt: now })
        .where(eq(componentGroups.id, g.id));
    }
    for (const c of req.body.components as Array<{
      id: string;
      groupId: string | null;
      sortOrder: number;
    }>) {
      await db
        .update(statusPageComponents)
        .set({ groupId: c.groupId, sortOrder: c.sortOrder, updatedAt: now })
        .where(eq(statusPageComponents.id, c.id));
    }
    res.json({ ok: true });
  },
);
