import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowUpDown,
  Box,
  Cog,
  ExternalLink,
  KeyRound,
  Pencil,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
} from 'lucide-react';
import type {
  AgentDetail,
  AgentServiceKind,
  AgentWatchedMonitor,
  DiscoveredDockerContainer,
  DiscoveredSystemdService,
} from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';
import { formatRelativeTime } from '@/lib/format';
import { notify } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { AgentInstallBlock } from './AgentsPage';

function dockerStateBadge(c: DiscoveredDockerContainer) {
  const st = c.state.toLowerCase();
  if (st === 'running') {
    if (c.health === 'unhealthy') {
      return {
        label: 'unhealthy',
        cls: 'border-amber-500/30 bg-amber-500/10 text-amber-400',
      };
    }
    return {
      label: c.health === 'healthy' ? 'running · healthy' : 'running',
      cls: 'border-[#05d7a0]/30 bg-[#05d7a0]/10 text-[#05d7a0]',
    };
  }
  if (st === 'restarting') {
    return { label: 'restarting', cls: 'border-amber-500/30 bg-amber-500/10 text-amber-400' };
  }
  return {
    label: st || 'stopped',
    cls: 'border-[#ef4444]/30 bg-[#ef4444]/10 text-[#ef4444]',
  };
}

function formatDockerImage(image: string): string {
  if (image.startsWith('sha256:') && image.length > 19) {
    return image.slice(0, 19);
  }
  return image;
}

function systemdStateBadge(s: DiscoveredSystemdService) {
  const active = s.activeState.toLowerCase();
  const sub = s.subState.toLowerCase();
  const suffix = sub && sub !== active ? ` (${sub})` : '';
  if (active === 'active') {
    return {
      label: `active${suffix}`,
      cls: 'border-[#05d7a0]/30 bg-[#05d7a0]/10 text-[#05d7a0]',
    };
  }
  if (active === 'reloading' || active === 'activating') {
    return {
      label: `${active}${suffix}`,
      cls: 'border-amber-500/30 bg-amber-500/10 text-amber-400',
    };
  }
  if (active === 'failed') {
    return {
      label: `failed${suffix}`,
      cls: 'border-[#ef4444]/30 bg-[#ef4444]/10 text-[#ef4444]',
    };
  }
  return {
    label: `${active || 'inactive'}${suffix}`,
    cls: 'border-[#222226] bg-[#18181b] text-zinc-400',
  };
}

type AgentSortMode = 'priority' | 'name_asc' | 'name_desc' | 'state' | 'watched_first';
type DockerStateFilter = 'all' | 'running' | 'healthy' | 'unhealthy_exited' | 'stopped';
type SystemdStateFilter = 'all' | 'running' | 'failed' | 'exited' | 'inactive';

function dockerStateRank(c: DiscoveredDockerContainer): number {
  const st = c.state.toLowerCase();
  if (st === 'missing' || st === 'exited' || st === 'dead' || c.health === 'unhealthy') return 1;
  if (st === 'restarting') return 2;
  if (st === 'running') return 3;
  return 4;
}

function systemdStateRank(s: DiscoveredSystemdService): number {
  const active = s.activeState.toLowerCase();
  const sub = s.subState.toLowerCase();
  if (active === 'failed' || active === 'missing') return 1;
  if (active === 'active' && sub === 'running') return 2;
  if (active === 'reloading' || active === 'activating') return 3;
  if (active === 'active') return 4;
  return 5;
}

function matchesDockerState(c: DiscoveredDockerContainer, filter: DockerStateFilter): boolean {
  const st = c.state.toLowerCase();
  const health = (c.health || '').toLowerCase();
  switch (filter) {
    case 'running':
      return st === 'running';
    case 'healthy':
      return st === 'running' && health === 'healthy';
    case 'unhealthy_exited':
      return health === 'unhealthy' || st === 'exited' || st === 'dead' || st === 'missing' || st === 'restarting';
    case 'stopped':
      return st !== 'running' && st !== 'restarting';
    case 'all':
    default:
      return true;
  }
}

