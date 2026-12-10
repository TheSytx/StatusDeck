import { useCallback, useState } from 'react';
import * as Collapsible from '@radix-ui/react-collapsible';
import { CaretCircleDown, CaretCircleRight } from '@phosphor-icons/react';
import { ChevronRight } from 'lucide-react';
import {
  getPublicDictionary,
  type DateFormatOption,
  type MonitorStatus,
  type PublicComponentGroup,
  type PublicLocale,
  type StatusPageLayoutStyle,
  type TimeFormatOption,
  type UptimeDecimals,
} from '@statusdeck/shared';
import { formatUptime } from '@/lib/format';
import { getStatusStyle } from '@/lib/status-styles';
import { cn } from '@/lib/utils';
import { UptimeBar90d } from './UptimeBar90d';

interface CollapsibleComponentGroupProps {
  group: PublicComponentGroup;
  isLight: boolean;
  locale: PublicLocale;
  brandColor: string;
  showUptime: boolean;
  uptimeDecimals?: UptimeDecimals;
  dateFormat?: DateFormatOption;
  timeFormat?: TimeFormatOption;
  serviceStartedDate?: string | null;
  incidentLinkPrefix?: string;
  layoutStyle?: StatusPageLayoutStyle;
  showAxisLabels?: boolean;
}

function statusDotColor(status: MonitorStatus, brandColor: string, isLight: boolean): string {
  if (status === 'up') {
    const isDefault = !brandColor || brandColor.toLowerCase() === '#05d7a0';
    return isLight && isDefault ? '#00a884' : brandColor || getStatusStyle('up').hex;
  }
  return getStatusStyle(status).hex;
}

