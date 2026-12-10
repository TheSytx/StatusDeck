import dns from 'node:dns/promises';
import net from 'node:net';
import { config } from '../config.js';

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
  if (normalized.startsWith('fe8') || normalized.startsWith('fe9')) return true;
  if (normalized.startsWith('fea') || normalized.startsWith('feb')) return true;
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice(7);
    if (net.isIPv4(mapped)) {
      return isPrivateIpv4(mapped);
    }
  }
  return false;
}

export function isPrivateIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isPrivateIpv4(ip);
  if (version === 6) return isPrivateIpv6(ip);
  return true;
}

export async function assertTargetAllowed(hostname: string): Promise<void> {
  if (!config.blockPrivateTargets) {
    return;
  }

  const trimmed = hostname.replace(/^\[|\]$/g, '').trim().toLowerCase();
  if (trimmed === 'localhost' || trimmed.endsWith('.local') || trimmed.endsWith('.internal')) {
    throw new Error(`Target host "${hostname}" is blocked by BLOCK_PRIVATE_TARGETS`);
  }

  if (net.isIP(trimmed)) {
    if (isPrivateIp(trimmed)) {
      throw new Error(`Target IP "${trimmed}" is blocked by BLOCK_PRIVATE_TARGETS`);
    }
    return;
  }

  const records = await dns.lookup(trimmed, { all: true, verbatim: false });
  if (records.length === 0) {
    throw new Error(`Unable to resolve target host "${hostname}"`);
  }

  for (const record of records) {
    if (isPrivateIp(record.address)) {
      throw new Error(
        `Target host "${hostname}" resolves to blocked private IP "${record.address}"`,
      );
    }
  }
}

export async function assertUrlAllowed(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol "${parsed.protocol}"`);
  }
  await assertTargetAllowed(parsed.hostname);
  return parsed;
}
