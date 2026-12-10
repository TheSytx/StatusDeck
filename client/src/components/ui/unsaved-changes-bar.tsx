import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { Spinner } from '@/components/ui/spinner';

export interface UnsavedChangesBarProps {
  isDirty: boolean;
  saving?: boolean;
  saveDisabled?: boolean;
  message?: string;
  discardLabel?: string;
  saveLabel?: string;
  savingLabel?: string;
  onDiscard: () => void;
  onSave: () => void | Promise<void>;
  className?: string;
}

export function UnsavedChangesBar({
  isDirty,
  saving = false,
  saveDisabled = false,
  message = 'You have unsaved changes',
  discardLabel = 'Discard',
  saveLabel = 'Save changes',
  savingLabel = 'Saving...',
  onDiscard,
  onSave,
  className,
}: UnsavedChangesBarProps) {
  const [shouldRender, setShouldRender] = useState(isDirty);
  const [visible, setVisible] = useState(false);

  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  // Smooth mount/unmount slide + fade transition without leaving hidden tab stops when clean
  useEffect(() => {
    if (isDirty) {
      setShouldRender(true);
      const rafId = window.requestAnimationFrame(() => {
        setVisible(true);
      });
      return () => window.cancelAnimationFrame(rafId);
    }

    setVisible(false);
    const timer = window.setTimeout(() => {
      setShouldRender(false);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [isDirty]);

  // Ctrl+S / Cmd+S shortcut while there are unsaved changes
  useEffect(() => {
    if (!isDirty) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!saving && !saveDisabled) {
          void onSaveRef.current();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isDirty, saving, saveDisabled]);

  if (!shouldRender) {
    return null;
  }

  return (
    <div
      role="region"
      aria-label="Unsaved changes"
      className={cn(
        'sticky bottom-5 z-40 !mt-auto pt-6 transition-all duration-200 ease-out',
        visible
          ? 'translate-y-0 opacity-100'
          : 'pointer-events-none translate-y-3 opacity-0',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#2a2a30] bg-[#141417] px-5 py-3 shadow-2xl">
        <span className="text-sm font-medium text-zinc-100">{message}</span>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={onDiscard}
            className="inline-flex h-9 items-center justify-center rounded-lg px-3 text-sm font-medium text-zinc-400 transition-colors hover:bg-[#1e1e23] hover:text-zinc-100 disabled:pointer-events-none disabled:opacity-50"
          >
            {discardLabel}
          </button>

          <button
            type="button"
            disabled={saving || saveDisabled}
            onClick={() => void onSave()}
            className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-[#05d7a0] px-4 text-sm font-semibold text-[#09090b] transition-colors hover:bg-[#04c490] disabled:pointer-events-none disabled:opacity-60"
          >
            {saving && <Spinner className="h-4 w-4" />}
            <span>{saving ? savingLabel : saveLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
