import { Router } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { createSubscriberSchema } from '@statusdeck/shared';
import { db } from '../db/index.js';
import {
  componentGroups,
  incidentComponents,
  incidents,
  incidentUpdates,
  statusPageComponents,
  statusPages,
  subscribers,
} from '../db/schema.js';
import { generateId, generateToken } from '../lib/crypto.js';
import { optionalAuth } from '../middleware/auth.js';
import { extractRequestHost } from '../middleware/custom-domain.js';
import { validateBody } from '../middleware/validate.js';
import {
  buildPublicIncidentHistory,
  buildPublicStatusPagePayload,
  parseUpdateChannels,
} from '../services/status-calculator.js';

export const publicApiRouter = Router();

// Resolve custom domain for current request host (supports both public & admin-only private pages)
publicApiRouter.get('/resolve-host', optionalAuth, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    customDomainSlug: req.customDomainSlug ?? null,
    isPrivate: req.customDomainSlug ? req.customDomainIsPublic === false : false,
    authenticated: Boolean(req.user),
  });
});

async function checkPageVisibilityAccess(
  slug: string,
  isAuthenticated: boolean,
): Promise<{ status: 'ok'; isPublic: boolean } | { status: 'not_found' } | { status: 'auth_required' }> {
  const [page] = await db
    .select({ id: statusPages.id, isPublic: statusPages.isPublic })
    .from(statusPages)
    .where(eq(statusPages.slug, slug))
    .limit(1);

  if (!page) return { status: 'not_found' };
  if (!page.isPublic && !isAuthenticated) return { status: 'auth_required' };
  return { status: 'ok', isPublic: Boolean(page.isPublic) };
}

// Public JSON summary API (always enabled for React Public Status Page; admin-only when page is Private)
publicApiRouter.get('/:slug/summary', optionalAuth, async (req, res) => {
  const access = await checkPageVisibilityAccess(req.params.slug, Boolean(req.user));
  if (access.status === 'not_found') {
    res.status(404).json({ error: 'Status page not found' });
    return;
  }
  if (access.status === 'auth_required') {
    res.setHeader('Cache-Control', 'no-store');
    res.status(401).json({ error: 'Authentication required', private: true });
    return;
  }

  const payload = await buildPublicStatusPagePayload(req.params.slug, {
    allowPrivate: Boolean(req.user),
  });
  if (!payload) {
    res.status(404).json({ error: 'Status page not found' });
    return;
  }
  res.setHeader(
    'Cache-Control',
    access.isPublic ? 'public, max-age=10' : 'private, no-store',
  );
  res.json(payload);
});

// Public Incident + Maintenance + Range Uptime History API
publicApiRouter.get('/:slug/history', optionalAuth, async (req, res) => {
  const access = await checkPageVisibilityAccess(req.params.slug, Boolean(req.user));
  if (access.status === 'not_found') {
    res.status(404).json({ error: 'Status page not found' });
    return;
  }
  if (access.status === 'auth_required') {
    res.setHeader('Cache-Control', 'no-store');
    res.status(401).json({ error: 'Authentication required', private: true });
    return;
  }

  const start = typeof req.query.start === 'string' ? req.query.start.trim() : undefined;
  const end = typeof req.query.end === 'string' ? req.query.end.trim() : undefined;
  const result = await buildPublicIncidentHistory(
    req.params.slug,
    start && end ? { start, end } : undefined,
    { allowPrivate: Boolean(req.user) },
  );
  if (!result) {
    res.status(404).json({ error: 'Status page not found' });
    return;
  }
  res.setHeader(
    'Cache-Control',
    access.isPublic ? 'public, max-age=15' : 'private, no-store',
  );
  res.json(result);
});

