import type { ReactNode } from 'react';
import { formatDateTime } from '@/lib/format';
import { getStatusStyle } from '@/lib/status-styles';
import { cn } from '@/lib/utils';

export interface IncidentTimelineItem {
  id: string;
  status: string;
  message: string;
  createdAt: number;
}

interface IncidentTimelineProps {
  items: IncidentTimelineItem[];
  theme?: 'dark' | 'light';
  locale?: string;
  getStatusLabel?: (status: string) => string;
  formatTimestamp?: (timestampMs: number) => string;
  renderActions?: (item: IncidentTimelineItem) => ReactNode;
  surfaceColor?: string;
  className?: string;
}

export function IncidentTimeline({
  items,
  theme = 'dark',
  locale = 'en',
  getStatusLabel,
  formatTimestamp,
  renderActions,
  surfaceColor,
  className,
}: IncidentTimelineProps) {
  const isLight = theme === 'light';
  const cardBackgroundHex = surfaceColor ?? (isLight ? '#ffffff' : '#111113');
  const lineColorClass = isLight ? 'text-zinc-200' : 'text-zinc-800';

  return (
    <div className={cn('flex flex-col', className)}>
      {items.map((item, idx) => {
        const isFirst = idx === 0;
        const isLast = idx === items.length - 1;
        const st = getStatusStyle(item.status);
        const label = getStatusLabel ? getStatusLabel(item.status) : st.label;

        return (
          <div key={item.id} className="group flex items-stretch gap-3">
            {/* Single-SVG left rail: absolute inset-0 prevents SVG 150px intrinsic height from stretching rows */}
            <div className={cn('relative w-4 shrink-0', lineColorClass)}>
              <svg
                className="pointer-events-none absolute inset-0 block h-full w-4 overflow-visible"
                shapeRendering="geometricPrecision"
                aria-hidden="true"
              >
                {!isFirst && (
                  <line
                    x1="8"
                    y1="0"
                    x2="8"
                    y2="10"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  />
                )}
                {!isLast && (
                  <line
                    x1="8"
                    y1="10"
                    x2="8"
                    y2="100%"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  />
                )}
                <circle
                  cx="8"
                  cy="10"
                  r="4.5"
                  fill={st.hex}
                  stroke={cardBackgroundHex}
                  strokeWidth="2.5"
                />
              </svg>
            </div>

            {/* Right content column */}
            <div className={isLast ? 'min-w-0 flex-1 pb-0' : 'min-w-0 flex-1 pb-5'}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2 leading-5">
                    <span className={cn('font-semibold', st.textClass)}>{label}</span>
                    <span className="text-zinc-500">
                      {formatTimestamp
                        ? formatTimestamp(item.createdAt)
                        : formatDateTime(item.createdAt, locale)}
                    </span>
                  </div>
                  <p
                    className={cn(
                      'mt-0.5 leading-relaxed',
                      isLight ? 'text-zinc-600' : 'text-zinc-300',
                    )}
                  >
                    {item.message}
                  </p>
                </div>

                {renderActions && (
                  <div className="flex shrink-0 items-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100">
                    {renderActions(item)}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
