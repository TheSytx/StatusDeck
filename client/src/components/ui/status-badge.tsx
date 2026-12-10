import { getStatusStyle, type UnifiedStatusKey } from '@/lib/status-styles';
import { cn } from '@/lib/utils';

export type BadgeStatus = UnifiedStatusKey;

export function StatusBadge({
  status,
  label,
  className,
}: {
  status: BadgeStatus;
  label?: string;
  className?: string;
}) {
  const cfg = getStatusStyle(status);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border border-[#222226] bg-[#18181b] px-2.5 py-0.5 text-xs font-medium whitespace-nowrap',
        cfg.textClass,
        className,
      )}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', cfg.dotClass, cfg.glowClass)} />
      {label ?? cfg.label}
    </span>
  );
}