function matchesSystemdState(s: DiscoveredSystemdService, filter: SystemdStateFilter): boolean {
  const active = s.activeState.toLowerCase();
  const sub = s.subState.toLowerCase();
  switch (filter) {
    case 'running':
      return active === 'active' && sub === 'running';
    case 'failed':
      return active === 'failed' || active === 'missing';
    case 'exited':
      return active === 'active' && sub === 'exited';
    case 'inactive':
      return active === 'inactive' || sub === 'dead';
    case 'all':
    default:
      return true;
  }
}

export function AgentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<AgentServiceKind>('docker');
  const [search, setSearch] = useState('');
  const [dockerStateFilter, setDockerStateFilter] = useState<DockerStateFilter>('all');
  const [systemdStateFilter, setSystemdStateFilter] = useState<SystemdStateFilter>('all');
  const [watchedOnly, setWatchedOnly] = useState(false);
  const [sortBy, setSortBy] = useState<AgentSortMode>('priority');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [installOpen, setInstallOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editIntervalSec, setEditIntervalSec] = useState('15');
  const [savingEdit, setSavingEdit] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['agent', id],
    queryFn: () => apiRequest<{ agent: AgentDetail }>(`/api/agents/${id}`),
    enabled: Boolean(id),
    refetchInterval: 15_000,
  });

  const agent = data?.agent;

  const watchedMap = useMemo(() => {
    const map = new Map<string, AgentWatchedMonitor>();
    for (const w of agent?.watched ?? []) {
      map.set(`${w.kind}:${w.serviceName}`, w);
    }
    return map;
  }, [agent?.watched]);

  const dockerRows = useMemo(() => {
    const discovered = agent?.discovered.docker ?? [];
    const seen = new Set(discovered.map((c) => c.name));
    const missingWatched = (agent?.watched ?? [])
      .filter((w) => w.kind === 'docker' && !seen.has(w.serviceName))
      .map<DiscoveredDockerContainer>((w) => ({
        name: w.serviceName,
        id: '',
        image: 'Not present in latest agent report',
        state: 'missing',
        statusText: w.lastError || 'Not found',
      }));

    const combined = [...discovered, ...missingWatched];
    const q = search.trim().toLowerCase();
    return combined
      .filter((c) => {
        const watched = watchedMap.has(`docker:${c.name}`);
        if (watchedOnly && !watched) return false;
        if (!matchesDockerState(c, dockerStateFilter)) return false;
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          c.image.toLowerCase().includes(q) ||
          c.state.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const wa = watchedMap.has(`docker:${a.name}`);
        const wb = watchedMap.has(`docker:${b.name}`);
        if (sortBy === 'name_asc') return a.name.localeCompare(b.name);
        if (sortBy === 'name_desc') return b.name.localeCompare(a.name);
        if (sortBy === 'watched_first') {
          if (wa !== wb) return wa ? -1 : 1;
          return a.name.localeCompare(b.name);
        }
        if (sortBy === 'state') {
          const ra = dockerStateRank(a);
          const rb = dockerStateRank(b);
          if (ra !== rb) return ra - rb;
          return a.name.localeCompare(b.name);
        }
        // 'priority': Watched -> Failed/Unhealthy -> Running -> Others
        const pa = wa ? 0 : dockerStateRank(a);
        const pb = wb ? 0 : dockerStateRank(b);
        if (pa !== pb) return pa - pb;
        return a.name.localeCompare(b.name);
      });
  }, [agent, search, watchedOnly, dockerStateFilter, sortBy, watchedMap]);

  const systemdRows = useMemo(() => {
    const discovered = agent?.discovered.systemd ?? [];
    const seen = new Set(discovered.map((s) => s.name));
    const missingWatched = (agent?.watched ?? [])
      .filter((w) => w.kind === 'systemd' && !seen.has(w.serviceName))
      .map<DiscoveredSystemdService>((w) => ({
        name: w.serviceName,
        activeState: 'missing',
        subState: 'not-found',
        description: w.lastError || 'Not present in latest agent report',
      }));

    const combined = [...discovered, ...missingWatched];
    const q = search.trim().toLowerCase();
    return combined
      .filter((s) => {
        const watched = watchedMap.has(`systemd:${s.name}`);
        if (watchedOnly && !watched) return false;
        if (!matchesSystemdState(s, systemdStateFilter)) return false;
        if (!q) return true;
        return (
          s.name.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q) ||
          s.activeState.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const wa = watchedMap.has(`systemd:${a.name}`);
        const wb = watchedMap.has(`systemd:${b.name}`);
        if (sortBy === 'name_asc') return a.name.localeCompare(b.name);
        if (sortBy === 'name_desc') return b.name.localeCompare(a.name);
        if (sortBy === 'watched_first') {
          if (wa !== wb) return wa ? -1 : 1;
          return a.name.localeCompare(b.name);
        }
        if (sortBy === 'state') {
          const ra = systemdStateRank(a);
          const rb = systemdStateRank(b);
          if (ra !== rb) return ra - rb;
          return a.name.localeCompare(b.name);
        }
        // 'priority': Watched -> Failed -> Running -> Others
        const pa = wa ? 0 : systemdStateRank(a);
        const pb = wb ? 0 : systemdStateRank(b);
        if (pa !== pb) return pa - pb;
        return a.name.localeCompare(b.name);
      });
  }, [agent, search, watchedOnly, systemdStateFilter, sortBy, watchedMap]);

  const openEdit = () => {
    if (!agent) return;
    setEditName(agent.name);
    setEditIntervalSec(String(agent.heartbeatIntervalSeconds || 15));
    setEditOpen(true);
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!agent || !editName.trim()) return;
    setSavingEdit(true);
    try {
      await apiRequest(`/api/agents/${agent.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          heartbeatIntervalSeconds: Math.max(5, Math.min(300, Number(editIntervalSec) || 15)),
        }),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['agent', agent.id] }),
        queryClient.invalidateQueries({ queryKey: ['agents'] }),
      ]);
      notify.success('Agent updated');
      setEditOpen(false);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to update agent');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleWatch = async (kind: AgentServiceKind, serviceName: string) => {
    if (!agent) return;
    const key = `${kind}:${serviceName}`;
    const existing = watchedMap.get(key);
    setBusyKey(key);
    try {
      if (existing) {
        await apiRequest(`/api/agents/${agent.id}/watch/${existing.monitorId}`, {
          method: 'DELETE',
        });
        notify.success(`Stopped monitoring ${serviceName}`);
      } else {
        await apiRequest(`/api/agents/${agent.id}/watch`, {
          method: 'POST',
          body: JSON.stringify({ kind, serviceName }),
        });
        notify.success(`Now monitoring ${serviceName}`);
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['agent', agent.id] }),
        queryClient.invalidateQueries({ queryKey: ['agents'] }),
        queryClient.invalidateQueries({ queryKey: ['monitors'] }),
      ]);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to update watch status');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRotateToken = async () => {
    if (!agent) return;
    setRotating(true);
    try {
      await apiRequest(`/api/agents/${agent.id}/rotate-token`, { method: 'POST' });
      await queryClient.invalidateQueries({ queryKey: ['agent', agent.id] });
      notify.success('Agent token rotated — update AGENT_TOKEN on your server');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to rotate token');
    } finally {
      setRotating(false);
    }
  };

  const handleDelete = async () => {
    if (!agent) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/agents/${agent.id}`, { method: 'DELETE' });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['agents'] }),
        queryClient.invalidateQueries({ queryKey: ['monitors'] }),
      ]);
      notify.success('Agent deleted');
      navigate('/agents', { replace: true });
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-16">
        <Spinner className="text-[#05d7a0]" />
      </div>
    );
  }

  if (isError || !agent) {
    return (
      <div className="space-y-4">
        <Link
          to="/agents"
          className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Agents
        </Link>
        <div className="rounded-lg border border-[#222226] bg-[#111113] p-8 text-center text-sm text-zinc-400">
          Agent not found.
        </div>
      </div>
    );
  }

  const dockerWatchedCount = agent.watched.filter((w) => w.kind === 'docker').length;
  const systemdWatchedCount = agent.watched.filter((w) => w.kind === 'systemd').length;
  const dockerRunningCount = agent.discovered.docker.filter(
    (c) => c.state.toLowerCase() === 'running',
  ).length;
  const dockerProblemCount = agent.discovered.docker.filter((c) =>
    matchesDockerState(c, 'unhealthy_exited'),
  ).length;
  const systemdRunningCount = agent.discovered.systemd.filter((s) =>
    matchesSystemdState(s, 'running'),
  ).length;
  const systemdFailedCount = agent.discovered.systemd.filter((s) =>
    matchesSystemdState(s, 'failed'),
  ).length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <Link
            to="/agents"
            className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-200"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Agents
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-zinc-100">{agent.name}</h1>
            {agent.status === 'online' ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#05d7a0]/30 bg-[#05d7a0]/10 px-2 py-0.5 text-[11px] font-medium text-[#05d7a0]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#05d7a0]" />
                Online
              </span>
            ) : agent.status === 'offline' ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#ef4444]/30 bg-[#ef4444]/10 px-2 py-0.5 text-[11px] font-medium text-[#ef4444]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#ef4444]" />
                Offline
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#222226] bg-[#18181b] px-2 py-0.5 text-[11px] font-medium text-zinc-400">
                <span className="h-1.5 w-1.5 rounded-full bg-zinc-500" />
                Waiting for connection
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-zinc-500">
            <span>{agent.hostname || 'No hostname yet'}</span>
            {agent.os && agent.arch && (
              <span>
                · {agent.os}/{agent.arch}
              </span>
            )}
            {agent.agentVersion && <span>· v{agent.agentVersion}</span>}
            <span>· interval {agent.heartbeatIntervalSeconds}s</span>
            {agent.lastSeenAt && (
              <span>
                · last seen {formatRelativeTime(agent.lastSeenAt).replace(/^Just now$/, 'just now')}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={openEdit}>
            <Pencil className="h-3.5 w-3.5" />
            Edit
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setInstallOpen(true)}>
            <Terminal className="h-3.5 w-3.5" />
            Commands / Token
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-zinc-400 hover:text-[#ef4444]"
            onClick={() => setDeleteOpen(true)}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </Button>
        </div>
      </div>

      {/* Inline Setup Card when agent has never connected yet */}
      {agent.status === 'pending' && (
        <div className="space-y-3 rounded-lg border border-[#222226] bg-[#111113] p-5">
          <div className="flex items-center gap-2 text-sm font-medium text-zinc-100">
            <Spinner className="text-[#05d7a0]" />
            <span>Waiting for agent heartbeat...</span>
          </div>
          <p className="text-xs text-zinc-400">
            Run one of these commands on your server. As soon as the agent connects, discovered Docker containers and systemd services will appear below automatically.
          </p>
          <AgentInstallBlock
            serverUrl={agent.serverUrl}
            token={agent.token}
            intervalSeconds={agent.heartbeatIntervalSeconds}
            agentName={agent.name}
          />
        </div>
      )}

      {/* Discovery Explorer */}
      {agent.status !== 'pending' && (
        <div className="space-y-3.5">
          {/* Row 1: Service Tabs + Clickable Compact Status Summary Pills */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center rounded-lg border border-[#222226] bg-[#111113] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setTab('docker')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors ${
                  tab === 'docker'
                    ? 'bg-[#18181b] text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Box className="h-3.5 w-3.5" />
                Docker Containers
                <span className="rounded bg-[#09090b] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                  {agent.discovered.docker.length}
                </span>
                {dockerWatchedCount > 0 && (
                  <span className="font-mono text-[10px] text-[#05d7a0]">
                    ({dockerWatchedCount})
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setTab('systemd')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors ${
                  tab === 'systemd'
                    ? 'bg-[#18181b] text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Cog className="h-3.5 w-3.5" />
                systemd Services
                <span className="rounded bg-[#09090b] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                  {agent.discovered.systemd.length}
                </span>
                {systemdWatchedCount > 0 && (
                  <span className="font-mono text-[10px] text-[#05d7a0]">
                    ({systemdWatchedCount})
                  </span>
                )}
              </button>
            </div>

            {/* Clickable Status Summary Counters (ShieldDeck-style) */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {tab === 'docker' ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setDockerStateFilter((prev) => (prev === 'running' ? 'all' : 'running'))
                    }
                    className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-medium transition-colors ${
                      dockerStateFilter === 'running'
                        ? 'border-[#05d7a0]/50 bg-[#05d7a0]/15 text-[#05d7a0]'
                        : 'border-[#222226] bg-[#111113] text-zinc-300 hover:border-[#2e2e34] hover:text-zinc-100'
                    }`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-[#05d7a0]" />
                    <span>Running</span>
                    <span className="font-mono text-zinc-400">{dockerRunningCount}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDockerStateFilter((prev) =>
                        prev === 'unhealthy_exited' ? 'all' : 'unhealthy_exited',
                      )
                    }
                    className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-medium transition-colors ${
                      dockerStateFilter === 'unhealthy_exited'
                        ? 'border-[#ef4444]/50 bg-[#ef4444]/15 text-[#ef4444]'
                        : dockerProblemCount > 0
                          ? 'border-[#222226] bg-[#111113] text-zinc-300 hover:border-[#2e2e34] hover:text-zinc-100'
                          : 'border-[#222226] bg-[#111113] text-zinc-500 hover:border-[#2e2e34]'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        dockerProblemCount > 0 ? 'bg-[#ef4444]' : 'bg-zinc-600'
                      }`}
                    />
                    <span>Unhealthy / Exited</span>
                    <span className="font-mono text-zinc-400">{dockerProblemCount}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setWatchedOnly((v) => !v)}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-medium transition-colors ${
                      watchedOnly
                        ? 'border-[#05d7a0]/50 bg-[#05d7a0]/15 text-[#05d7a0]'
                        : dockerWatchedCount > 0
                          ? 'border-[#222226] bg-[#111113] text-zinc-300 hover:border-[#2e2e34] hover:text-zinc-100'
                          : 'border-[#222226] bg-[#111113] text-zinc-500 hover:border-[#2e2e34]'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        dockerWatchedCount > 0 ? 'bg-[#05d7a0]' : 'bg-zinc-600'
                      }`}
                    />
                    <span>Watched</span>
                    <span className="font-mono text-zinc-400">{dockerWatchedCount}</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setSystemdStateFilter((prev) => (prev === 'running' ? 'all' : 'running'))
                    }
                    className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-medium transition-colors ${
                      systemdStateFilter === 'running'
                        ? 'border-[#05d7a0]/50 bg-[#05d7a0]/15 text-[#05d7a0]'
                        : 'border-[#222226] bg-[#111113] text-zinc-300 hover:border-[#2e2e34] hover:text-zinc-100'
                    }`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-[#05d7a0]" />
                    <span>Running</span>
                    <span className="font-mono text-zinc-400">{systemdRunningCount}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSystemdStateFilter((prev) => (prev === 'failed' ? 'all' : 'failed'))
                    }
                    className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-medium transition-colors ${
                      systemdStateFilter === 'failed'
                        ? 'border-[#ef4444]/50 bg-[#ef4444]/15 text-[#ef4444]'
                        : systemdFailedCount > 0
                          ? 'border-[#222226] bg-[#111113] text-zinc-300 hover:border-[#2e2e34] hover:text-zinc-100'
                          : 'border-[#222226] bg-[#111113] text-zinc-500 hover:border-[#2e2e34]'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        systemdFailedCount > 0 ? 'bg-[#ef4444]' : 'bg-zinc-600'
                      }`}
                    />
                    <span>Failed</span>
                    <span className="font-mono text-zinc-400">{systemdFailedCount}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setWatchedOnly((v) => !v)}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-medium transition-colors ${
                      watchedOnly
                        ? 'border-[#05d7a0]/50 bg-[#05d7a0]/15 text-[#05d7a0]'
                        : systemdWatchedCount > 0
                          ? 'border-[#222226] bg-[#111113] text-zinc-300 hover:border-[#2e2e34] hover:text-zinc-100'
                          : 'border-[#222226] bg-[#111113] text-zinc-500 hover:border-[#2e2e34]'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        systemdWatchedCount > 0 ? 'bg-[#05d7a0]' : 'bg-zinc-600'
                      }`}
                    />
                    <span>Watched</span>
                    <span className="font-mono text-zinc-400">{systemdWatchedCount}</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Row 2: ShieldDeck-style Single-Line Unified h-9 Filter & Sort Toolbar */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={tab === 'docker' ? 'Filter containers...' : 'Filter systemd services...'}
                className="h-9 pl-9 text-xs"
              />
            </div>

            {tab === 'docker' ? (
              <div className="w-44">
                <Select
                  value={dockerStateFilter}
                  onValueChange={(v) => setDockerStateFilter(v as DockerStateFilter)}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="All States" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All States</SelectItem>
                    <SelectItem value="running">Running</SelectItem>
                    <SelectItem value="healthy">Healthy</SelectItem>
                    <SelectItem value="unhealthy_exited">Unhealthy / Failed</SelectItem>
                    <SelectItem value="stopped">Stopped / Exited</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <div className="w-44">
                <Select
                  value={systemdStateFilter}
                  onValueChange={(v) => setSystemdStateFilter(v as SystemdStateFilter)}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="All States" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All States</SelectItem>
                    <SelectItem value="running">Active (Running)</SelectItem>
                    <SelectItem value="failed">Failed</SelectItem>
                    <SelectItem value="exited">Active (Exited)</SelectItem>
                    <SelectItem value="inactive">Inactive / Dead</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            <label className="inline-flex h-9 cursor-pointer select-none items-center gap-2 rounded-md border border-[#222226] bg-[#111113] px-3 text-xs text-zinc-200 transition-colors hover:border-[#2e2e34]">
              <Switch checked={watchedOnly} onCheckedChange={setWatchedOnly} />
              <span>Watched only</span>
            </label>

            <div className="w-48">
              <Select value={sortBy} onValueChange={(v) => setSortBy(v as AgentSortMode)}>
                <SelectTrigger className="gap-2">
                  <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                    <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                    <SelectValue />
                  </span>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="priority">Sort: Priority</SelectItem>
                  <SelectItem value="name_asc">Sort: Name (A–Z)</SelectItem>
                  <SelectItem value="name_desc">Sort: Name (Z–A)</SelectItem>
                  <SelectItem value="state">Sort: State</SelectItem>
                  <SelectItem value="watched_first">Sort: Watched First</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Docker Table */}
          {tab === 'docker' && (
            <div className="overflow-hidden rounded-lg border border-[#222226] bg-[#111113]">
              {!agent.dockerAvailable && dockerRows.length === 0 ? (
                <div className="p-8 text-center text-xs text-zinc-500">
                  Docker socket was not detected on this agent. Mount{' '}
                  <code className="text-zinc-300">/var/run/docker.sock:ro</code> to discover containers.
                </div>
              ) : dockerRows.length === 0 ? (
                <div className="p-8 text-center text-xs text-zinc-500">
                  No Docker containers match your filter.
                </div>
              ) : (
                <div className="divide-y divide-[#222226]">
                  {dockerRows.map((c) => {
                    const key = `docker:${c.name}`;
                    const watched = watchedMap.get(key);
                    const badge = dockerStateBadge(c);
                    return (
                      <div
                        key={key}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[#18181b]/70"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-mono text-xs font-semibold text-zinc-100">
                              {c.name}
                            </span>
                            <span
                              className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 truncate text-[11px] text-zinc-500">
                            <span className="truncate font-mono" title={c.image}>
                              {formatDockerImage(c.image)}
                            </span>
                            {c.statusText && <span>· {c.statusText}</span>}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-3">
                          {watched && (
                            <Link
                              to={`/monitors/${watched.monitorId}`}
                              className="inline-flex items-center gap-1 text-xs text-[#05d7a0] hover:underline"
                            >
                              Monitor
                              <ExternalLink className="h-3 w-3" />
                            </Link>
                          )}
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] text-zinc-400">
                              {watched ? 'Watching' : 'Monitor'}
                            </span>
                            <Switch
                              checked={Boolean(watched)}
                              disabled={busyKey === key}
                              onCheckedChange={() => void handleToggleWatch('docker', c.name)}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* systemd Table */}
          {tab === 'systemd' && (
            <div className="overflow-hidden rounded-lg border border-[#222226] bg-[#111113]">
              {!agent.systemdAvailable && systemdRows.length === 0 ? (
                <div className="p-8 text-center text-xs text-zinc-500">
                  systemd was not detected on this agent. Mount{' '}
                  <code className="text-zinc-300">/run/dbus/system_bus_socket:ro</code> to discover host systemd services.
                </div>
              ) : systemdRows.length === 0 ? (
                <div className="p-8 text-center text-xs text-zinc-500">
                  No systemd services match your filter.
                </div>
              ) : (
                <div className="divide-y divide-[#222226]">
                  {systemdRows.map((s) => {
                    const key = `systemd:${s.name}`;
                    const watched = watchedMap.get(key);
                    const badge = systemdStateBadge(s);
                    return (
                      <div
                        key={key}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[#18181b]/70"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-mono text-xs font-semibold text-zinc-100">
                              {s.name}
                            </span>
                            <span
                              className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                          </div>
                          {s.description && (
                            <div className="mt-0.5 truncate text-[11px] text-zinc-500">
                              {s.description}
                            </div>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-3">
                          {watched && (
                            <Link
                              to={`/monitors/${watched.monitorId}`}
                              className="inline-flex items-center gap-1 text-xs text-[#05d7a0] hover:underline"
                            >
                              Monitor
                              <ExternalLink className="h-3 w-3" />
                            </Link>
                          )}
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] text-zinc-400">
                              {watched ? 'Watching' : 'Monitor'}
                            </span>
                            <Switch
                              checked={Boolean(watched)}
                              disabled={busyKey === key}
                              onCheckedChange={() => void handleToggleWatch('systemd', s.name)}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Install / Update / Uninstall / Rotate Token Modal */}
      <Dialog open={installOpen} onOpenChange={setInstallOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Commands & Token — {agent.name}</DialogTitle>
            <DialogDescription>
              Install, update, or uninstall the StatusDeck Agent on this host. Rotating the token immediately invalidates the previous token.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <AgentInstallBlock
              serverUrl={agent.serverUrl}
              token={agent.token}
              intervalSeconds={agent.heartbeatIntervalSeconds}
              agentName={agent.name}
              defaultIncludeSystemd={agent.systemdAvailable}
            />
            <div className="flex items-center justify-between rounded-lg border border-[#222226] bg-[#09090b] px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2 text-zinc-400">
                <KeyRound className="h-3.5 w-3.5" />
                <span>Need to revoke the current agent token?</span>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={rotating}
                onClick={() => void handleRotateToken()}
              >
                {rotating ? <Spinner /> : <RefreshCw className="h-3.5 w-3.5" />}
                Rotate Token
              </Button>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button onClick={() => setInstallOpen(false)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Agent Modal */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Agent</DialogTitle>
            <DialogDescription>
              Update the display name or expected heartbeat interval for this agent.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveEdit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <DialogBody>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label>Agent Name</Label>
                  <Input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    placeholder="vps-eu-1"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Heartbeat Interval (seconds)</Label>
                  <Input
                    type="number"
                    min={5}
                    max={300}
                    value={editIntervalSec}
                    onChange={(e) => setEditIntervalSec(e.target.value)}
                  />
                  <p className="text-[11px] text-zinc-500">
                    Controls the offline watchdog threshold and generated install commands. Update <code className="text-zinc-400">AGENT_INTERVAL</code> on the host to match.
                  </p>
                </div>
              </div>
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setEditOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={savingEdit}>
                {savingEdit ? <Spinner /> : null}
                Save Changes
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete Agent"
        description={`Delete "${agent.name}" and its ${agent.watched.length} linked agent monitor(s)?`}
        confirmLabel="Delete"
        loading={deleting}
        onConfirm={() => void handleDelete()}
      />
    </div>
  );
}
