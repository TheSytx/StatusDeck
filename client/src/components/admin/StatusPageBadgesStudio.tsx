import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { notify } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { PageTabs, type PageTabItem } from '@/components/ui/page-tabs';

type BadgeMode = 'footer' | 'svg';
type BadgeMetric = 'status' | 'uptime';
type BadgeSize = 'sm' | 'md' | 'lg';
type BadgeTheme = 'light' | 'dark';
type BadgeTarget = 'blank' | 'self';

interface StatusPageBadgesStudioProps {
  pageId: string;
  pageName: string;
  slug: string;
  customDomain: string | null;
  mode: BadgeMode;
}

const IFRAME_DIMENSIONS: Record<BadgeSize, { width: number; height: number; label: string }> = {
  sm: { width: 230, height: 48, label: 'Small' },
  md: { width: 260, height: 56, label: 'Medium' },
  lg: { width: 290, height: 64, label: 'Large' },
};

const SVG_HEIGHTS: Record<BadgeSize, number> = {
  sm: 34,
  md: 40,
  lg: 46,
};

function SegmentedOptionGroup<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (next: T) => void;
}) {
  return (
    <div className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-[#222226] bg-[#09090b] p-1">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
              active
                ? 'border-[#2e2e36] bg-[#1c1c21] text-zinc-100'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function StatusPageBadgesStudio({
  pageId,
  pageName,
  slug,
  customDomain,
  mode,
}: StatusPageBadgesStudioProps) {
  const [metric, setMetric] = useState<BadgeMetric>('status');
  const [size, setSize] = useState<BadgeSize>('sm');
  const [theme, setTheme] = useState<BadgeTheme>('light');
  const [target, setTarget] = useState<BadgeTarget>('blank');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const subTabs: PageTabItem[] = [
    { to: `/status-pages/${pageId}/badges/footer`, label: 'Footer Badge', end: true },
    { to: `/status-pages/${pageId}/badges/svg`, label: 'SVG Badge', end: true },
  ];

  const origin = window.location.origin;
  const trimmedDomain = customDomain?.trim() || '';
  const publicOrigin = trimmedDomain ? `https://${trimmedDomain}` : origin;
  const publicPageHref = trimmedDomain ? `https://${trimmedDomain}` : `${origin}/s/${slug}`;

  const dims = IFRAME_DIMENSIONS[size];
  const embedQuery = `theme=${theme}&size=${size}&target=${target}&metric=${metric}`;
  const embedSrc = `${publicOrigin}/s/${slug}/embed/badge?${embedQuery}`;
  const previewEmbedSrc = `${origin}/s/${slug}/embed/badge?${embedQuery}`;
  const svgPath =
    metric === 'uptime'
      ? `/api/v1/public/${slug}/badge/uptime.svg?theme=${theme}&size=${size}`
      : `/api/v1/public/${slug}/badge/status.svg?theme=${theme}&size=${size}`;
  const svgEndpoint = `${publicOrigin}${svgPath}`;
  const previewSvgEndpoint = `${origin}${svgPath}`;

  const iframeSnippet = `<iframe
  src="${embedSrc}"
  width="${dims.width}"
  height="${dims.height}"
  frameBorder="0"
  scrolling="no"
  style="border: none;"
></iframe>`;

  const markdownSnippet = `[![${pageName} ${metric === 'uptime' ? 'Uptime' : 'Status'}](${svgEndpoint})](${publicPageHref})`;

  const codeToCopy = mode === 'footer' ? iframeSnippet : markdownSnippet;

  const handleCopy = (text: string, key: string, toastMsg: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    notify.success(toastMsg);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  return (
    <div className="space-y-6">
      {/* Sub-mode selector: Footer Badge | SVG Badge */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTabs items={subTabs} ariaLabel="Badge modes" />
      </div>

      {/* Mode Heading */}
      <div>
        <h2 className="text-base font-semibold tracking-tight text-zinc-100">
          {mode === 'footer'
            ? 'Live Status Pill Widget'
            : 'Dynamic SVG Status Badge'}
        </h2>
        <p className="mt-1 text-xs text-zinc-400">
          {mode === 'footer'
            ? 'Embed a real-time, clickable health indicator in your website footer, navigation bar, or docs.'
            : 'Generate a lightweight vector pill for GitHub repositories, documentation hubs, and internal portals.'}
        </p>
      </div>

      {/* 2-Column Badge Studio Grid (7 / 5) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Customization + Embed Snippet */}
        <div className="space-y-6 lg:col-span-7">
          {/* Customization */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-medium text-zinc-300">Widget Options</h3>
            <div className="divide-y divide-[#222226] rounded-xl border border-[#222226] bg-[#111113]">
              {/* Metric */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                <div>
                  <div className="text-xs font-medium text-zinc-100">Display mode</div>
                  <div className="mt-0.5 text-[11px] text-zinc-500">
                    Choose between current operational state or rolled-up uptime percentage.
                  </div>
                </div>
                <SegmentedOptionGroup<BadgeMetric>
                  value={metric}
                  onChange={setMetric}
                  options={[
                    { value: 'status', label: 'Status' },
                    { value: 'uptime', label: 'Uptime' },
                  ]}
                />
              </div>

              {/* Scale */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                <div>
                  <div className="text-xs font-medium text-zinc-100">Scale</div>
                  <div className="mt-0.5 text-[11px] text-zinc-500">
                    Controls the pill proportions and automatically updates the snippet dimensions.
                  </div>
                </div>
                <SegmentedOptionGroup<BadgeSize>
                  value={size}
                  onChange={setSize}
                  options={[
                    { value: 'sm', label: 'Small' },
                    { value: 'md', label: 'Medium' },
                    { value: 'lg', label: 'Large' },
                  ]}
                />
              </div>

              {/* Surface Theme */}
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                <div>
                  <div className="text-xs font-medium text-zinc-100">Surface theme</div>
                  <div className="mt-0.5 text-[11px] text-zinc-500">
                    Match the pill palette to the host site without affecting your status page theme.
                  </div>
                </div>
                <SegmentedOptionGroup<BadgeTheme>
                  value={theme}
                  onChange={setTheme}
                  options={[
                    { value: 'light', label: 'Light' },
                    { value: 'dark', label: 'Dark' },
                  ]}
                />
              </div>

              {/* Link target (Footer Badge only) */}
              {mode === 'footer' && (
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                  <div>
                    <div className="text-xs font-medium text-zinc-100">Click behavior</div>
                    <div className="mt-0.5 text-[11px] text-zinc-500">
                      Select whether clicking the widget launches your status page in a new tab or the current window.
                    </div>
                  </div>
                  <SegmentedOptionGroup<BadgeTarget>
                    value={target}
                    onChange={setTarget}
                    options={[
                      { value: 'blank', label: 'New tab' },
                      { value: 'self', label: 'Same tab' },
                    ]}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Embed Snippet */}
          <div className="space-y-2.5">
            <div>
              <h3 className="text-xs font-medium text-zinc-300">Embed Snippet</h3>
              <p className="mt-0.5 text-[11px] text-zinc-500">
                {mode === 'footer'
                  ? 'Drop this iframe into your HTML layout. Feel free to fine-tune width or height for custom typography.'
                  : 'Use the Markdown snippet in README files, or reference the direct SVG endpoint in any image tag.'}
              </p>
            </div>

            <div className="relative rounded-xl border border-[#222226] bg-[#111113] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-zinc-500">
                  {mode === 'footer' ? 'HTML iframe' : 'Markdown'}
                </span>
                <div className="flex items-center gap-1.5">
                  {mode === 'svg' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => handleCopy(svgEndpoint, 'svg-url', 'SVG URL copied')}
                    >
                      {copiedKey === 'svg-url' ? (
                        <Check className="h-3.5 w-3.5 text-[#10b981]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      Copy URL
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="border-transparent bg-zinc-100 text-[#09090b] hover:border-transparent hover:bg-white hover:text-[#09090b]"
                    onClick={() =>
                      handleCopy(
                        codeToCopy,
                        'code',
                        mode === 'footer' ? 'Embed code copied' : 'Markdown copied',
                      )
                    }
                  >
                    {copiedKey === 'code' ? (
                      <Check className="h-3.5 w-3.5 text-[#10b981]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    Copy code
                  </Button>
                </div>
              </div>

              <pre className="overflow-x-auto rounded-lg border border-[#222226] bg-[#09090b] p-3.5 font-mono text-xs leading-relaxed text-zinc-200">
                {codeToCopy}
              </pre>

              {mode === 'svg' && (
                <div className="mt-3 space-y-1">
                  <div className="text-[11px] text-zinc-500">Direct SVG URL</div>
                  <div className="truncate rounded-md border border-[#222226] bg-[#09090b] px-3 py-2 font-mono text-[11px] text-zinc-300">
                    {svgEndpoint}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Live Preview */}
        <div className="space-y-4 lg:col-span-5">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-zinc-200">Live Preview</span>
                <span className="text-zinc-600">·</span>
                <span className="font-mono text-[11px] text-zinc-400">
                  {mode === 'footer'
                    ? `${dims.width} × ${dims.height}`
                    : `${SVG_HEIGHTS[size]}px height`}
                </span>
              </div>
              <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400">
                <span className="h-1.5 w-1.5 rounded-full bg-[#10b981]" />
                Real-time
              </span>
            </div>

            {/* Preview Canvas: bright white for Light badge, obsidian dark for Dark badge */}
            <div
              className={`flex min-h-[248px] items-center justify-center rounded-xl border p-6 transition-colors ${
                theme === 'light'
                  ? 'border-[#222226] bg-[#ffffff]'
                  : 'border-[#222226] bg-[#09090b]'
              }`}
            >
              {mode === 'footer' ? (
                <iframe
                  key={previewEmbedSrc}
                  src={previewEmbedSrc}
                  width={dims.width}
                  height={dims.height}
                  title={`${pageName} status badge preview`}
                  frameBorder="0"
                  scrolling="no"
                  style={{ border: 'none', maxWidth: '100%' }}
                />
              ) : (
                <img
                  key={previewSvgEndpoint}
                  src={previewSvgEndpoint}
                  alt={`${pageName} live SVG badge preview`}
                  style={{ height: `${SVG_HEIGHTS[size]}px` }}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
