import { useMemo, useState } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Check, ChevronDown, Search } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface MultiSelectOption {
  value: string;
  label: string;
  group?: string;
  hint?: string;
}

interface MultiSelectDropdownProps {
  options: MultiSelectOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  emptySelectionLabel?: string;
  emptyOptionsText?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
}

export function MultiSelectDropdown({
  options,
  selected,
  onChange,
  placeholder = 'Select items...',
  emptySelectionLabel,
  emptyOptionsText = 'No options available.',
  searchPlaceholder = 'Search...',
  disabled = false,
}: MultiSelectDropdownProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) =>
      `${o.label} ${o.group ?? ''} ${o.hint ?? ''}`.toLowerCase().includes(q),
    );
  }, [options, query]);

  const grouped = useMemo(() => {
    const map = new Map<string, MultiSelectOption[]>();
    for (const opt of filtered) {
      const key = opt.group || '';
      const arr = map.get(key) || [];
      arr.push(opt);
      map.set(key, arr);
    }
    return Array.from(map.entries());
  }, [filtered]);

  const toggle = (val: string) => {
    if (selectedSet.has(val)) {
      onChange(selected.filter((x) => x !== val));
    } else {
      onChange([...selected, val]);
    }
  };

  const selectAll = () => {
    onChange(options.map((o) => o.value));
  };

  const clearAll = () => {
    onChange([]);
  };

  const summaryText = useMemo(() => {
    if (selected.length === 0) {
      return emptySelectionLabel || placeholder;
    }
    const labels = options.filter((o) => selectedSet.has(o.value)).map((o) => o.label);
    if (labels.length === 0) {
      return `${selected.length} selected`;
    }
    if (labels.length <= 2) {
      return labels.join(', ');
    }
    return `${labels.slice(0, 2).join(', ')} +${labels.length - 2} more`;
  }, [selected, options, selectedSet, emptySelectionLabel, placeholder]);

  const isPlaceholderStyle = selected.length === 0 && !emptySelectionLabel;

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        <button
          type="button"
          disabled={disabled}
          className={cn(
            'group flex h-9 w-full items-center justify-between gap-2 rounded-md border border-[#222226] bg-[#09090b] px-3 text-xs transition-colors hover:border-[#2e2e34] focus:outline-none focus:border-[#10b981] focus:ring-1 focus:ring-[#05d7a0]/40 data-[state=open]:border-[#10b981] data-[state=open]:ring-1 data-[state=open]:ring-[#05d7a0]/30 disabled:cursor-not-allowed disabled:bg-[#18181b] disabled:text-[#71717a]',
            isPlaceholderStyle ? 'text-zinc-500' : 'text-zinc-100',
          )}
        >
          <span className="truncate text-left">{summaryText}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform duration-200 group-data-[state=open]:rotate-180 group-data-[state=open]:text-[#05d7a0]" />
        </button>
      </PopoverPrimitive.Trigger>

      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          side="bottom"
          align="start"
          sideOffset={6}
          avoidCollisions={true}
          className="z-[60] flex max-h-[320px] w-[var(--radix-popover-trigger-width)] min-w-[240px] flex-col overflow-hidden rounded-md border border-[#222226] bg-[#111113] text-zinc-100 shadow-2xl shadow-black/70 outline-none"
        >
          {/* Search input */}
          <div className="flex shrink-0 items-center gap-2 border-b border-[#222226] px-2.5 py-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 outline-none"
            />
          </div>

          {/* Select all / Clear */}
          {options.length > 0 && (
            <div className="flex shrink-0 items-center justify-between border-b border-[#222226] bg-[#09090b] px-2.5 py-1.5 text-[11px]">
              <button
                type="button"
                onClick={selectAll}
                className="font-medium text-zinc-400 transition-colors hover:text-[#05d7a0]"
              >
                Select all
              </button>
              <button
                type="button"
                onClick={clearAll}
                disabled={selected.length === 0}
                className="font-medium text-zinc-400 transition-colors hover:text-zinc-200 disabled:opacity-40"
              >
                Clear
              </button>
            </div>
          )}

          {/* Grouped option list */}
          <div
            onWheel={(e) => e.stopPropagation()}
            className="max-h-60 min-h-0 flex-1 overflow-y-auto p-1 dark-scrollbar"
          >
            {options.length === 0 ? (
              <div className="py-5 text-center text-xs text-zinc-500">{emptyOptionsText}</div>
            ) : filtered.length === 0 ? (
              <div className="py-5 text-center text-xs text-zinc-500">No matches found.</div>
            ) : (
              grouped.map(([groupLabel, items]) => (
                <div key={groupLabel || '__default'} className="mb-1 last:mb-0">
                  {groupLabel && (
                    <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                      {groupLabel}
                    </div>
                  )}
                  {items.map((opt) => {
                    const checked = selectedSet.has(opt.value);
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => toggle(opt.value)}
                        className="flex w-full items-center gap-2.5 rounded-sm px-2 py-1.5 text-left text-xs text-zinc-200 transition-colors hover:bg-[#18181b]"
                      >
                        <span
                          className={cn(
                            'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
                            checked
                              ? 'border-[#10b981] bg-[#10b981] text-zinc-950'
                              : 'border-[#2e2e34] bg-[#09090b]',
                          )}
                        >
                          {checked && <Check className="h-3 w-3 stroke-[2.5]" />}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                        {opt.hint && (
                          <span className="max-w-[120px] shrink-0 truncate rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.5 text-[10px] text-zinc-500">
                            {opt.hint}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
