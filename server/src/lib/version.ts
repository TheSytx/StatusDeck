import { LRUCache } from 'lru-cache';
import type { VersionCheckResponse } from '@statusdeck/shared';
import { config } from '../config.js';

const versionCache = new LRUCache<string, VersionCheckResponse>({
  max: 4,
  ttl: 6 * 60 * 60 * 1000, // 6 hours
});

function compareSemver(a: string, b: string): number {
  const cleanA = a.replace(/^v/i, '').split('-')[0].split('.').map(Number);
  const cleanB = b.replace(/^v/i, '').split('-')[0].split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const numA = cleanA[i] || 0;
    const numB = cleanB[i] || 0;
    if (numA > numB) return 1;
    if (numA < numB) return -1;
  }
  return 0;
}

export async function getSystemVersionInfo(forceRefresh = false): Promise<VersionCheckResponse> {
  if (config.disableUpdateCheck) {
    return {
      currentVersion: config.appVersion,
      latestVersion: null,
      updateAvailable: false,
      releaseUrl: null,
      checkedAt: null,
      disabled: true,
    };
  }

  if (!forceRefresh) {
    const cached = versionCache.get('latest');
    if (cached) {
      return cached;
    }
  }

  const now = Date.now();
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(
      `https://api.github.com/repos/${config.updateCheckRepo}/releases/latest`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `StatusDeck/${config.appVersion}`,
        },
        signal: controller.signal,
      },
    );
    clearTimeout(timeout);

    if (!response.ok) {
      const fallback: VersionCheckResponse = {
        currentVersion: config.appVersion,
        latestVersion: null,
        updateAvailable: false,
        releaseUrl: `https://github.com/${config.updateCheckRepo}/releases`,
        checkedAt: now,
        disabled: false,
      };
      versionCache.set('latest', fallback);
      return fallback;
    }

    const data = (await response.json()) as { tag_name?: string; html_url?: string };
    const latestVersion = (data.tag_name || config.appVersion).replace(/^v/i, '');
    const result: VersionCheckResponse = {
      currentVersion: config.appVersion,
      latestVersion,
      updateAvailable: compareSemver(latestVersion, config.appVersion) > 0,
      releaseUrl: data.html_url || `https://github.com/${config.updateCheckRepo}/releases`,
      checkedAt: now,
      disabled: false,
    };
    versionCache.set('latest', result);
    return result;
  } catch {
    const fallback: VersionCheckResponse = {
      currentVersion: config.appVersion,
      latestVersion: null,
      updateAvailable: false,
      releaseUrl: `https://github.com/${config.updateCheckRepo}/releases`,
      checkedAt: now,
      disabled: false,
    };
    versionCache.set('latest', fallback);
    return fallback;
  }
}