// Public Incident Detail endpoint
publicApiRouter.get('/:slug/incidents/:incidentId', optionalAuth, async (req, res) => {
  const [page] = await db
    .select()
    .from(statusPages)
    .where(eq(statusPages.slug, req.params.slug))
    .limit(1);

  if (!page) {
    res.status(404).json({ error: 'Status page not found' });
    return;
  }
  if (!page.isPublic && !req.user) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(401).json({ error: 'Authentication required', private: true });
    return;
  }
  if (!page.isPublic) {
    res.setHeader('Cache-Control', 'private, no-store');
  }

  const [incident] = await db
    .select()
    .from(incidents)
    .where(and(eq(incidents.id, req.params.incidentId), eq(incidents.statusPageId, page.id)))
    .limit(1);

  if (!incident) {
    res.status(404).json({ error: 'Incident not found' });
    return;
  }

  const [updates, links, allComponents, allGroups] = await Promise.all([
    db
      .select()
      .from(incidentUpdates)
      .where(eq(incidentUpdates.incidentId, incident.id))
      .orderBy(desc(incidentUpdates.createdAt), sql`rowid DESC`),
    db
      .select()
      .from(incidentComponents)
      .where(eq(incidentComponents.incidentId, incident.id)),
    db
      .select()
      .from(statusPageComponents)
      .where(eq(statusPageComponents.statusPageId, page.id)),
    db.select().from(componentGroups).where(eq(componentGroups.statusPageId, page.id)),
  ]);

  const compMap = new Map(allComponents.map((c) => [c.id, c]));
  const groupMap = new Map(allGroups.map((g) => [g.id, g.name]));

  const affectedComponents = links
    .map((l) => {
      const comp = compMap.get(l.componentId);
      if (!comp) return null;
      return {
        id: comp.id,
        name: comp.name,
        groupName: comp.groupId ? (groupMap.get(comp.groupId) ?? null) : null,
      };
    })
    .filter((x): x is { id: string; name: string; groupName: string | null } => x !== null);

  res.json({
    page: {
      id: page.id,
      name: page.name,
      slug: page.slug,
      logoUrl: page.logoUrl,
      logoLinkUrl: page.logoLinkUrl ?? null,
      faviconUrl: page.faviconUrl,
      brandColor: page.brandColor,
      theme: page.theme,
      layoutStyle: page.layoutStyle === 'boxed' ? 'boxed' : 'free',
      allowThemeToggle: page.allowThemeToggle,
      dateFormat: page.dateFormat || 'MMMM DD, YYYY',
      shortDateFormat: page.shortDateFormat || 'MMM DD, YYYY',
      timeFormat: page.timeFormat === '24h' ? '24h' : '12h',
      language: page.language,
      footerText: page.footerText,
    },
    incident: {
      id: incident.id,
      title: incident.title,
      status: incident.status,
      impact: incident.impact,
      isAuto: incident.isAuto,
      startedAt: incident.startedAt,
      resolvedAt: incident.resolvedAt,
      downtimeSeconds: incident.downtimeSeconds,
      affectedComponents,
      updates,
    },
  });
});

// Public Subscribe
publicApiRouter.post(
  '/:slug/subscribe',
  validateBody(createSubscriberSchema),
  async (req, res) => {
    const [page] = await db
      .select()
      .from(statusPages)
      .where(eq(statusPages.slug, req.params.slug))
      .limit(1);

    if (!page || !page.isPublic) {
      res.status(404).json({ error: 'Status page not found' });
      return;
    }

    const { type, endpoint } = req.body as { type: 'email' | 'webhook'; endpoint: string };
    const allowedChannels = parseUpdateChannels(page.enabledUpdateChannels);
    if (!page.enableUpdates || !allowedChannels.includes(type)) {
      res.status(403).json({ error: 'Subscriptions are disabled for this channel on this status page' });
      return;
    }
    if (type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(endpoint)) {
      res.status(400).json({ error: 'Please provide a valid email address' });
      return;
    }
    if (type === 'webhook') {
      try {
        const parsed = new URL(endpoint);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new Error('Invalid protocol');
        }
      } catch {
        res.status(400).json({ error: 'Please provide a valid http(s) webhook URL' });
        return;
      }
    }

    try {
      await db.insert(subscribers).values({
        id: generateId('sub'),
        statusPageId: page.id,
        type,
        endpoint: endpoint.toLowerCase(),
        unsubscribeToken: generateToken(24),
        verified: true,
        createdAt: Date.now(),
      });
      res.status(201).json({ ok: true });
    } catch {
      res.status(200).json({ ok: true, alreadySubscribed: true });
    }
  },
);

