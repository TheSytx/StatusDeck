import { useEffect, useState } from 'react';
import { LayoutGrid, LayoutList } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ViewMode = 'cards' | 'list';

export function usePersistedViewMode(
  storageKey: string,
  defaultMode: ViewMode = 'cards',
): [ViewMode, (mode: ViewMode) => void] {
  const [mode, setMode] = useState<ViewMode>(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved === 'cards' || saved === 'list') return saved;
    } catch {
      // ignore storage errors
    }
    return defaultMode;
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, mode);
    } catch {
      // ignore storage errors
    }
  }, [storageKey, mode]);

  return [mode, setMode];
}

export function ViewModeToggle({
  value,
  onChange,
  className,
}: {
  value: ViewMode;
  onChange: (next: ViewMode) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label="View mode"
      className={cn(
        'inline-flex h-9 shrink-0 items-center rounded-md border border-[#222226] bg-[#111113] p-0.5',
        className,
      )}
    >
      <button
        type="button"
        title="Card view"
        aria-label="Card view"
        aria-pressed={value === 'cards'}
        onClick={() => onChange('cards')}
        className={cn(
          'inline-flex h-7 items-center justify-center gap-1.5 rounded px-2 text-xs font-medium transition-colors',
          value === 'cards'
            ? 'border border-[#2e2e36] bg-[#1c1c21] text-zinc-100'
            : 'border border-transparent text-zinc-400 hover:text-zinc-200',
        )}
      >
        <LayoutGrid className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Cards</span>
      </button>
      <button
        type="button"
        title="List view"
        aria-label="List view"
        aria-pressed={value === 'list'}
        onClick={() => onChange('list')}
        className={cn(
          'inline-flex h-7 items-center justify-center gap-1.5 rounded px-2 text-xs font-medium transition-colors',
          value === 'list'
            ? 'border border-[#2e2e36] bg-[#1c1c21] text-zinc-100'
            : 'border border-transparent text-zinc-400 hover:text-zinc-200',
        )}
      >
        <LayoutList className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">List</span>
      </button>
    </div>
  );
}
