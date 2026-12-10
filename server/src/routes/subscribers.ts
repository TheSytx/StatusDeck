import { Router } from 'express';
import { desc, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { statusPages, subscribers } from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';

export const subscribersRouter = Router();
subscribersRouter.use(requireAuth);

subscribersRouter.get('/', async (_req, res) => {
  const [rows, pages] = await Promise.all([
    db.select().from(subscribers).orderBy(desc(subscribers.createdAt)),
    db.select({ id: statusPages.id, name: statusPages.name, slug: statusPages.slug }).from(statusPages),
  ]);

  const pageMap = new Map(pages.map((p) => [p.id, p]));
  res.json({
    subscribers: rows.map((s) => ({
      ...s,
      statusPageName: pageMap.get(s.statusPageId)?.name ?? 'Unknown Page',
      statusPageSlug: pageMap.get(s.statusPageId)?.slug ?? '',
    })),
  });
});

subscribersRouter.delete('/:id', async (req, res) => {
  await db.delete(subscribers).where(eq(subscribers.id, req.params.id));
  res.json({ ok: true });
});
