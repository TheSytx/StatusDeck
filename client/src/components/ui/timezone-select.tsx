import { useMemo, useState } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Check, ChevronDown, Globe, Search } from 'lucide-react';
import { TIMEZONE_OPTIONS } from '@/lib/format';
import { cn } from '@/lib/utils';

interface TimezoneSelectProps {
  value: string;
  onChange: (timezone: string) => void;
  disabled?: boolean;
}

export function TimezoneSelect({
  value,
  onChange,
  disabled = false,
}: TimezoneSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const options = useMemo(() => {
    const exists = TIMEZONE_OPTIONS.some((o) => o.value === value);
    if (value && !exists) {
      return [{ value, label: value }, ...TIMEZONE_OPTIONS];
    }
    return TIMEZONE_OPTIONS;
  }, [value]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q),
    );
  }, [options, query]);

  const selectedLabel =
    options.find((o) => o.value === value)?.label ?? value ?? '(UTC+00:00) UTC';

  return (
    <PopoverPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery('');
      }}
    >
      <PopoverPrimitive.Trigger asChild>
        <button
          type="button"
          disabled={disabled}
          className="group flex h-9 w-full items-center justify-between gap-2 rounded-md border border-[#222226] bg-[#09090b] px-3 text-xs text-zinc-100 transition-colors hover:border-[#2e2e34] focus:outline-none focus:border-[#10b981] focus:ring-1 focus:ring-[#05d7a0]/40 data-[state=open]:border-[#10b981] data-[state=open]:ring-1 data-[state=open]:ring-[#05d7a0]/30 disabled:cursor-not-allowed disabled:bg-[#18181b] disabled:text-[#71717a]"
        >
          <span className="flex min-w-0 items-center gap-2 truncate">
            <Globe className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
            <span className="truncate font-mono">{selectedLabel}</span>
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
          className="z-[60] flex max-h-[300px] w-[var(--radix-popover-trigger-width)] min-w-[260px] flex-col overflow-hidden rounded-md border border-[#222226] bg-[#111113] text-zinc-100 shadow-2xl shadow-black/70 outline-none"
        >
          <div className="flex shrink-0 items-center gap-2 border-b border-[#222226] px-2.5 py-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search timezone (e.g. Istanbul, UTC)..."
              className="w-full bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 outline-none"
            />
          </div>

          <div className="max-h-60 min-h-0 flex-1 overflow-y-auto p-1 dark-scrollbar">
            {filtered.length === 0 ? (
              <div className="py-5 text-center text-xs text-zinc-500">No timezones found.</div>
            ) : (
              filtered.map((opt) => {
                const active = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left font-mono text-xs transition-colors hover:bg-[#18181b]',
                      active ? 'bg-[#18181b] text-zinc-100' : 'text-zinc-300',
                    )}
                  >
                    <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                      {active && <Check className="h-3.5 w-3.5 text-[#05d7a0]" />}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                  </button>
                );
              })
            )}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