export function CollapsibleComponentGroup({
  group,
  isLight,
  locale,
  brandColor,
  showUptime,
  uptimeDecimals = 2,
  dateFormat = 'MMMM DD, YYYY',
  timeFormat = '12h',
  serviceStartedDate = null,
  incidentLinkPrefix,
  layoutStyle = 'free',
  showAxisLabels = true,
}: CollapsibleComponentGroupProps) {
  const [open, setOpen] = useState(!group.collapsedByDefault);
  const [activeBarKey, setActiveBarKey] = useState<string | null>(null);
  const dict = getPublicDictionary(locale);

  const handleBarActive = useCallback((key: string, active: boolean) => {
    setActiveBarKey((prev) => {
      if (active) return key;
      return prev === key ? null : prev;
    });
  }, []);

  const compLabel =
    group.components.length === 1
      ? dict.uptime.componentSingle
      : dict.uptime.componentsCount;

  const groupStatusText = dict.componentStatus[group.status] ?? dict.componentStatus.pending;
  const groupColor = statusDotColor(group.status, brandColor, isLight);
  const uptimeEmeraldClass = isLight ? 'text-[#00a884]' : 'text-[#05d7a0]';

  if (layoutStyle === 'free') {
    return (
      <Collapsible.Root
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          setActiveBarKey(null);
        }}
        className={cn(
          'relative space-y-2.5 overflow-visible',
          activeBarKey !== null ? 'z-40' : 'z-0',
        )}
      >
        <Collapsible.Trigger asChild>
          <button
            type="button"
            className="group flex w-full flex-wrap items-center justify-between gap-2 text-left"
          >
            <div className="flex min-w-0 items-center gap-2">
              {open ? (
                <CaretCircleDown
                  size={20}
                  weight="fill"
                  aria-hidden="true"
                  className={cn(
                    'shrink-0',
                    isLight
                      ? 'text-zinc-900 group-hover:text-zinc-700'
                      : 'text-zinc-200 group-hover:text-white',
                  )}
                />
              ) : (
                <CaretCircleRight
                  size={20}
                  weight="fill"
                  aria-hidden="true"
                  className={cn(
                    'shrink-0',
                    isLight
                      ? 'text-zinc-900 group-hover:text-zinc-700'
                      : 'text-zinc-200 group-hover:text-white',
                  )}
                />
              )}
              <span
                className={cn(
                  'truncate text-sm font-semibold tracking-tight',
                  isLight ? 'text-zinc-900' : 'text-zinc-100',
                )}
              >
                {group.name}
              </span>
              <span className="text-xs text-zinc-500">
                · {group.components.length} {compLabel}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-3">
              {showUptime && (
                <span
                  className={cn(
                    'font-mono text-xs font-medium',
                    group.uptime90d !== null ? uptimeEmeraldClass : 'text-zinc-500',
                  )}
                >
                  {group.uptime90d !== null
                    ? `${formatUptime(group.uptime90d, uptimeDecimals, dict.uptime.noData)} ${dict.uptime.uptimeLabel}`
                    : dict.uptime.noData}
                </span>
              )}
              {group.status !== 'up' && (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: groupColor }}
                  />
                  <span style={{ color: group.status === 'pending' ? '#71717a' : groupColor }}>
                    {groupStatusText}
                  </span>
                </span>
              )}
            </div>
          </button>
        </Collapsible.Trigger>

        {!open && (
          <div className="overflow-visible">
            <UptimeBar90d
              bars={group.dailyBars}
              theme={isLight ? 'light' : 'dark'}
              locale={locale}
              accentColor={brandColor}
              showAxisLabels={showAxisLabels}
              incidentLinkPrefix={incidentLinkPrefix}
              isGroup={true}
              uptimeDecimals={uptimeDecimals}
              dateFormat={dateFormat}
              timeFormat={timeFormat}
              serviceStartedDate={serviceStartedDate}
              onActiveChange={(active) => handleBarActive('group', active)}
            />
          </div>
        )}

        <Collapsible.Content className="overflow-visible">
          <div
            className={cn(
              'ml-2 space-y-4 overflow-visible border-l pl-4 pt-1',
              isLight ? 'border-zinc-200' : 'border-[#222226]',
            )}
          >
            {group.components.map((comp) => {
              const compStatusText =
                dict.componentStatus[comp.status] ?? dict.componentStatus.pending;
              const compColor = statusDotColor(comp.status, brandColor, isLight);
              const isRowActive = activeBarKey === comp.id;

              return (
                <div
                  key={comp.id}
                  className={cn(
                    'relative space-y-2 overflow-visible',
                    isRowActive ? 'z-30' : 'z-0',
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div
                        className={cn(
                          'text-sm font-medium',
                          isLight ? 'text-zinc-900' : 'text-zinc-100',
                        )}
                      >
                        {comp.name}
                      </div>
                      {comp.description && (
                        <div className="text-xs text-zinc-500">{comp.description}</div>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-3">
                      {showUptime && (
                        <span
                          className={cn(
                            'font-mono text-xs font-medium',
                            comp.uptime90d !== null ? uptimeEmeraldClass : 'text-zinc-500',
                          )}
                        >
                          {comp.uptime90d !== null
                            ? `${formatUptime(comp.uptime90d, uptimeDecimals, dict.uptime.noData)} ${dict.uptime.uptimeLabel}`
                            : dict.uptime.noData}
                        </span>
                      )}
                      {comp.status !== 'up' && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: compColor }}
                          />
                          <span style={{ color: comp.status === 'pending' ? '#71717a' : compColor }}>
                            {compStatusText}
                          </span>
                        </span>
                      )}
                    </div>
                  </div>

                  <UptimeBar90d
                    bars={comp.dailyBars}
                    theme={isLight ? 'light' : 'dark'}
                    locale={locale}
                    accentColor={brandColor}
                    showAxisLabels={false}
                    incidentLinkPrefix={incidentLinkPrefix}
                    uptimeDecimals={uptimeDecimals}
                    dateFormat={dateFormat}
                    timeFormat={timeFormat}
                    serviceStartedDate={serviceStartedDate}
                    onActiveChange={(active) => handleBarActive(comp.id, active)}
                  />
                </div>
              );
            })}
          </div>
        </Collapsible.Content>
      </Collapsible.Root>
    );
  }

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setActiveBarKey(null);
      }}
      className={cn(
        'relative overflow-visible rounded-xl border transition-colors',
        activeBarKey !== null ? 'z-40' : 'z-0',
        isLight ? 'border-zinc-200 bg-white' : 'border-[#222226] bg-[#111113]',
      )}
    >
      <Collapsible.Trigger asChild>
        <button
          type="button"
          className={cn(
            'flex w-full flex-wrap items-center justify-between gap-2 rounded-xl px-5 py-4 text-left transition-colors',
            isLight ? 'hover:bg-zinc-50/80' : 'hover:bg-[#18181b]/70',
          )}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <ChevronRight
              className={cn(
                'h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-200',
                open && 'rotate-90',
              )}
            />
            <span
              className={cn(
                'truncate text-sm font-semibold',
                isLight ? 'text-zinc-900' : 'text-zinc-100',
              )}
            >
              {group.name}
            </span>
            <span className="text-xs text-zinc-500">
              · {group.components.length} {compLabel}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {showUptime && (
              <span
                className={cn(
                  'font-mono text-xs font-medium',
                  group.uptime90d !== null ? uptimeEmeraldClass : 'text-zinc-500',
                )}
              >
                {group.uptime90d !== null
                  ? `${formatUptime(group.uptime90d, uptimeDecimals, dict.uptime.noData)} ${dict.uptime.uptimeLabel}`
                  : dict.uptime.noData}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 text-xs font-medium">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: groupColor }}
              />
              <span
                style={{
                  color: group.status === 'pending' ? '#71717a' : groupColor,
                }}
              >
                {groupStatusText}
              </span>
            </span>
          </div>
        </button>
      </Collapsible.Trigger>

      {/* Combined uptime bar shown outside trigger when collapsed so links inside panel are valid HTML */}
      {!open && (
        <div className="overflow-visible px-5 pb-4">
          <UptimeBar90d
            bars={group.dailyBars}
            theme={isLight ? 'light' : 'dark'}
            locale={locale}
            accentColor={brandColor}
            incidentLinkPrefix={incidentLinkPrefix}
            isGroup={true}
            uptimeDecimals={uptimeDecimals}
            dateFormat={dateFormat}
            timeFormat={timeFormat}
            serviceStartedDate={serviceStartedDate}
            onActiveChange={(active) => handleBarActive('group', active)}
          />
        </div>
      )}

      <Collapsible.Content className="overflow-visible">
        <div
          className={cn(
            'divide-y overflow-visible border-t px-5',
            isLight ? 'divide-zinc-100 border-zinc-200' : 'divide-[#222226] border-[#222226]',
          )}
        >
          {group.components.map((comp) => {
            const compStatusText =
              dict.componentStatus[comp.status] ?? dict.componentStatus.pending;
            const compColor = statusDotColor(comp.status, brandColor, isLight);
            const isRowActive = activeBarKey === comp.id;

            return (
              <div
                key={comp.id}
                className={cn(
                  'relative space-y-2.5 overflow-visible py-4',
                  isRowActive ? 'z-30' : 'z-0',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div
                      className={cn(
                        'text-sm font-medium',
                        isLight ? 'text-zinc-900' : 'text-zinc-100',
                      )}
                    >
                      {comp.name}
                    </div>
                    {comp.description && (
                      <div className="text-xs text-zinc-500">{comp.description}</div>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    {showUptime && (
                      <span
                        className={cn(
                          'font-mono text-xs font-medium',
                          comp.uptime90d !== null ? uptimeEmeraldClass : 'text-zinc-500',
                        )}
                      >
                        {comp.uptime90d !== null
                          ? `${formatUptime(comp.uptime90d, uptimeDecimals, dict.uptime.noData)} ${dict.uptime.uptimeLabel}`
                          : dict.uptime.noData}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: compColor }}
                      />
                      <span
                        style={{
                          color: comp.status === 'pending' ? '#71717a' : compColor,
                        }}
                      >
                        {compStatusText}
                      </span>
                    </span>
                  </div>
                </div>

                <UptimeBar90d
                  bars={comp.dailyBars}
                  theme={isLight ? 'light' : 'dark'}
                  locale={locale}
                  accentColor={brandColor}
                  incidentLinkPrefix={incidentLinkPrefix}
                  uptimeDecimals={uptimeDecimals}
                  dateFormat={dateFormat}
                  timeFormat={timeFormat}
                  serviceStartedDate={serviceStartedDate}
                  onActiveChange={(active) => handleBarActive(comp.id, active)}
                />
              </div>
            );
          })}
        </div>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}
