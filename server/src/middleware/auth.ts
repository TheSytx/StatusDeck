import type { Request, Response, NextFunction } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { users } from '../db/schema.js';
import { verifySessionToken } from '../lib/crypto.js';

export const SESSION_COOKIE_NAME = 'statusdeck_session';

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  totpEnabled: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      customDomainSlug?: string;
      customDomainIsPublic?: boolean;
    }
  }
}

export async function optionalAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const token = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const payload = verifySessionToken(token);
    if (!payload) {
      next();
      return;
    }
    const [user] = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        totpEnabled: users.totpEnabled,
      })
      .from(users)
      .where(eq(users.id, payload.userId))
      .limit(1);

    if (user) {
      req.user = user;
    }
  } catch {
    // ignore auth parse errors
  }
  next();
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  await optionalAuth(req, res, () => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    next();
  });
}
