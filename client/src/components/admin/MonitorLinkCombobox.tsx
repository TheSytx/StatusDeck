import { useEffect, useMemo, useRef, useState } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Check, ChevronDown, Search } from 'lucide-react';
import type { MonitorSummary } from '@statusdeck/shared';
import { cn } from '@/lib/utils';

interface MonitorLinkComboboxProps {
  monitors: MonitorSummary[];
  value: string; // 'none' or monitorId
  onChange: (monitorId: string) => void;
  /** Monitor IDs already linked to OTHER components on THIS status page */
  usedMonitorIds: Set<string>;
  disabled?: boolean;
}

export function MonitorLinkCombobox({
  monitors,
  value,
  onChange,
  usedMonitorIds,
  disabled = false,
}: MonitorLinkComboboxProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      const raf = window.requestAnimationFrame(() => inputRef.current?.focus());
      return () => window.cancelAnimationFrame(raf);
    }
    setQuery('');
  }, [open]);

  const selectedMonitor = useMemo(
    () => (value !== 'none' ? monitors.find((m) => m.id === value) ?? null : null),
    [monitors, value],
  );

  const { available, alreadyAdded } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = q
      ? monitors.filter((m) =>
          `${m.name} ${m.type} ${m.url ?? ''} ${m.host ?? ''}`.toLowerCase().includes(q),
        )
      : monitors;

    const avail: MonitorSummary[] = [];
    const used: MonitorSummary[] = [];
    for (const m of matches) {
      if (usedMonitorIds.has(m.id)) {
        used.push(m);
      } else {
        avail.push(m);
      }
    }
    return { available: avail, alreadyAdded: used };
  }, [monitors, query, usedMonitorIds]);

  const selectValue = (next: string) => {
    onChange(next);
    setOpen(false);
  };

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          className="group flex h-9 w-full items-center justify-between gap-2 rounded-md border border-[#222226] bg-[#09090b] px-3 text-xs text-zinc-100 transition-colors hover:border-[#2e2e34] focus:outline-none focus:border-[#10b981] focus:ring-1 focus:ring-[#05d7a0]/40 data-[state=open]:border-[#10b981] data-[state=open]:ring-1 data-[state=open]:ring-[#05d7a0]/30 disabled:cursor-not-allowed disabled:bg-[#18181b] disabled:text-[#71717a]"
        >
          <span className="min-w-0 flex-1 truncate text-left">
            {selectedMonitor ? (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <span className="truncate text-zinc-100">{selectedMonitor.name}</span>
                <span className="shrink-0 font-mono text-[10px] uppercase text-zinc-500">
                  ({selectedMonitor.type})
                </span>
              </span>
            ) : (
              <span className="text-zinc-300">No monitor (manual)</span>
            )}
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform duration-200 group-data-[state=open]:rotate-180 group-data-[state=open]:text-[#05d7a0]" />
        </button>
      </PopoverPrimitive.Trigger>

      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          side="bottom"
          align="start"
          sideOffset={6}
          avoidCollisions={true}
          className="z-[60] flex max-h-[320px] w-[var(--radix-popover-trigger-width)] min-w-[260px] flex-col overflow-hidden rounded-md border border-[#222226] bg-[#111113] text-zinc-100 shadow-2xl shadow-black/70 outline-none"
        >
          {/* Search Input */}
          <div className="flex shrink-0 items-center gap-2 border-b border-[#222226] px-2.5 py-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search monitors..."
              className="w-full bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 outline-none"
            />
          </div>

          {/* Pinned top option: No monitor (manual) */}
          <div className="shrink-0 border-b border-[#222226] bg-[#0e0e10] p-1">
            <button
              type="button"
              role="option"
              aria-selected={value === 'none'}
              onClick={() => selectValue('none')}
              className={cn(
                'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs transition-colors hover:bg-[#18181b]',
                value === 'none' ? 'bg-[#18181b] text-zinc-100' : 'text-zinc-300',
              )}
            >
              <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                {value === 'none' && <Check className="h-3.5 w-3.5 text-[#05d7a0]" />}
              </span>
              <span className="min-w-0 flex-1 truncate font-medium">No monitor (manual)</span>
            </button>
          </div>

          {/* Scrollable monitor list */}
          <div
            role="listbox"
            onWheel={(e) => e.stopPropagation()}
            className="max-h-56 min-h-0 flex-1 overflow-y-auto p-1 dark-scrollbar"
          >
            {available.length === 0 && alreadyAdded.length === 0 ? (
              <div className="py-5 text-center text-xs text-zinc-500">
                {monitors.length === 0 ? 'No monitors created yet.' : 'No matching monitors.'}
              </div>
            ) : (
              <>
                {available.map((m) => {
                  const active = m.id === value;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => selectValue(m.id)}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs transition-colors hover:bg-[#18181b]',
                        active ? 'bg-[#18181b] text-zinc-100' : 'text-zinc-200',
                      )}
                    >
                      <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                        {active && <Check className="h-3.5 w-3.5 text-[#05d7a0]" />}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{m.name}</span>
                      <span className="shrink-0 rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.5 font-mono text-[10px] uppercase text-zinc-400">
                        {m.type}
                      </span>
                    </button>
                  );
                })}

                {alreadyAdded.length > 0 && (
                  <>
                    {available.length > 0 && (
                      <div className="my-1 border-t border-[#222226]" />
                    )}
                    {alreadyAdded.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        role="option"
                        aria-selected={false}
                        aria-disabled="true"
                        disabled
                        className="flex w-full cursor-not-allowed items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-zinc-500 opacity-60"
                      >
                        <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center" />
                        <span className="min-w-0 flex-1 truncate">{m.name}</span>
                        <span className="shrink-0 rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.5 text-[10px] font-medium text-zinc-500">
                          Already added
                        </span>
                      </button>
                    ))}
                  </>
                )}
              </>
            )}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
