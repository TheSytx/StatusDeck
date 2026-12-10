import type { ComponentType } from 'react';
import { NavLink } from 'react-router-dom';
import { cn } from '@/lib/utils';

export interface PageTabItem {
  to: string;
  label: string;
  icon?: ComponentType<{ className?: string }>;
  end?: boolean;
  badge?: string | number;
}

interface PageTabsProps {
  items: PageTabItem[];
  className?: string;
  ariaLabel?: string;
}

export function PageTabs({ items, className, ariaLabel = 'Section navigation' }: PageTabsProps) {
  return (
    <nav
      aria-label={ariaLabel}
      className={cn(
        'inline-flex flex-wrap items-center gap-1 rounded-lg border border-[#222226] bg-[#111113] p-1',
        className,
      )}
    >
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              cn(
                'inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors',
                isActive
                  ? 'border-[#2e2e36] bg-[#1c1c21] text-zinc-100'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200',
              )
            }
          >
            {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
            <span>{item.label}</span>
            {item.badge !== undefined && (
              <span className="ml-0.5 rounded bg-[#09090b] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                {item.badge}
              </span>
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}
