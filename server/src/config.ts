import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { APP_VERSION } from '@statusdeck/shared';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');

function loadLocalEnvFile(): void {
  const candidates = [
    path.join(PROJECT_ROOT, '.env'),
    path.resolve(process.cwd(), '.env'),
  ];
  for (const envPath of candidates) {
    if (!fs.existsSync(envPath)) continue;
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
    break;
  }
}

loadLocalEnvFile();

function resolveDataDir(): string {
  const configured = process.env.DATA_DIR?.trim();
  if (configured && configured.length > 0) {
    return path.isAbsolute(configured)
      ? configured
      : path.resolve(PROJECT_ROOT, configured);
  }
  if (process.env.NODE_ENV === 'production') {
    return '/app/data';
  }
  return path.join(PROJECT_ROOT, 'data');
}

function resolveAppSecret(dataDir: string): string {
  const envSecret = process.env.APP_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }

  fs.mkdirSync(dataDir, { recursive: true });
  const secretPath = path.join(dataDir, '.secret');

  if (fs.existsSync(secretPath)) {
    const existing = fs.readFileSync(secretPath, 'utf8').trim();
    if (existing.length >= 32) {
      return existing;
    }
  }

  const generated = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(secretPath, generated, { mode: 0o600 });
  return generated;
}

const dataDir = resolveDataDir();
fs.mkdirSync(dataDir, { recursive: true });

export const config = {
  host: process.env.HOST?.trim() || '0.0.0.0',
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  dataDir,
  dbPath: path.join(dataDir, 'statusdeck.db'),
  appSecret: resolveAppSecret(dataDir),
  blockPrivateTargets: process.env.BLOCK_PRIVATE_TARGETS === 'true',
  maxConcurrentChecks: Math.max(1, Math.min(100, Number(process.env.MAX_CONCURRENT_CHECKS || 10))),
  disableUpdateCheck: process.env.DISABLE_UPDATE_CHECK === 'true',
  updateCheckRepo: process.env.UPDATE_CHECK_REPO?.trim() || 'TheSytx/StatusDeck',
  trustProxy: process.env.TRUST_PROXY === 'true' || process.env.NODE_ENV === 'production',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  publicCnameTarget: process.env.PUBLIC_CNAME_TARGET?.trim().toLowerCase() || '',
  tlsCheckSecret: process.env.TLS_CHECK_SECRET?.trim() || '',
  sessionTtlMs: 7 * 24 * 60 * 60 * 1000,
  appVersion: APP_VERSION,
} as const;
