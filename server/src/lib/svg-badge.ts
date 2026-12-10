export type PillBadgeTheme = 'light' | 'dark';
export type PillBadgeSize = 'sm' | 'md' | 'lg';

export interface PillSvgBadgeOptions {
  text: string;
  dotColor: string;
  theme?: PillBadgeTheme;
  size?: PillBadgeSize;
}

const SIZE_SPECS: Record<
  PillBadgeSize,
  { height: number; fontSize: number; dotRadius: number; padX: number; gap: number; radius: number }
> = {
  sm: { height: 34, fontSize: 12, dotRadius: 4, padX: 12, gap: 8, radius: 8 },
  md: { height: 40, fontSize: 13, dotRadius: 4.5, padX: 14, gap: 9, radius: 8 },
  lg: { height: 46, fontSize: 14, dotRadius: 5, padX: 16, gap: 10, radius: 8 },
};

const THEME_SPECS: Record<
  PillBadgeTheme,
  { bg: string; hoverBg: string; border: string; text: string }
> = {
  light: {
    bg: '#f4f4f5',
    hoverBg: '#e4e4e7',
    border: '#e4e4e7',
    text: '#18181b',
  },
  dark: {
    bg: '#141417',
    hoverBg: '#1c1c21',
    border: '#27272a',
    text: '#f4f4f5',
  },
};

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function estimateSansWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) {
    if ('ilI1|.,:;! '.includes(ch)) {
      width += fontSize * 0.34;
    } else if ('mwMW@%'.includes(ch)) {
      width += fontSize * 0.84;
    } else if (ch >= 'A' && ch <= 'Z') {
      width += fontSize * 0.68;
    } else {
      width += fontSize * 0.56;
    }
  }
  return Math.ceil(width);
}

export function parseBadgeTheme(raw: unknown): PillBadgeTheme {
  return raw === 'dark' ? 'dark' : 'light';
}

export function parseBadgeSize(raw: unknown): PillBadgeSize {
  if (raw === 'md' || raw === 'lg') return raw;
  return 'sm';
}

export function renderPillSvgBadge(options: PillSvgBadgeOptions): string {
  const theme = THEME_SPECS[options.theme === 'dark' ? 'dark' : 'light'];
  const spec = SIZE_SPECS[options.size === 'md' || options.size === 'lg' ? options.size : 'sm'];

  const safeText = escapeXml(options.text);
  const safeDot = escapeXml(options.dotColor || '#10b981');
  const dotDiameter = spec.dotRadius * 2;
  const textWidth = estimateSansWidth(options.text, spec.fontSize);
  const totalWidth = Math.ceil(spec.padX * 2 + dotDiameter + spec.gap + textWidth + 2);
  const cy = spec.height / 2;
  const dotCx = spec.padX + spec.dotRadius;
  const textX = spec.padX + dotDiameter + spec.gap;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${spec.height}" viewBox="0 0 ${totalWidth} ${spec.height}" role="img" aria-label="${safeText}">
  <title>${safeText}</title>
  <rect x="0.5" y="0.5" width="${totalWidth - 1}" height="${spec.height - 1}" rx="${spec.radius}" fill="${theme.bg}" stroke="${theme.border}" stroke-width="1"/>
  <circle cx="${dotCx}" cy="${cy}" r="${spec.dotRadius}" fill="${safeDot}"/>
  <text x="${textX}" y="${cy}" fill="${theme.text}" font-family="Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif" font-size="${spec.fontSize}" font-weight="500" dominant-baseline="central" text-rendering="geometricPrecision">${safeText}</text>
</svg>`;
}

export function renderEmbedFooterBadgeHtml(options: {
  text: string;
  dotColor: string;
  href: string;
  theme: PillBadgeTheme;
  size: PillBadgeSize;
  target: 'blank' | 'self';
  title: string;
}): string {
  const theme = THEME_SPECS[options.theme];
  const spec = SIZE_SPECS[options.size];
  const dotPx = spec.dotRadius * 2;
  const targetAttr = options.target === 'self' ? '_top' : '_blank';
  const relAttr = options.target === 'self' ? '' : ' rel="noopener noreferrer"';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeXml(options.title)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%;
      height: 100%;
      background: transparent;
      overflow: hidden;
      font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    body {
      display: flex;
      align-items: center;
      justify-content: center;
    }
    a.sd-pill {
      display: inline-flex;
      align-items: center;
      gap: ${spec.gap}px;
      height: ${spec.height}px;
      padding: 0 ${spec.padX}px;
      border-radius: ${spec.radius}px;
      background: ${theme.bg};
      border: 1px solid ${theme.border};
      color: ${theme.text};
      text-decoration: none;
      font-size: ${spec.fontSize}px;
      font-weight: 500;
      line-height: 1;
      white-space: nowrap;
      transition: background-color 140ms ease, border-color 140ms ease;
    }
    a.sd-pill:hover {
      background: ${theme.hoverBg};
    }
    span.sd-dot {
      width: ${dotPx}px;
      height: ${dotPx}px;
      border-radius: 9999px;
      background: ${escapeXml(options.dotColor)};
      flex-shrink: 0;
    }
  </style>
</head>
<body>
  <a class="sd-pill" href="${escapeXml(options.href)}" target="${targetAttr}"${relAttr}>
    <span class="sd-dot" aria-hidden="true"></span>
    <span>${escapeXml(options.text)}</span>
  </a>
</body>
</html>`;
}

export function statusColor(status: string): string {
  switch (status) {
    case 'up':
    case 'operational':
      return '#10b981';
    case 'degraded':
      return '#f59e0b';
    case 'down':
    case 'major_outage':
      return '#ef4444';
    case 'maintenance':
      return '#38bdf8';
    default:
      return '#71717a';
  }
}

export function statusPageStatusLabel(status: string): string {
  switch (status) {
    case 'operational':
      return 'All systems operational';
    case 'degraded':
      return 'Experiencing issues';
    case 'major_outage':
      return 'Major outage';
    case 'maintenance':
      return 'Under maintenance';
    default:
      return 'Pending';
  }
}

export function monitorStatusLabel(status: string): string {
  switch (status) {
    case 'up':
      return 'Operational';
    case 'degraded':
      return 'Partial degradation';
    case 'down':
      return 'Down';
    case 'maintenance':
      return 'Under maintenance';
    case 'paused':
      return 'Paused';
    default:
      return 'Pending';
  }
}

export function uptimeColor(percent: number | null): string {
  if (percent === null) return '#71717a';
  if (percent >= 99.5) return '#10b981';
  if (percent >= 98) return '#f59e0b';
  return '#ef4444';
}
