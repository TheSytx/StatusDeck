import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Box,
  Check,
  Cog,
  Copy,
  Eye,
  Plus,
  Server,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { AgentDetail, AgentSummary } from '@statusdeck/shared';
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
import { Spinner } from '@/components/ui/spinner';

export function buildAgentInstallSnippets(
  serverUrl: string,
  token: string,
  intervalSeconds: number,
  agentName: string,
) {
  const safeName = agentName.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'node';

  const dockerRun = [
    `docker run -d --name statusdeck-agent --restart unless-stopped \\`,
    `  --security-opt apparmor=unconfined \\`,
    `  -v /var/run/docker.sock:/var/run/docker.sock:ro \\`,
    `  -v /run/dbus/system_bus_socket:/run/dbus/system_bus_socket:ro \\`,
    `  -e AGENT_URL="${serverUrl}" \\`,
    `  -e AGENT_TOKEN="${token}" \\`,
    `  -e AGENT_INTERVAL="${intervalSeconds}" \\`,
    `  -e AGENT_HOSTNAME="$(hostname)" \\`,
    `  ghcr.io/thesytx/statusdeck-agent:latest`,
  ].join('\n');

  const dockerCompose = [
    `services:`,
    `  statusdeck-agent:`,
    `    image: ghcr.io/thesytx/statusdeck-agent:latest`,
    `    container_name: statusdeck-agent`,
    `    restart: unless-stopped`,
    `    security_opt:`,
    `      - apparmor:unconfined`,
    `    environment:`,
    `      AGENT_URL: "${serverUrl}"`,
    `      AGENT_TOKEN: "${token}"`,
    `      AGENT_INTERVAL: "${intervalSeconds}"`,
    `      AGENT_HOSTNAME: "${safeName}"`,
    `    volumes:`,
    `      - /var/run/docker.sock:/var/run/docker.sock:ro`,
    `      - /run/dbus/system_bus_socket:/run/dbus/system_bus_socket:ro`,
  ].join('\n');

  const nativeCmd = [
    `# Run directly on host (native static Go binary, ~5 MB RAM)`,
    `AGENT_URL="${serverUrl}" \\`,
    `AGENT_TOKEN="${token}" \\`,
    `AGENT_INTERVAL="${intervalSeconds}" \\`,
    `./statusdeck-agent`,
  ].join('\n');

  return { dockerRun, dockerCompose, nativeCmd };
}

