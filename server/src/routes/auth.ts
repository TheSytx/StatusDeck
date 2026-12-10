import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { eq, sql } from 'drizzle-orm';
import {
  changePasswordSchema,
  disable2faSchema,
  login2faSchema,
  loginSchema,
  regenerateRecoverySchema,
  setupSchema,
  verify2faSchema,
} from '@statusdeck/shared';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { settings, users } from '../db/schema.js';
import {
  decryptJson,
  decryptSecret,
  encryptJson,
  encryptSecret,
  generateId,
  generateRecoveryCodes,
  hashRecoveryCode,
  signMfaToken,
  signSessionToken,
  timingSafeStringEqual,
  verifyMfaToken,
} from '../lib/crypto.js';
import { createTotpSetup, verifyTotpCode } from '../lib/totp.js';
import { optionalAuth, requireAuth, SESSION_COOKIE_NAME } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';

export const authRouter = Router();

function setSessionCookie(res: import('express').Response, userId: string, email: string): void {
  const token = signSessionToken({
    userId,
    email,
    exp: Date.now() + config.sessionTtlMs,
  });

  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    maxAge: config.sessionTtlMs,
    path: '/',
  });
}

async function verifyUserMfaCode(
  user: typeof users.$inferSelect,
  rawCode: string,
): Promise<{ valid: boolean; usedRecoveryCode: boolean; remainingHashes?: string[] }> {
  if (!user.totpSecretEncrypted) {
    return { valid: false, usedRecoveryCode: false };
  }

  let secret: string;
  try {
    secret = decryptSecret(user.totpSecretEncrypted);
  } catch {
    return { valid: false, usedRecoveryCode: false };
  }

  if (verifyTotpCode(secret, rawCode)) {
    return { valid: true, usedRecoveryCode: false };
  }

  // Fallback: check one-time recovery codes
  const storedHashes = decryptJson<string[]>(user.totpRecoveryCodesEncrypted, []);
  if (storedHashes.length > 0) {
    const candidateHash = hashRecoveryCode(rawCode);
    const matchIndex = storedHashes.findIndex((h) => timingSafeStringEqual(h, candidateHash));
    if (matchIndex >= 0) {
      const remainingHashes = storedHashes.filter((_, idx) => idx !== matchIndex);
      return { valid: true, usedRecoveryCode: true, remainingHashes };
    }
  }

  return { valid: false, usedRecoveryCode: false };
}

authRouter.get('/setup-status', async (_req, res) => {
  const [row] = await db.select({ count: sql<number>`count(*)` }).from(users);
  res.json({
    setupRequired: (row?.count ?? 0) === 0,
  });
});

authRouter.post('/setup', validateBody(setupSchema), async (req, res) => {
  const [row] = await db.select({ count: sql<number>`count(*)` }).from(users);
  if ((row?.count ?? 0) > 0) {
    res.status(409).json({ error: 'Admin account already exists' });
    return;
  }

  const { name, email, password } = req.body as {
    name: string;
    email: string;
    password: string;
  };

  const now = Date.now();
  const id = generateId('usr');
  const passwordHash = await bcrypt.hash(password, 12);

  await db.insert(users).values({
    id,
    name,
    email: email.toLowerCase(),
    passwordHash,
    totpEnabled: false,
    createdAt: now,
    updatedAt: now,
  });

  setSessionCookie(res, id, email.toLowerCase());
  res.status(201).json({
    user: { id, name, email: email.toLowerCase(), totpEnabled: false },
  });
});

authRouter.post('/login', validateBody(loginSchema), async (req, res) => {
  const { email, password } = req.body as { email: string; password: string };
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, email.toLowerCase()))
    .limit(1);

  if (!user) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  if (user.totpEnabled && user.totpSecretEncrypted) {
    const mfaToken = signMfaToken(user.id);
    res.json({
      requiresTwoFactor: true,
      mfaToken,
    });
    return;
  }

  setSessionCookie(res, user.id, user.email);
  res.json({
    user: { id: user.id, name: user.name, email: user.email, totpEnabled: Boolean(user.totpEnabled) },
  });
});

authRouter.post('/login/2fa', validateBody(login2faSchema), async (req, res) => {
  const { mfaToken, code } = req.body as { mfaToken: string; code: string };
  const verifiedToken = verifyMfaToken(mfaToken);
  if (!verifiedToken) {
    res.status(401).json({ error: 'Verification session expired. Please sign in again.' });
    return;
  }

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, verifiedToken.userId))
    .limit(1);

  if (!user || !user.totpEnabled) {
    res.status(401).json({ error: 'Two-factor authentication is not active for this account' });
    return;
  }

  const check = await verifyUserMfaCode(user, code);
  if (!check.valid) {
    res.status(401).json({ error: 'Invalid authentication or recovery code' });
    return;
  }

  if (check.usedRecoveryCode && check.remainingHashes) {
    await db
      .update(users)
      .set({
        totpRecoveryCodesEncrypted: encryptJson(check.remainingHashes),
        updatedAt: Date.now(),
      })
      .where(eq(users.id, user.id));
  }

  setSessionCookie(res, user.id, user.email);
  res.json({
    user: { id: user.id, name: user.name, email: user.email, totpEnabled: true },
    usedRecoveryCode: check.usedRecoveryCode,
  });
});

authRouter.post('/logout', (_req, res) => {
  res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
  res.json({ ok: true });
});

