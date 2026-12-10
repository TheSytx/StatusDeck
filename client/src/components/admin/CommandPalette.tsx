import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Command } from 'cmdk';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Globe,
  LayoutDashboard,
  Search,
  Settings,
  Users,
  Wrench,
} from 'lucide-react';
import type { MonitorSummary } from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const navigate = useNavigate();

  const { data: monitorsData } = useQuery({
    queryKey: ['monitors'],
    queryFn: () => apiRequest<{ monitors: MonitorSummary[] }>('/api/monitors'),
    enabled: open,
  });

  const { data: pagesData } = useQuery({
    queryKey: ['status-pages'],
    queryFn: () =>
      apiRequest<{
        statusPages: Array<{ id: string; name: string; slug: string }>;
      }>('/api/status-pages'),
    enabled: open,
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      } else if (e.key === 'Escape' && open) {
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  if (!open) return null;

  const go = (to: string) => {
    onOpenChange(false);
    navigate(to);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 pt-[14vh] px-4"
      onClick={() => onOpenChange(false)}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-lg border border-[#222226] bg-[#111113] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <Command label="Command Menu" className="w-full">
          <div className="flex items-center gap-2 border-b border-[#222226] px-3">
            <Search className="h-4 w-4 shrink-0 text-zinc-500" />
            <Command.Input
              autoFocus
              placeholder="Jump to page, monitor, or status page..."
              className="h-11 w-full bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 outline-none"
            />
            <kbd className="rounded border border-[#222226] bg-[#18181b] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
              ESC
            </kbd>
          </div>
          <Command.List className="max-h-80 overflow-y-auto p-1.5">
            <Command.Empty className="py-8 text-center text-sm text-zinc-500">
              No matching results.
            </Command.Empty>

            <Command.Group
              heading="Navigation"
              className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-zinc-500"
            >
              {[
                { label: 'Dashboard', to: '/', icon: LayoutDashboard },
                { label: 'Monitors', to: '/monitors', icon: Activity },
                { label: 'Status Pages', to: '/status-pages', icon: Globe },
                { label: 'Incidents', to: '/incidents', icon: AlertTriangle },
                { label: 'Maintenance', to: '/maintenance', icon: Wrench },
                { label: 'Analytics', to: '/analytics', icon: BarChart3 },
                { label: 'Subscribers', to: '/subscribers', icon: Users },
                { label: 'Alert Channels', to: '/alert-channels', icon: Bell },
                { label: 'Settings', to: '/settings', icon: Settings },
              ].map((item) => (
                <Command.Item
                  key={item.to}
                  value={item.label}
                  onSelect={() => go(item.to)}
                  className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm text-zinc-200 aria-selected:bg-[#18181b] aria-selected:text-zinc-100"
                >
                  <item.icon className="h-4 w-4 text-zinc-400" />
                  <span>{item.label}</span>
                </Command.Item>
              ))}
            </Command.Group>

            {(monitorsData?.monitors.length ?? 0) > 0 && (
              <Command.Group
                heading="Monitors"
                className="mt-1 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-zinc-500"
              >
                {monitorsData?.monitors.slice(0, 12).map((m) => (
                  <Command.Item
                    key={m.id}
                    value={`monitor ${m.name} ${m.url ?? m.host ?? ''}`}
                    onSelect={() => go(`/monitors/${m.id}`)}
                    className="flex cursor-pointer items-center justify-between rounded-md px-2.5 py-2 text-sm text-zinc-200 aria-selected:bg-[#18181b]"
                  >
                    <div className="flex items-center gap-2.5 truncate">
                      <Activity className="h-4 w-4 shrink-0 text-[#05d7a0]" />
                      <span className="truncate">{m.name}</span>
                    </div>
                    <span className="font-mono text-xs text-zinc-500 uppercase">{m.type}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {(pagesData?.statusPages.length ?? 0) > 0 && (
              <Command.Group
                heading="Status Pages"
                className="mt-1 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-zinc-500"
              >
                {pagesData?.statusPages.map((p) => (
                  <Command.Item
                    key={p.id}
                    value={`status page ${p.name} ${p.slug}`}
                    onSelect={() => go(`/status-pages/${p.id}`)}
                    className="flex cursor-pointer items-center justify-between rounded-md px-2.5 py-2 text-sm text-zinc-200 aria-selected:bg-[#18181b]"
                  >
                    <div className="flex items-center gap-2.5 truncate">
                      <Globe className="h-4 w-4 shrink-0 text-zinc-400" />
                      <span className="truncate">{p.name}</span>
                    </div>
                    <span className="font-mono text-xs text-zinc-500">/s/{p.slug}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}
          </Command.List>
        </Command>
      </div>
    </div>
  );
}
