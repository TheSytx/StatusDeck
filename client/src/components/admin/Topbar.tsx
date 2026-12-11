import { Fragment } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronRight, Plus, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';

interface TopbarProps {
  monitorsCount: number;
  checkableCount: number;
  statusPagesCount: number;
  checkingAll: boolean;
  onCheckAll: () => void;
  onAddMonitor: () => void;
}

interface CrumbSegment {
  label: string;
  to?: string;
}

interface CrumbMeta {
  section: 'Workspace' | 'Manage';
  segments: CrumbSegment[];
}

const STATUS_PAGE_TAB_LABELS: Record<string, string> = {
  general: 'General',
  design: 'Design & Timeline',
  components: 'Components',
  subscriptions: 'Subscriptions',
  badges: 'Badges & Widget',
};

const SETTINGS_TAB_LABELS: Record<string, string> = {
  general: 'General',
  email: 'Email (SMTP)',
  security: 'Security',
  system: 'Metrics & System',
};

function resolveBreadcrumb(pathname: string): CrumbMeta {
  if (pathname === '/') {
    return { section: 'Workspace', segments: [{ label: 'Dashboard' }] };
  }
  if (pathname === '/monitors') {
    return { section: 'Workspace', segments: [{ label: 'Monitors' }] };
  }
  if (pathname.startsWith('/monitors/')) {
    return {
      section: 'Workspace',
      segments: [{ label: 'Monitors', to: '/monitors' }, { label: 'Monitor Details' }],
    };
  }
  if (pathname === '/agents') {
    return { section: 'Workspace', segments: [{ label: 'Agents' }] };
  }
  if (pathname.startsWith('/agents/')) {
    return {
      section: 'Workspace',
      segments: [{ label: 'Agents', to: '/agents' }, { label: 'Agent Details' }],
    };
  }
  if (pathname === '/status-pages') {
    return { section: 'Workspace', segments: [{ label: 'Status Pages' }] };
  }
  if (pathname.startsWith('/status-pages/')) {
    const parts = pathname.split('/').filter(Boolean); // ['status-pages', id, tab?, subtab?]
    const id = parts[1];
    const tabKey = parts[2] || 'general';
    const tabLabel = STATUS_PAGE_TAB_LABELS[tabKey];
    const segments: CrumbSegment[] = [
      { label: 'Status Pages', to: '/status-pages' },
      { label: 'Configure Page', to: id ? `/status-pages/${id}/general` : undefined },
    ];
    if (tabLabel) {
      segments.push({ label: tabLabel });
    }
    return { section: 'Workspace', segments };
  }
  if (pathname === '/incidents') {
    return { section: 'Workspace', segments: [{ label: 'Incidents' }] };
  }
  if (pathname === '/maintenance') {
    return { section: 'Workspace', segments: [{ label: 'Maintenance' }] };
  }
  if (pathname === '/analytics') {
    return { section: 'Workspace', segments: [{ label: 'Analytics' }] };
  }
  if (pathname === '/subscribers') {
    return { section: 'Manage', segments: [{ label: 'Subscribers' }] };
  }
  if (pathname === '/alert-channels') {
    return { section: 'Manage', segments: [{ label: 'Alert Channels' }] };
  }
  if (pathname === '/settings' || pathname.startsWith('/settings/')) {
    const parts = pathname.split('/').filter(Boolean); // ['settings', tab?]
    const tabKey = parts[1] || 'general';
    const tabLabel = SETTINGS_TAB_LABELS[tabKey];
    const segments: CrumbSegment[] = [{ label: 'Settings', to: '/settings/general' }];
    if (tabLabel) {
      segments.push({ label: tabLabel });
    }
    return { section: 'Manage', segments };
  }
  return { section: 'Workspace', segments: [{ label: 'Overview' }] };
}

export function Topbar({
  monitorsCount,
  checkableCount,
  statusPagesCount,
  checkingAll,
  onCheckAll,
  onAddMonitor,
}: TopbarProps) {
  const location = useLocation();
  const crumb = resolveBreadcrumb(location.pathname);

  const isDashboard = location.pathname === '/';
  const isMonitors = location.pathname === '/monitors';
  const isAgents = location.pathname.startsWith('/agents');
  const isStatusPages = location.pathname.startsWith('/status-pages');
  const isAlertChannels = location.pathname === '/alert-channels';
  const isSettings = location.pathname.startsWith('/settings');
  const isIncidents = location.pathname === '/incidents';
  const isMaintenance = location.pathname === '/maintenance';

  const hasMonitors = monitorsCount > 0;
  const canCheckAll = hasMonitors && checkableCount > 0;

  // Screens that already render a primary emerald CTA inside the page body
  const pageHasBodyPrimaryCta =
    (isDashboard && !hasMonitors) ||
    (isMonitors && !hasMonitors) ||
    isAgents ||
    isStatusPages ||
    isAlertChannels ||
    isSettings ||
    (isIncidents && statusPagesCount > 0) ||
    (isMaintenance && statusPagesCount > 0);

  // Follow ShieldDeck pattern: (+ Add Monitor, Check All)
  // Never stack two bright emerald primary buttons on the same screen.
  const addMonitorIsPrimary = !hasMonitors && !pageHasBodyPrimaryCta;
  const checkAllIsPrimary = canCheckAll && !pageHasBodyPrimaryCta;

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between border-b border-[#222226] bg-[#09090b] px-6">
      {/* Dynamic Breadcrumb */}
      <div className="flex min-w-0 items-center gap-2 text-xs">
        <Link
          to={crumb.section === 'Manage' ? '/settings/general' : '/'}
          className="font-medium text-zinc-500 transition-colors hover:text-zinc-200"
        >
          {crumb.section}
        </Link>
        {crumb.segments.map((seg, idx) => {
          const isLast = idx === crumb.segments.length - 1;
          return (
            <Fragment key={`${seg.label}-${idx}`}>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-600" />
              {!isLast && seg.to ? (
                <Link
                  to={seg.to}
                  className="font-medium text-zinc-500 transition-colors hover:text-zinc-200"
                >
                  {seg.label}
                </Link>
              ) : (
                <span className="truncate font-semibold text-zinc-100">{seg.label}</span>
              )}
            </Fragment>
          );
        })}
      </div>

      {/* Consistent Global Actions: + Add Monitor & Check All */}
      <div className="flex shrink-0 items-center gap-2.5">
        <Button
          variant={addMonitorIsPrimary ? 'primary' : 'secondary'}
          onClick={onAddMonitor}
          className={
            addMonitorIsPrimary
              ? 'h-9'
              : 'h-9 bg-[#18181b] border-[#222226] text-zinc-200 hover:bg-[#222226] hover:text-zinc-50'
          }
        >
          <Plus className="h-3.5 w-3.5 shrink-0" />
          Add Monitor
        </Button>

        <Button
          variant={checkAllIsPrimary ? 'primary' : 'secondary'}
          disabled={!canCheckAll || checkingAll}
          onClick={onCheckAll}
          title={
            !hasMonitors
              ? 'Add a monitor first to enable checks'
              : !canCheckAll
                ? 'No active monitors to check'
                : 'Run an immediate check across all active monitors'
          }
          className={
            !canCheckAll
              ? 'h-9 bg-[#18181b] text-[#71717a] border-[#222226]'
              : 'h-9'
          }
        >
          {checkingAll ? (
            <Spinner />
          ) : (
            <RefreshCw className="h-3.5 w-3.5 shrink-0" />
          )}
          Check All
        </Button>
      </div>
    </header>
  );
}
