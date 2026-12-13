import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import type {
  DnsRecordType,
  HttpMethod,
  MonitorGroup,
  MonitorSummary,
  MonitorType,
} from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';
import { notify } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormToggleField } from '@/components/ui/form-toggle';
import { Input, Label, Textarea } from '@/components/ui/input';
import { MultiSelectDropdown, type MultiSelectOption } from '@/components/ui/multi-select';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';

interface MonitorFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editMonitor?: MonitorSummary | null;
}

const DEFAULT_PORTS: Partial<Record<MonitorType, string>> = {
  tcp: '443',
  postgres: '5432',
  mysql: '3306',
  redis: '6379',
  mongodb: '27017',
  mssql: '1433',
  mqtt: '1883',
  grpc: '50051',
};

const DB_TYPES: MonitorType[] = ['postgres', 'mysql', 'redis', 'mongodb', 'mssql'];

export function MonitorFormDialog({
  open,
  onOpenChange,
  editMonitor,
}: MonitorFormDialogProps) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [groupId, setGroupId] = useState<string>('none');
  const [type, setType] = useState<MonitorType>('http');
  const [url, setUrl] = useState('');
  const [method, setMethod] = useState<HttpMethod>('GET');
  const [expectedStatusCodes, setExpectedStatusCodes] = useState('200-299');
  const [keyword, setKeyword] = useState('');
  const [jsonPath, setJsonPath] = useState('');
  const [jsonExpectedValue, setJsonExpectedValue] = useState('');
  const [headers, setHeaders] = useState<Array<{ key: string; value: string }>>([]);
  const [body, setBody] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('443');
  const [dnsRecordType, setDnsRecordType] = useState<DnsRecordType>('A');
  const [dnsExpectedValue, setDnsExpectedValue] = useState('');
  const [tlsExpiryWarnDays, setTlsExpiryWarnDays] = useState('14');
  const [pushGraceSeconds, setPushGraceSeconds] = useState('60');

  // Extended protocol config state
  const [packetCount, setPacketCount] = useState('1');
  const [dockerHost, setDockerHost] = useState('/var/run/docker.sock');
  const [containerName, setContainerName] = useState('');
  const [connectionString, setConnectionString] = useState('');
  const [database, setDatabase] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [query, setQuery] = useState('');
  const [useTls, setUseTls] = useState(false);
  const [insecure, setInsecure] = useState(false);
  const [mqttTopic, setMqttTopic] = useState('');
  const [mqttSuccessMessage, setMqttSuccessMessage] = useState('');
  const [grpcServiceName, setGrpcServiceName] = useState('');

  const [intervalSeconds, setIntervalSeconds] = useState('60');
  const [timeoutMs, setTimeoutMs] = useState('10000');
  const [retryCount, setRetryCount] = useState('3');
  const [retryIntervalSeconds, setRetryIntervalSeconds] = useState('10');
  const [degradedThresholdMs, setDegradedThresholdMs] = useState('');
  const [autoIncident, setAutoIncident] = useState(true);
  const [selectedChannels, setSelectedChannels] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const { data: channelsData } = useQuery({
    queryKey: ['alert-channels'],
    queryFn: () =>
      apiRequest<{ alertChannels: Array<{ id: string; name: string; type: string }> }>(
        '/api/alert-channels',
      ),
    enabled: open,
  });

  const { data: groupsData } = useQuery({
    queryKey: ['monitor-groups'],
    queryFn: () => apiRequest<{ groups: MonitorGroup[] }>('/api/monitor-groups'),
    enabled: open,
  });

  const monitorGroups = groupsData?.groups ?? [];

  useEffect(() => {
    if (!open) return;
    if (editMonitor) {
      const cfg = editMonitor.config ?? null;
      setName(editMonitor.name);
      setGroupId(editMonitor.groupId ?? 'none');
      setType(editMonitor.type);
      setUrl(editMonitor.url ?? '');
      setMethod(editMonitor.method ?? 'GET');
      setExpectedStatusCodes(editMonitor.expectedStatusCodes ?? '200-299');
      setKeyword(editMonitor.keyword ?? '');
      setJsonPath(editMonitor.jsonPath ?? '');
      setJsonExpectedValue(editMonitor.jsonExpectedValue ?? '');
      setHeaders([]);
      setBody(editMonitor.body ?? '');
      setHost(editMonitor.host ?? '');
      setPort(editMonitor.port ? String(editMonitor.port) : (DEFAULT_PORTS[editMonitor.type] ?? '443'));
      setDnsRecordType(editMonitor.dnsRecordType ?? 'A');
      setDnsExpectedValue(editMonitor.dnsExpectedValue ?? '');
      setTlsExpiryWarnDays(String(editMonitor.tlsExpiryWarnDays ?? 14));
      setPushGraceSeconds(String(editMonitor.pushGraceSeconds ?? 60));

      setPacketCount(String(cfg?.packetCount ?? 1));
      setDockerHost(cfg?.dockerHost || '/var/run/docker.sock');
      setContainerName(cfg?.containerName || editMonitor.host || '');
      setConnectionString('');
      setDatabase(cfg?.database ?? '');
      setUsername(cfg?.username ?? '');
      setPassword('');
      setQuery(cfg?.query ?? '');
      setUseTls(Boolean(cfg?.tls));
      setInsecure(Boolean(cfg?.insecure));
      setMqttTopic(cfg?.topic ?? '');
      setMqttSuccessMessage(cfg?.successMessage ?? '');
      setGrpcServiceName(cfg?.serviceName ?? '');

      setIntervalSeconds(String(editMonitor.intervalSeconds));
      setTimeoutMs(String(editMonitor.timeoutMs));
      setRetryCount(String(editMonitor.retryCount));
      setRetryIntervalSeconds(String(editMonitor.retryIntervalSeconds));
      setDegradedThresholdMs(
        editMonitor.degradedThresholdMs ? String(editMonitor.degradedThresholdMs) : '',
      );
      setAutoIncident(editMonitor.autoIncident);
      setSelectedChannels(editMonitor.alertChannelIds || []);
    } else {
      setName('');
      setGroupId('none');
      setType('http');
      setUrl('');
      setMethod('GET');
      setExpectedStatusCodes('200-299');
      setKeyword('');
      setJsonPath('');
      setJsonExpectedValue('');
      setHeaders([]);
      setBody('');
      setHost('');
      setPort('443');
      setDnsRecordType('A');
      setDnsExpectedValue('');
      setTlsExpiryWarnDays('14');
      setPushGraceSeconds('60');

      setPacketCount('1');
      setDockerHost('/var/run/docker.sock');
      setContainerName('');
      setConnectionString('');
      setDatabase('');
      setUsername('');
      setPassword('');
      setQuery('');
      setUseTls(false);
      setInsecure(false);
      setMqttTopic('');
      setMqttSuccessMessage('');
      setGrpcServiceName('');

      setIntervalSeconds('60');
      setTimeoutMs('10000');
      setRetryCount('3');
      setRetryIntervalSeconds('10');
      setDegradedThresholdMs('');
      setAutoIncident(true);
      setSelectedChannels([]);
    }
  }, [open, editMonitor]);

  const handleTypeChange = (nextType: MonitorType) => {
    setType(nextType);
    if (!editMonitor && DEFAULT_PORTS[nextType]) {
      setPort(DEFAULT_PORTS[nextType]!);
    }
  };

  const normalizeTargetUrl = (raw: string): string => {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) {
      return trimmed;
    }
    return `https://${trimmed}`;
  };

  const hasSavedConnStr = Boolean(editMonitor?.config?.hasConnectionString);

  const isValid = useMemo(() => {
    if (!name.trim()) return false;
    switch (type) {
      case 'http': {
        const normalized = normalizeTargetUrl(url);
        if (!normalized) return false;
        try {
          const parsed = new URL(normalized);
          return Boolean(parsed.hostname);
        } catch {
          return false;
        }
      }
      case 'tcp':
        return host.trim().length > 0 && Number(port) > 0;
      case 'dns':
      case 'ping':
      case 'mqtt':
      case 'grpc':
        return host.trim().length > 0;
      case 'docker':
        return containerName.trim().length > 0;
      case 'postgres':
      case 'mysql':
      case 'redis':
      case 'mongodb':
      case 'mssql':
        return (
          connectionString.trim().length > 0 ||
          hasSavedConnStr ||
          host.trim().length > 0
        );
      default:
        return true;
    }
  }, [name, type, url, host, port, containerName, connectionString, hasSavedConnStr]);

  const alertChannelOptions = useMemo<MultiSelectOption[]>(
    () =>
      (channelsData?.alertChannels ?? []).map((ch) => ({
        value: ch.id,
        label: ch.name,
        group: ch.type.toUpperCase(),
      })),
    [channelsData],
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isValid) return;
    setSubmitting(true);
    try {
      const isAgentMonitor = type === 'agent_docker' || type === 'agent_systemd';
      const resolvedGroupId = groupId === 'none' ? null : groupId;
      const payload: Record<string, unknown> = isAgentMonitor
        ? {
            name: name.trim(),
            groupId: resolvedGroupId,
            autoIncident,
            alertChannelIds: selectedChannels,
          }
        : {
            name: name.trim(),
            groupId: resolvedGroupId,
            type,
            intervalSeconds: Number(intervalSeconds) || 60,
            timeoutMs: Number(timeoutMs) || 10000,
            retryCount: Number(retryCount) || 3,
            retryIntervalSeconds: Number(retryIntervalSeconds) || 10,
            degradedThresholdMs: degradedThresholdMs ? Number(degradedThresholdMs) : null,
            autoIncident,
            alertChannelIds: selectedChannels,
          };

      if (type === 'http') {
        payload.url = normalizeTargetUrl(url);
        payload.method = method;
        payload.expectedStatusCodes = expectedStatusCodes.trim() || '200-299';
        payload.keyword = keyword.trim() || null;
        payload.jsonPath = jsonPath.trim() || null;
        payload.jsonExpectedValue = jsonExpectedValue.trim() || null;
        payload.body = method === 'POST' && body ? body : null;
        payload.tlsExpiryWarnDays = Number(tlsExpiryWarnDays) || 14;
        const cleanHeaders = headers.filter((h) => h.key.trim().length > 0);
        if (!editMonitor || cleanHeaders.length > 0) {
          payload.headers = cleanHeaders;
        }
      } else if (type === 'tcp') {
        payload.host = host.trim();
        payload.port = Number(port);
      } else if (type === 'dns') {
        payload.host = host.trim();
        payload.dnsRecordType = dnsRecordType;
        payload.dnsExpectedValue = dnsExpectedValue.trim() || null;
      } else if (type === 'ping') {
        payload.host = host.trim();
        payload.config = {
          packetCount: Math.min(5, Math.max(1, Number(packetCount) || 1)),
        };
      } else if (type === 'docker') {
        payload.host = containerName.trim();
        payload.config = {
          containerName: containerName.trim(),
          dockerHost: dockerHost.trim() || '/var/run/docker.sock',
          insecure,
        };
      } else if (DB_TYPES.includes(type)) {
        payload.host = host.trim() || null;
        payload.port = port ? Number(port) : Number(DEFAULT_PORTS[type]);
        payload.config = {
          connectionString: connectionString.trim(),
          database: database.trim() || null,
          username: username.trim() || null,
          password,
          query: query.trim() || null,
          tls: useTls,
          insecure,
        };
      } else if (type === 'mqtt') {
        payload.host = host.trim();
        payload.port = Number(port) || (useTls ? 8883 : 1883);
        payload.config = {
          username: username.trim() || null,
          password,
          topic: mqttTopic.trim() || null,
          successMessage: mqttSuccessMessage.trim() || null,
          tls: useTls,
          insecure,
        };
      } else if (type === 'grpc') {
        payload.host = host.trim();
        payload.port = Number(port) || (useTls ? 443 : 50051);
        payload.config = {
          serviceName: grpcServiceName.trim() || null,
          tls: useTls,
          insecure,
        };
      } else if (type === 'push') {
        payload.pushGraceSeconds = Number(pushGraceSeconds) || 60;
      }

      if (editMonitor) {
        await apiRequest(`/api/monitors/${editMonitor.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify.success('Monitor updated');
      } else {
        await apiRequest('/api/monitors', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify.success('Monitor created');
      }

      await queryClient.invalidateQueries({ queryKey: ['monitors'] });
      if (editMonitor) {
        await queryClient.invalidateQueries({ queryKey: ['monitor', editMonitor.id] });
      }
      onOpenChange(false);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to save monitor');
    } finally {
      setSubmitting(false);
    }
  };

  const isAgentType = type === 'agent_docker' || type === 'agent_systemd';
  const isDbType = DB_TYPES.includes(type);
  const supportsQuery = type === 'postgres' || type === 'mysql' || type === 'mssql';
  const supportsDatabase = type === 'postgres' || type === 'mysql' || type === 'mongodb' || type === 'mssql';

  const connStrPlaceholders: Partial<Record<MonitorType, string>> = {
    postgres: 'postgresql://user:pass@host:5432/postgres',
    mysql: 'mysql://user:pass@host:3306/app',
    redis: 'redis://:pass@host:6379/0',
    mongodb: 'mongodb://user:pass@host:27017/admin',
    mssql: 'mssql://sa:pass@host:1433/master',
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editMonitor ? 'Edit Monitor' : 'Create Monitor'}</DialogTitle>
          <DialogDescription>
            Configure uptime checks, protocol credentials (AES-256-GCM encrypted), and alert delivery.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <DialogBody>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="mon-name">Monitor Name</Label>
                <Input
                  id="mon-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Production API"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label>Monitor Type</Label>
                {isAgentType ? (
                  <div
                    aria-disabled="true"
                    className="flex h-9 w-full cursor-not-allowed select-none items-center justify-between rounded-md border border-[#222226] bg-[#09090b] px-3 text-xs text-zinc-300"
                  >
                    <span>
                      {type === 'agent_docker' ? 'Agent Docker Container' : 'Agent systemd Service'}
                    </span>
                    <span className="rounded border border-[#222226] bg-[#111113] px-1.5 py-0.5 font-mono text-[10px] text-zinc-500">
                      Locked
                    </span>
                  </div>
                ) : (
                  <Select value={type} onValueChange={(v) => handleTypeChange(v as MonitorType)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="http">HTTP / HTTPS</SelectItem>
                      <SelectItem value="tcp">TCP Port</SelectItem>
                      <SelectItem value="dns">DNS Record</SelectItem>
                      <SelectItem value="ping">ICMP Ping</SelectItem>
                      <SelectItem value="docker">Docker Container</SelectItem>
                      <SelectItem value="postgres">PostgreSQL</SelectItem>
                      <SelectItem value="mysql">MySQL / MariaDB</SelectItem>
                      <SelectItem value="redis">Redis</SelectItem>
                      <SelectItem value="mongodb">MongoDB</SelectItem>
                      <SelectItem value="mssql">Microsoft SQL (MSSQL)</SelectItem>
                      <SelectItem value="mqtt">MQTT Broker</SelectItem>
                      <SelectItem value="grpc">gRPC Health Check</SelectItem>
                      <SelectItem value="push">Push (Heartbeat)</SelectItem>
                      <SelectItem value="webhook">Incoming Webhook</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </div>
            </div>

            {/* Optional Monitor Group */}
            <div className="space-y-1.5">
              <Label>Group (optional)</Label>
              <Select value={groupId} onValueChange={setGroupId}>
                <SelectTrigger>
                  <SelectValue placeholder="No group" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No group</SelectItem>
                  {monitorGroups.map((g) => (
                    <SelectItem key={g.id} value={g.id}>
                      {g.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {isAgentType && (() => {
              const agentId = editMonitor?.config?.agentId || editMonitor?.host || null;
              const agentLabel = editMonitor?.config?.agentName || editMonitor?.host || 'Remote Agent';
              const targetLabel =
                editMonitor?.config?.serviceName ||
                editMonitor?.config?.containerName ||
                editMonitor?.name;
              const agentHref = agentId ? `/agents/${agentId}` : '/agents';
              return (
                <div className="rounded-md border border-[#222226] bg-[#09090b] p-3.5 text-xs text-zinc-400">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Agent:{' '}
                      <Link
                        to={agentHref}
                        onClick={() => onOpenChange(false)}
                        className="font-mono text-[#05d7a0] hover:underline"
                      >
                        {agentLabel}
                      </Link>
                    </span>
                    <span>
                      Target: <code className="text-zinc-200">{targetLabel}</code>
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] text-zinc-500">
                    Managed by your remote StatusDeck Agent. Polling interval and service discovery are controlled from the{' '}
                    <Link
                      to={agentHref}
                      onClick={() => onOpenChange(false)}
                      className="text-zinc-300 underline underline-offset-2 hover:text-[#05d7a0]"
                    >
                      Agents page
                    </Link>
                    .
                  </p>
                </div>
              );
            })()}

            {type === 'http' && (
              <div className="space-y-4 rounded-md border border-[#222226] bg-[#09090b] p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <div className="space-y-1.5">
                    <Label>Method</Label>
                    <Select value={method} onValueChange={(v) => setMethod(v as HttpMethod)}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="GET">GET</SelectItem>
                        <SelectItem value="HEAD">HEAD</SelectItem>
                        <SelectItem value="POST">POST</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5 sm:col-span-3">
                    <Label htmlFor="mon-url">Target URL</Label>
                    <Input
                      id="mon-url"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://api.example.com/health"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="mon-codes">Expected Status Codes</Label>
                    <Input
                      id="mon-codes"
                      value={expectedStatusCodes}
                      onChange={(e) => setExpectedStatusCodes(e.target.value)}
                      placeholder="200-299"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="mon-tls">TLS Expiry Warning (days)</Label>
                    <Input
                      id="mon-tls"
                      type="number"
                      min={1}
                      max={365}
                      value={tlsExpiryWarnDays}
                      onChange={(e) => setTlsExpiryWarnDays(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="mon-keyword">Body Keyword (optional)</Label>
                    <Input
                      id="mon-keyword"
                      value={keyword}
                      onChange={(e) => setKeyword(e.target.value)}
                      placeholder="ok"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="mon-jpath">JSON Path (optional)</Label>
                    <Input
                      id="mon-jpath"
                      value={jsonPath}
                      onChange={(e) => setJsonPath(e.target.value)}
                      placeholder="data.status"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="mon-jval">Expected JSON Value</Label>
                    <Input
                      id="mon-jval"
                      value={jsonExpectedValue}
                      onChange={(e) => setJsonExpectedValue(e.target.value)}
                      placeholder="healthy"
                    />
                  </div>
                </div>

                {method === 'POST' && (
                  <div className="space-y-1.5">
                    <Label htmlFor="mon-body">Request Body</Label>
                    <Textarea
                      id="mon-body"
                      value={body}
                      onChange={(e) => setBody(e.target.value)}
                      placeholder='{"ping": true}'
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label>
                      Custom Headers (encrypted with AES-256-GCM)
                      {editMonitor?.hasHeaders && headers.length === 0 && (
                        <span className="ml-2 text-zinc-500">· existing headers preserved</span>
                      )}
                    </Label>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => setHeaders((prev) => [...prev, { key: '', value: '' }])}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Header
                    </Button>
                  </div>
                  {headers.map((h, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <Input
                        placeholder="Authorization"
                        value={h.key}
                        onChange={(e) =>
                          setHeaders((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, key: e.target.value } : item,
                            ),
                          )
                        }
                      />
                      <Input
                        placeholder="Bearer ..."
                        value={h.value}
                        onChange={(e) =>
                          setHeaders((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, value: e.target.value } : item,
                            ),
                          )
                        }
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="text-zinc-500 hover:text-[#ef4444]"
                        onClick={() => setHeaders((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {type === 'tcp' && (
              <div className="grid grid-cols-1 gap-3 rounded-md border border-[#222226] bg-[#09090b] p-4 sm:grid-cols-3">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="mon-tcp-host">Hostname or IP</Label>
                  <Input
                    id="mon-tcp-host"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="db.internal.example.com"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="mon-tcp-port">Port</Label>
                  <Input
                    id="mon-tcp-port"
                    type="number"
                    min={1}
                    max={65535}
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                  />
                </div>
              </div>
            )}

            {type === 'dns' && (
              <div className="grid grid-cols-1 gap-3 rounded-md border border-[#222226] bg-[#09090b] p-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="mon-dns-host">Hostname</Label>
                  <Input
                    id="mon-dns-host"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="example.com"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Record Type</Label>
                  <Select
                    value={dnsRecordType}
                    onValueChange={(v) => setDnsRecordType(v as DnsRecordType)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="A">A</SelectItem>
                      <SelectItem value="AAAA">AAAA</SelectItem>
                      <SelectItem value="CNAME">CNAME</SelectItem>
                      <SelectItem value="TXT">TXT</SelectItem>
                      <SelectItem value="MX">MX</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="mon-dns-exp">Expected Value (optional)</Label>
                  <Input
                    id="mon-dns-exp"
                    value={dnsExpectedValue}
                    onChange={(e) => setDnsExpectedValue(e.target.value)}
                    placeholder="1.2.3.4"
                  />
                </div>
              </div>
            )}

            {type === 'ping' && (
              <div className="grid grid-cols-1 gap-3 rounded-md border border-[#222226] bg-[#09090b] p-4 sm:grid-cols-3">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="mon-ping-host">Hostname or IP Address</Label>
                  <Input
                    id="mon-ping-host"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="1.1.1.1 or vps.example.com"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="mon-ping-count">Packet Count (1-5)</Label>
                  <Input
                    id="mon-ping-count"
                    type="number"
                    min={1}
                    max={5}
                    value={packetCount}
                    onChange={(e) => setPacketCount(e.target.value)}
                  />
                </div>
              </div>
            )}

            {type === 'docker' && (
              <div className="space-y-3 rounded-md border border-[#222226] bg-[#09090b] p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="mon-docker-container">Container Name or ID</Label>
                    <Input
                      id="mon-docker-container"
                      value={containerName}
                      onChange={(e) => setContainerName(e.target.value)}
                      placeholder="postgres-prod"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="mon-docker-host">Docker Socket / Daemon URL</Label>
                    <Input
                      id="mon-docker-host"
                      value={dockerHost}
                      onChange={(e) => setDockerHost(e.target.value)}
                      placeholder="/var/run/docker.sock or http://host:2375"
                      className="font-mono text-xs"
                    />
                  </div>
                </div>
                <FormToggleField
                  label="Ignore TLS Certificate Errors"
                  checked={insecure}
                  onCheckedChange={setInsecure}
                  helpText="Only applies when connecting to a remote HTTPS Docker daemon."
                />
              </div>
            )}

            {isDbType && (
              <div className="space-y-3 rounded-md border border-[#222226] bg-[#09090b] p-4">
                <div className="space-y-1.5">
                  <Label htmlFor="mon-db-conn">
                    Connection String (optional, encrypted)
                    {hasSavedConnStr && !connectionString && (
                      <span className="ml-2 text-zinc-500">· saved (leave blank to keep)</span>
                    )}
                  </Label>
                  <Input
                    id="mon-db-conn"
                    type="password"
                    value={connectionString}
                    onChange={(e) => setConnectionString(e.target.value)}
                    placeholder={
                      hasSavedConnStr
                        ? 'Leave blank to keep saved connection string'
                        : connStrPlaceholders[type]
                    }
                    className="font-mono text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="mon-db-host">Hostname or IP</Label>
                    <Input
                      id="mon-db-host"
                      value={host}
                      onChange={(e) => setHost(e.target.value)}
                      placeholder="db.internal.example.com"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="mon-db-port">Port</Label>
                    <Input
                      id="mon-db-port"
                      type="number"
                      min={1}
                      max={65535}
                      value={port}
                      onChange={(e) => setPort(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {supportsDatabase && (
                    <div className="space-y-1.5">
                      <Label htmlFor="mon-db-name">Database</Label>
                      <Input
                        id="mon-db-name"
                        value={database}
                        onChange={(e) => setDatabase(e.target.value)}
                        placeholder={type === 'postgres' ? 'postgres' : type === 'mongodb' ? 'admin' : 'app'}
                      />
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label htmlFor="mon-db-user">Username</Label>
                    <Input
                      id="mon-db-user"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Optional"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="mon-db-pass">
                      Password
                      {editMonitor?.config?.hasPassword && !password && (
                        <span className="ml-1 text-zinc-500">(saved)</span>
                      )}
                    </Label>
                    <Input
                      id="mon-db-pass"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        editMonitor?.config?.hasPassword ? 'Leave blank to keep' : 'Optional'
                      }
                    />
                  </div>
                </div>

                {supportsQuery && (
                  <div className="space-y-1.5">
                    <Label htmlFor="mon-db-query">Health Query (optional)</Label>
                    <Input
                      id="mon-db-query"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="SELECT 1"
                      className="font-mono text-xs"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FormToggleField
                    label="Use TLS / SSL"
                    checked={useTls}
                    onCheckedChange={setUseTls}
                    helpText="Encrypt connection to the database server."
                  />
                  <FormToggleField
                    label="Allow Self-Signed Certificates"
                    checked={insecure}
                    onCheckedChange={setInsecure}
                    helpText="Skip strict TLS certificate chain verification."
                  />
                </div>
              </div>
            )}

            {type === 'mqtt' && (
              <div className="space-y-3 rounded-md border border-[#222226] bg-[#09090b] p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="mon-mqtt-host">Broker Hostname or IP</Label>
                    <Input
                      id="mon-mqtt-host"
                      value={host}
                      onChange={(e) => setHost(e.target.value)}
                      placeholder="mqtt.example.com"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="mon-mqtt-port">Port</Label>
                    <Input
                      id="mon-mqtt-port"
                      type="number"
                      min={1}
                      max={65535}
                      value={port}
                      onChange={(e) => setPort(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="mon-mqtt-user">Username (optional)</Label>
                    <Input
                      id="mon-mqtt-user"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="mqtt_user"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="mon-mqtt-pass">
                      Password (optional)
                      {editMonitor?.config?.hasPassword && !password && (
                        <span className="ml-1 text-zinc-500">(saved)</span>
                      )}
                    </Label>
                    <Input
                      id="mon-mqtt-pass"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        editMonitor?.config?.hasPassword ? 'Leave blank to keep' : 'Optional'
                      }
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="mon-mqtt-topic">Subscribe Topic (optional)</Label>
                    <Input
                      id="mon-mqtt-topic"
                      value={mqttTopic}
                      onChange={(e) => setMqttTopic(e.target.value)}
                      placeholder="sensors/heartbeat"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="mon-mqtt-msg">Expected Message (optional)</Label>
                    <Input
                      id="mon-mqtt-msg"
                      value={mqttSuccessMessage}
                      onChange={(e) => setMqttSuccessMessage(e.target.value)}
                      placeholder="online"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FormToggleField
                    label="Use MQTTS (TLS)"
                    checked={useTls}
                    onCheckedChange={setUseTls}
                    helpText="Connect over TLS (typically port 8883)."
                  />
                  <FormToggleField
                    label="Allow Self-Signed Certificates"
                    checked={insecure}
                    onCheckedChange={setInsecure}
                    helpText="Skip TLS certificate verification."
                  />
                </div>
              </div>
            )}

            {type === 'grpc' && (
              <div className="space-y-3 rounded-md border border-[#222226] bg-[#09090b] p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="mon-grpc-host">gRPC Hostname or IP</Label>
                    <Input
                      id="mon-grpc-host"
                      value={host}
                      onChange={(e) => setHost(e.target.value)}
                      placeholder="grpc.example.com"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="mon-grpc-port">Port</Label>
                    <Input
                      id="mon-grpc-port"
                      type="number"
                      min={1}
                      max={65535}
                      value={port}
                      onChange={(e) => setPort(e.target.value)}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="mon-grpc-svc">gRPC Health Service Name (optional)</Label>
                  <Input
                    id="mon-grpc-svc"
                    value={grpcServiceName}
                    onChange={(e) => setGrpcServiceName(e.target.value)}
                    placeholder="Leave empty for overall server health (grpc.health.v1.Health/Check)"
                    className="font-mono text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FormToggleField
                    label="Use TLS"
                    checked={useTls}
                    onCheckedChange={setUseTls}
                    helpText="Use TLS credentials instead of insecure plaintext gRPC."
                  />
                  <FormToggleField
                    label="Allow Self-Signed Certificates"
                    checked={insecure}
                    onCheckedChange={setInsecure}
                    helpText="Skip server identity verification for TLS."
                  />
                </div>
              </div>
            )}

            {type === 'push' && (
              <div className="rounded-md border border-[#222226] bg-[#09090b] p-4 space-y-3">
                <p className="text-xs text-zinc-400">
                  A unique secret heartbeat URL (<code className="text-zinc-200">/api/push/:token</code>)
                  will be generated automatically. Ping it from cron jobs or bots at your configured interval.
                </p>
                <div className="space-y-1.5 max-w-xs">
                  <Label htmlFor="mon-grace">Grace Period (seconds)</Label>
                  <Input
                    id="mon-grace"
                    type="number"
                    min={10}
                    max={86400}
                    value={pushGraceSeconds}
                    onChange={(e) => setPushGraceSeconds(e.target.value)}
                  />
                </div>
              </div>
            )}

            {type === 'webhook' && (
              <div className="rounded-md border border-[#222226] bg-[#09090b] p-4">
                <p className="text-xs text-zinc-400">
                  A unique incoming webhook URL (<code className="text-zinc-200">/api/webhook/:token</code>)
                  will be created. POST <code className="text-zinc-200">{'{"status":"up|degraded|down","message":"..."}'}</code> from
                  Grafana, scripts, or CI pipelines.
                </p>
              </div>
            )}

            {/* Timing & False-Positive Protection (hidden for agent-managed monitors) */}
            {!isAgentType && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="space-y-1.5">
                  <Label htmlFor="mon-interval">Interval (sec)</Label>
                  <Input
                    id="mon-interval"
                    type="number"
                    min={10}
                    max={86400}
                    value={intervalSeconds}
                    onChange={(e) => setIntervalSeconds(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="mon-timeout">Timeout (ms)</Label>
                  <Input
                    id="mon-timeout"
                    type="number"
                    min={500}
                    max={60000}
                    value={timeoutMs}
                    onChange={(e) => setTimeoutMs(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="mon-retries">Retries before Down</Label>
                  <Input
                    id="mon-retries"
                    type="number"
                    min={1}
                    max={10}
                    value={retryCount}
                    onChange={(e) => setRetryCount(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="mon-retry-int">Retry Delay (sec)</Label>
                  <Input
                    id="mon-retry-int"
                    type="number"
                    min={3}
                    max={120}
                    value={retryIntervalSeconds}
                    onChange={(e) => setRetryIntervalSeconds(e.target.value)}
                  />
                </div>
              </div>
            )}

            <div className={`grid grid-cols-1 gap-4 ${isAgentType ? '' : 'sm:grid-cols-2'}`}>
              {!isAgentType && (
                <div className="space-y-1.5">
                  <Label htmlFor="mon-degraded">Degraded Latency Threshold (ms, optional)</Label>
                  <Input
                    id="mon-degraded"
                    type="number"
                    min={50}
                    max={60000}
                    value={degradedThresholdMs}
                    onChange={(e) => setDegradedThresholdMs(e.target.value)}
                    placeholder="e.g. 2000"
                  />
                </div>
              )}
              <FormToggleField
                label="Auto-create Incidents"
                checked={autoIncident}
                onCheckedChange={setAutoIncident}
                helpText="Automatically open and resolve linked status page incidents when this monitor goes down or recovers."
              />
            </div>

            {/* Alert Delivery Channels */}
            <div className="space-y-1.5">
              <Label>Alert Channels</Label>
              <MultiSelectDropdown
                options={alertChannelOptions}
                selected={selectedChannels}
                onChange={setSelectedChannels}
                emptySelectionLabel="All active alert channels (default)"
                emptyOptionsText="No alert channels configured yet. Manage them under Alert Channels."
                searchPlaceholder="Search alert channels..."
              />
            </div>
          </DialogBody>

          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!isValid || submitting}>
              {submitting && <Spinner />}
              {editMonitor ? 'Save Changes' : 'Create Monitor'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