authRouter.get('/me', optionalAuth, async (req, res) => {
  const [row] = await db.select({ count: sql<number>`count(*)` }).from(users);
  res.json({
    setupRequired: (row?.count ?? 0) === 0,
    user: req.user ?? null,
  });
});

authRouter.post(
  '/change-password',
  requireAuth,
  validateBody(changePasswordSchema),
  async (req, res) => {
    const { currentPassword, newPassword } = req.body as {
      currentPassword: string;
      newPassword: string;
    };
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, req.user!.id))
      .limit(1);

    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) {
      res.status(400).json({ error: 'Current password is incorrect' });
      return;
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    await db
      .update(users)
      .set({ passwordHash, updatedAt: Date.now() })
      .where(eq(users.id, user.id));

    res.json({ ok: true });
  },
);

// ─── Two-Factor Authentication (TOTP) Management ─────────────────────────────

authRouter.get('/2fa/status', requireAuth, async (req, res) => {
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, req.user!.id))
    .limit(1);

  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  const hashes = decryptJson<string[]>(user.totpRecoveryCodesEncrypted, []);
  res.json({
    enabled: Boolean(user.totpEnabled),
    recoveryCodesRemaining: user.totpEnabled ? hashes.length : 0,
  });
});

authRouter.post('/2fa/setup', requireAuth, async (req, res) => {
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, req.user!.id))
    .limit(1);

  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  if (user.totpEnabled) {
    res.status(409).json({ error: 'Two-factor authentication is already enabled' });
    return;
  }

  const [instanceSetting] = await db
    .select()
    .from(settings)
    .where(eq(settings.key, 'instanceName'))
    .limit(1);
  const issuer = instanceSetting?.value?.trim() || 'StatusDeck';

  const setup = await createTotpSetup(user.email, issuer);

  // Store pending secret encrypted while totpEnabled remains false
  await db
    .update(users)
    .set({
      totpSecretEncrypted: encryptSecret(setup.secret),
      totpEnabled: false,
      updatedAt: Date.now(),
    })
    .where(eq(users.id, user.id));

  res.json({
    secret: setup.secret,
    otpauthUri: setup.otpauthUri,
    qrCodeDataUrl: setup.qrCodeDataUrl,
  });
});

authRouter.post('/2fa/verify', requireAuth, validateBody(verify2faSchema), async (req, res) => {
  const { code } = req.body as { code: string };
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, req.user!.id))
    .limit(1);

  if (!user || !user.totpSecretEncrypted) {
    res.status(400).json({ error: 'Start 2FA setup first before verifying' });
    return;
  }

  if (user.totpEnabled) {
    res.status(409).json({ error: 'Two-factor authentication is already enabled' });
    return;
  }

  let secret: string;
  try {
    secret = decryptSecret(user.totpSecretEncrypted);
  } catch {
    res.status(400).json({ error: 'Pending 2FA setup is invalid. Please restart setup.' });
    return;
  }

  if (!verifyTotpCode(secret, code)) {
    res.status(400).json({ error: 'Invalid 6-digit verification code' });
    return;
  }

  const recoveryCodes = generateRecoveryCodes(8);
  const recoveryHashes = recoveryCodes.map((c) => hashRecoveryCode(c));

  await db
    .update(users)
    .set({
      totpEnabled: true,
      totpRecoveryCodesEncrypted: encryptJson(recoveryHashes),
      updatedAt: Date.now(),
    })
    .where(eq(users.id, user.id));

  res.json({
    enabled: true,
    recoveryCodes,
  });
});

authRouter.post('/2fa/disable', requireAuth, validateBody(disable2faSchema), async (req, res) => {
  const { password, code } = req.body as { password: string; code: string };
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, req.user!.id))
    .limit(1);

  if (!user || !user.totpEnabled) {
    res.status(400).json({ error: 'Two-factor authentication is not enabled' });
    return;
  }

  const passwordValid = await bcrypt.compare(password, user.passwordHash);
  if (!passwordValid) {
    res.status(400).json({ error: 'Current password is incorrect' });
    return;
  }

  const check = await verifyUserMfaCode(user, code);
  if (!check.valid) {
    res.status(400).json({ error: 'Invalid 2FA or recovery code' });
    return;
  }

  await db
    .update(users)
    .set({
      totpEnabled: false,
      totpSecretEncrypted: null,
      totpRecoveryCodesEncrypted: null,
      updatedAt: Date.now(),
    })
    .where(eq(users.id, user.id));

  res.json({ enabled: false });
});

authRouter.post(
  '/2fa/regenerate-recovery',
  requireAuth,
  validateBody(regenerateRecoverySchema),
  async (req, res) => {
    const { password } = req.body as { password: string };
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, req.user!.id))
      .limit(1);

    if (!user || !user.totpEnabled) {
      res.status(400).json({ error: 'Two-factor authentication is not enabled' });
      return;
    }

    const passwordValid = await bcrypt.compare(password, user.passwordHash);
    if (!passwordValid) {
      res.status(400).json({ error: 'Current password is incorrect' });
      return;
    }

    const recoveryCodes = generateRecoveryCodes(8);
    const recoveryHashes = recoveryCodes.map((c) => hashRecoveryCode(c));

    await db
      .update(users)
      .set({
        totpRecoveryCodesEncrypted: encryptJson(recoveryHashes),
        updatedAt: Date.now(),
      })
      .where(eq(users.id, user.id));

    res.json({ recoveryCodes });
  },
);
