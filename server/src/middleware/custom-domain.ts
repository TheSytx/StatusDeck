import type { Request, Response, NextFunction } from 'express';
import { LRUCache } from 'lru-cache';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { statusPages } from '../db/schema.js';

interface CachedHostTarget {
  slug: string;
  isPublic: boolean;
}

const domainCache = new LRUCache<string, CachedHostTarget | ''>({
  max: 200,
  ttl: 30_000,
});

export function invalidateCustomDomainCache(): void {
  domainCache.clear();
}

export function extractRequestHost(req: Request): string {
  const forwarded = req.headers['x-forwarded-host'];
  const rawHost =
    (typeof forwarded === 'string' ? forwarded.split(',')[0] : req.headers.host) || '';
  return rawHost.trim().toLowerCase().replace(/:\d+$/, '');
}

export async function resolveHostTarget(host: string): Promise<CachedHostTarget | null> {
  if (!host || host === 'localhost' || host === '127.0.0.1') {
    return null;
  }

  const cached = domainCache.get(host);
  if (cached !== undefined) {
    return cached === '' ? null : cached;
  }

  const [page] = await db
    .select({ slug: statusPages.slug, isPublic: statusPages.isPublic })
    .from(statusPages)
    .where(eq(statusPages.customDomain, host))
    .limit(1);

  if (page) {
    const entry: CachedHostTarget = { slug: page.slug, isPublic: Boolean(page.isPublic) };
    domainCache.set(host, entry);
    return entry;
  }

  domainCache.set(host, '');
  return null;
}

export async function resolveSlugByHost(host: string): Promise<string | null> {
  const target = await resolveHostTarget(host);
  return target?.slug ?? null;
}

export async function customDomainMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const host = extractRequestHost(req);
    const target = await resolveHostTarget(host);
    if (target) {
      req.customDomainSlug = target.slug;
      req.customDomainIsPublic = target.isPublic;
    }
  } catch {
    // non-fatal
  }
  next();
}