// One-click unsubscribe
publicApiRouter.get('/unsubscribe/:token', async (req, res) => {
  const token = req.params.token;
  const [sub] = await db
    .select()
    .from(subscribers)
    .where(eq(subscribers.unsubscribeToken, token))
    .limit(1);

  if (sub) {
    await db.delete(subscribers).where(eq(subscribers.id, sub.id));
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Unsubscribed — StatusDeck</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #09090b; color: #f4f4f5; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
      .card { background: #111113; border: 1px solid #222226; border-radius: 10px; padding: 32px; max-width: 420px; text-align: center; }
      h1 { margin: 0 0 8px 0; font-size: 20px; }
      p { margin: 0; color: #a1a1aa; font-size: 14px; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>You have been unsubscribed</h1>
      <p>You will no longer receive status updates at this address.</p>
    </div>
  </body>
</html>`);
});

// RSS / Atom feed route
export const publicFeedRouter = Router();

function escapeXml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

publicFeedRouter.get('/s/:slug/rss.xml', async (req, res) => {
  const payload = await buildPublicStatusPagePayload(req.params.slug);
  if (!payload) {
    res.status(404).send('Status page not found');
    return;
  }
  if (!payload.page.enableUpdates || !payload.page.enabledUpdateChannels.includes('rss')) {
    res.status(404).send('RSS feed is disabled for this status page');
    return;
  }

  const forwardedHost = extractRequestHost(req);
  const host = forwardedHost || req.headers.host || 'localhost:3000';
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto =
    (typeof protoHeader === 'string' ? protoHeader.split(',')[0].trim() : null) ||
    req.protocol ||
    'http';
  const baseUrl = `${proto}://${host}`;
  const isCustomHost = req.customDomainSlug === payload.page.slug;
  const pageUrl = isCustomHost ? baseUrl : `${baseUrl}/s/${payload.page.slug}`;
  const selfFeedUrl = `${baseUrl}/s/${payload.page.slug}/rss.xml`;

  const itemsXml = payload.recentIncidents
    .slice(0, 30)
    .map((inc) => {
      const latestMsg = inc.updates[0]?.message || inc.title;
      return `    <item>
      <title>${escapeXml(`[${inc.status.toUpperCase()}] ${inc.title}`)}</title>
      <link>${escapeXml(`${pageUrl}/incidents/${inc.id}`)}</link>
      <guid isPermaLink="false">${escapeXml(inc.id)}</guid>
      <pubDate>${new Date(inc.startedAt).toUTCString()}</pubDate>
      <description>${escapeXml(latestMsg)}</description>
    </item>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(`${payload.page.name} Status`)}</title>
    <link>${escapeXml(pageUrl)}</link>
    <atom:link href="${escapeXml(selfFeedUrl)}" rel="self" type="application/rss+xml" />
    <description>${escapeXml(payload.page.description || `Live status updates for ${payload.page.name}`)}</description>
    <lastBuildDate>${new Date(payload.generatedAt).toUTCString()}</lastBuildDate>
${itemsXml}
  </channel>
</rss>`;

  res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.send(xml);
});

// External JSON status feed (governed by enableUpdates + 'json' channel)
publicFeedRouter.get('/s/:slug/status.json', async (req, res) => {
  const payload = await buildPublicStatusPagePayload(req.params.slug);
  if (!payload) {
    res.status(404).json({ error: 'Status page not found' });
    return;
  }
  if (!payload.page.enableUpdates || !payload.page.enabledUpdateChannels.includes('json')) {
    res.status(404).json({ error: 'JSON status feed is disabled for this status page' });
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=15');
  res.json(payload);
});
