import { cn } from '@/lib/utils';

interface BrandLogoMarkProps {
  className?: string;
}

export function BrandLogoMark({ className }: BrandLogoMarkProps) {
  return (
    <img
      src="/statusdeck-logo.svg"
      alt="StatusDeck"
      className={cn('h-5 w-5 shrink-0 select-none', className)}
      draggable={false}
    />
  );
}

interface BrandLogoProps {
  collapsed?: boolean;
  className?: string;
}

export function BrandLogo({ collapsed = false, className }: BrandLogoProps) {
  return (
    <div className={cn('flex items-center gap-2.5 select-none', className)}>
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#222226] bg-[#111113]">
        <BrandLogoMark className="h-5 w-5" />
      </div>
      {!collapsed && (
        <div className="flex flex-col leading-none">
          <span className="text-sm font-bold tracking-tight text-white">
            StatusDeck
          </span>
          <span className="mt-0.5 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
            Uptime &amp; Status
          </span>
        </div>
      )}
    </div>
  );
}