export function AgentInstallBlock({
  serverUrl,
  token,
  intervalSeconds,
  agentName,
}: {
  serverUrl: string;
  token: string;
  intervalSeconds: number;
  agentName: string;
}) {
  const [tab, setTab] = useState<'docker' | 'compose' | 'binary'>('docker');
  const [copied, setCopied] = useState(false);

  const snippets = buildAgentInstallSnippets(serverUrl, token, intervalSeconds, agentName);
  const currentText =
    tab === 'docker'
      ? snippets.dockerRun
      : tab === 'compose'
        ? snippets.dockerCompose
        : snippets.nativeCmd;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(currentText);
      setCopied(true);
      notify.success('Install command copied');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      notify.error('Could not copy to clipboard');
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center rounded-md border border-[#222226] bg-[#09090b] p-0.5 text-xs">
          {(
            [
              { key: 'docker', label: 'Docker Run' },
              { key: 'compose', label: 'Docker Compose' },
              { key: 'binary', label: 'Native Binary' },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                tab === item.key
                  ? 'bg-[#18181b] text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <Button type="button" variant="secondary" size="sm" onClick={() => void handleCopy()}>
          {copied ? <Check className="h-3.5 w-3.5 text-[#05d7a0]" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>

      <pre className="overflow-x-auto rounded-lg border border-[#222226] bg-[#09090b] p-3.5 font-mono text-[11px] leading-relaxed text-zinc-200">
        {currentText}
      </pre>

      <p className="text-[11px] text-zinc-500">
        Mounts <code className="text-zinc-400">/var/run/docker.sock:ro</code> for Docker discovery and{' '}
        <code className="text-zinc-400">/run/dbus/system_bus_socket:ro</code> for systemd services.
        Zero open inbound ports required.
      </p>
    </div>
  );
}

function AgentStatusPill({ status }: { status: AgentSummary['status'] }) {
  if (status === 'online') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#05d7a0]/30 bg-[#05d7a0]/10 px-2 py-0.5 text-[11px] font-medium text-[#05d7a0]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#05d7a0]" />
        Online
      </span>
    );
  }
  if (status === 'offline') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#ef4444]/30 bg-[#ef4444]/10 px-2 py-0.5 text-[11px] font-medium text-[#ef4444]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#ef4444]" />
        Offline
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#222226] bg-[#18181b] px-2 py-0.5 text-[11px] font-medium text-zinc-400">
      <span className="h-1.5 w-1.5 rounded-full bg-zinc-500" />
      Pending
    </span>
  );
}

export function AgentsPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [intervalSec, setIntervalSec] = useState('15');
  const [submitting, setSubmitting] = useState(false);
  const [createdAgent, setCreatedAgent] = useState<AgentDetail | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AgentSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['agents'],
    queryFn: () => apiRequest<{ agents: AgentSummary[] }>('/api/agents'),
  });

  const agents = data?.agents ?? [];

  const openCreate = () => {
    setCreatedAgent(null);
    setName('');
    setIntervalSec('15');
    setCreateOpen(true);
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    try {
      const res = await apiRequest<{ agent: AgentDetail }>('/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          heartbeatIntervalSeconds: Math.max(5, Math.min(300, Number(intervalSec) || 15)),
        }),
      });
      await queryClient.invalidateQueries({ queryKey: ['agents'] });
      setCreatedAgent(res.agent);
      notify.success('Agent created — run the install command on your server');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to create agent');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/agents/${deleteTarget.id}`, { method: 'DELETE' });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['agents'] }),
        queryClient.invalidateQueries({ queryKey: ['monitors'] }),
      ]);
      notify.success('Agent removed');
      setDeleteTarget(null);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">Agents</h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            Lightweight remote Go agents (~6 MB RAM) for discovering and monitoring Docker containers and systemd services with zero open ports.
          </p>
        </div>
        {agents.length > 0 && (
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add Agent
          </Button>
        )}
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-14">
          <Spinner className="text-[#05d7a0]" />
        </div>
      ) : agents.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-[#222226] bg-[#111113] px-4 py-14 text-center">
          <Server className="h-8 w-8 text-zinc-600" />
          <h3 className="mt-3 text-sm font-medium text-zinc-200">No agents connected</h3>
          <p className="mt-1 max-w-md text-xs text-zinc-500">
            Deploy a tiny read-only agent on any Linux server to auto-discover Docker containers and systemd services and pick which ones to monitor.
          </p>
          <Button className="mt-4" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add Agent
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {agents.map((agent) => (
            <div
              key={agent.id}
              className="flex flex-col justify-between space-y-4 rounded-lg border border-[#222226] bg-[#111113] p-4 transition-colors hover:border-zinc-700"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link
                      to={`/agents/${agent.id}`}
                      className="block truncate text-sm font-semibold text-zinc-100 hover:text-[#05d7a0]"
                    >
                      {agent.name}
                    </Link>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-zinc-500">
                      <span>{agent.hostname || 'Waiting for first heartbeat...'}</span>
                      {agent.os && agent.arch && (
                        <span>
                          · {agent.os}/{agent.arch}
                        </span>
                      )}
                      {agent.agentVersion && <span>· v{agent.agentVersion}</span>}
                    </div>
                  </div>
                  <AgentStatusPill status={agent.status} />
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                  <span className="inline-flex items-center gap-1.5 rounded border border-[#222226] bg-[#09090b] px-2 py-1 text-zinc-300">
                    <Box className="h-3.5 w-3.5 text-zinc-400" />
                    <span className="font-mono">{agent.dockerCount}</span>
                    <span className="text-zinc-500">Docker</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded border border-[#222226] bg-[#09090b] px-2 py-1 text-zinc-300">
                    <Cog className="h-3.5 w-3.5 text-zinc-400" />
                    <span className="font-mono">{agent.systemdCount}</span>
                    <span className="text-zinc-500">systemd</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded border border-[#222226] bg-[#09090b] px-2 py-1 text-[#05d7a0]">
                    <Eye className="h-3.5 w-3.5" />
                    <span className="font-mono">{agent.watchedCount}</span>
                    <span className="text-zinc-400">watched</span>
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-[#222226] pt-3 text-xs">
                <span className="text-zinc-500">
                  {agent.lastSeenAt ? `Last seen ${formatRelativeTime(agent.lastSeenAt)}` : 'Never connected'}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button variant="secondary" size="sm" asChild>
                    <Link to={`/agents/${agent.id}`}>
                      <Terminal className="h-3.5 w-3.5" />
                      Manage
                    </Link>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Delete agent"
                    onClick={() => setDeleteTarget(agent)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-zinc-500 hover:text-[#ef4444]" />
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add Agent + Instant Install Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{createdAgent ? `Install "${createdAgent.name}"` : 'Add Remote Agent'}</DialogTitle>
            <DialogDescription>
              {createdAgent
                ? 'Run one of the commands below on your target server. Services appear automatically once connected.'
                : 'Register a remote server to discover its Docker containers and systemd services.'}
            </DialogDescription>
          </DialogHeader>

          {createdAgent ? (
            <>
              <DialogBody>
                <AgentInstallBlock
                  serverUrl={createdAgent.serverUrl}
                  token={createdAgent.token}
                  intervalSeconds={createdAgent.heartbeatIntervalSeconds}
                  agentName={createdAgent.name}
                />
              </DialogBody>
              <DialogFooter>
                <Button variant="secondary" onClick={() => setCreateOpen(false)}>
                  Close
                </Button>
                <Button
                  onClick={() => {
                    const targetId = createdAgent.id;
                    setCreateOpen(false);
                    navigate(`/agents/${targetId}`);
                  }}
                >
                  Open Agent
                </Button>
              </DialogFooter>
            </>
          ) : (
            <form onSubmit={handleCreate} className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <DialogBody>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>Agent Name</Label>
                    <Input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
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
                      value={intervalSec}
                      onChange={(e) => setIntervalSec(e.target.value)}
                    />
                  </div>
                </div>
              </DialogBody>
              <DialogFooter>
                <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting}>
                  {submitting ? <Spinner /> : null}
                  Create Agent
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Delete Agent"
        description={`Remove "${deleteTarget?.name}" and its ${deleteTarget?.watchedCount ?? 0} linked agent monitor(s)?`}
        confirmLabel="Delete"
        loading={deleting}
        onConfirm={() => void handleDelete()}
      />
    </div>
  );
}
