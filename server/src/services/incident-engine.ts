import { and, eq, ne } from 'drizzle-orm';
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
import { notifyPageSubscribers, sendGlobalAlert } from './notification-service.js';

function formatDurationHuman(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours === 0) return `${mins}m`;
  if (remMins === 0) return `${hours}h`;
  return `${hours}h ${remMins}m`;
}

export async function handleAutoIncidentOpen(
  monitorId: string,
  monitorName: string,
  errorReason: string | null,
): Promise<void> {
  const linkedComponents = await db
    .select({
      componentId: statusPageComponents.id,
      statusPageId: statusPageComponents.statusPageId,
    })
    .from(statusPageComponents)
    .where(eq(statusPageComponents.monitorId, monitorId));

  if (linkedComponents.length === 0) {
    return;
  }

  const byPage = new Map<string, string[]>();
  for (const row of linkedComponents) {
    const arr = byPage.get(row.statusPageId) || [];
    arr.push(row.componentId);
    byPage.set(row.statusPageId, arr);
  }

  const now = Date.now();

  for (const [pageId, componentIds] of byPage.entries()) {
    const [page] = await db
      .select()
      .from(statusPages)
      .where(eq(statusPages.id, pageId))
      .limit(1);

    if (!page || !page.autoCreateIncidents) {
      continue;
    }

    const [existing] = await db
      .select()
      .from(incidents)
      .where(
        and(
          eq(incidents.statusPageId, pageId),
          eq(incidents.monitorId, monitorId),
          eq(incidents.isAuto, true),
          ne(incidents.status, 'resolved'),
        ),
      )
      .limit(1);

    if (existing) {
      continue;
    }

    const incidentId = generateId('inc');
    const title = `${monitorName} outage`;
    const initialMessage = errorReason
      ? `${monitorName} is down at the moment. (${errorReason})`
      : `${monitorName} is down at the moment.`;

    await db.insert(incidents).values({
      id: incidentId,
      statusPageId: pageId,
      monitorId,
      title,
      status: 'investigating',
      impact: 'major',
      isAuto: true,
      startedAt: now,
      resolvedAt: null,
      downtimeSeconds: null,
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(incidentUpdates).values({
      id: generateId('upd'),
      incidentId,
      status: 'investigating',
      message: initialMessage,
      createdAt: now,
    });

    for (const componentId of componentIds) {
      await db
        .insert(incidentComponents)
        .values({ incidentId, componentId })
        .onConflictDoNothing();
    }

    sseHub.broadcast('incident.created', {
      incidentId,
      statusPageId: pageId,
      title,
      status: 'investigating',
      isAuto: true,
    });

    void sendGlobalAlert({
      event: 'incident.created',
      title: `Incident opened: ${title}`,
      message: initialMessage,
      severity: 'critical',
      monitorName,
      statusPageName: page.name,
      timestamp: now,
    });

    void notifyPageSubscribers(page.id, page.name, page.slug, title, initialMessage);
  }
}

export async function handleAutoIncidentResolve(
  monitorId: string,
  monitorName: string,
): Promise<void> {
  const openIncidents = await db
    .select()
    .from(incidents)
    .where(
      and(
        eq(incidents.monitorId, monitorId),
        eq(incidents.isAuto, true),
        ne(incidents.status, 'resolved'),
      ),
    );

  if (openIncidents.length === 0) {
    return;
  }

  const now = Date.now();

  for (const incident of openIncidents) {
    const downtimeSeconds = Math.max(1, Math.round((now - incident.startedAt) / 1000));
    const message = `${monitorName} is back online. Total downtime: ${formatDurationHuman(downtimeSeconds)}.`;

    await db
      .update(incidents)
      .set({
        status: 'resolved',
        resolvedAt: now,
        downtimeSeconds,
        updatedAt: now,
      })
      .where(eq(incidents.id, incident.id));

    await db.insert(incidentUpdates).values({
      id: generateId('upd'),
      incidentId: incident.id,
      status: 'resolved',
      message,
      createdAt: now,
    });

    sseHub.broadcast('incident.updated', {
      incidentId: incident.id,
      statusPageId: incident.statusPageId,
      status: 'resolved',
      downtimeSeconds,
    });

    const [page] = await db
      .select()
      .from(statusPages)
      .where(eq(statusPages.id, incident.statusPageId))
      .limit(1);

    void sendGlobalAlert({
      event: 'incident.resolved',
      title: `Incident resolved: ${incident.title}`,
      message,
      severity: 'ok',
      monitorName,
      statusPageName: page?.name,
      timestamp: now,
    });

    if (page) {
      void notifyPageSubscribers(
        page.id,
        page.name,
        page.slug,
        `Resolved: ${incident.title}`,
        message,
      );
    }
  }
}
