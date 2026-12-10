import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Activity } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AnalyticsRange, MonitorSummary } from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';
import { formatDuration, formatUptime } from '@/lib/format';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge } from '@/components/ui/status-badge';

interface AnalyticsOverview {
  range: AnalyticsRange;
  summary: {
    overallSla: number | null;
    avgResponseTimeMs: number | null;
    p95ResponseTimeMs: number | null;
    totalChecks: number;
    totalDowntimeSeconds: number;
    incidentCount: number;
  };
  series: Array<{
    label: string;
    avgMs: number | null;
    p95Ms: number | null;
    uptimePercent: number | null;
  }>;
  downtimeLeaders: Array<{
    monitorId: string;
    name: string;
    type: string;
    status: string;
    downtimeSeconds: number;
    failedChecks: number;
    uptimePercent: number | null;
  }>;
}

const RANGES: AnalyticsRange[] = ['24h', '7d', '30d', '90d'];

export function AnalyticsPage() {
  const [range, setRange] = useState<AnalyticsRange>('30d');
  const [monitorId, setMonitorId] = useState<string>('all');

  const { data: monitorsData } = useQuery({
    queryKey: ['monitors'],
    queryFn: () => apiRequest<{ monitors: MonitorSummary[] }>('/api/monitors'),
  });

  const { data, isLoading } = useQuery({
    queryKey: ['analytics-overview', range, monitorId],
    queryFn: () =>
      apiRequest<AnalyticsOverview>(
        `/api/analytics/overview?range=${range}${monitorId !== 'all' ? `&monitorId=${monitorId}` : ''}`,
      ),
  });

  const summary = data?.summary;
  const series = data?.series ?? [];
  const leaders = data?.downtimeLeaders ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">Analytics</h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            SLA summary, Avg & P95 latency trends, and downtime breakdown.
          </p>
        </div>

        {/* Standardized h-9 Toolbar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-48">
            <Select value={monitorId} onValueChange={setMonitorId}>
              <SelectTrigger>
                <SelectValue placeholder="All Monitors" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Monitors</SelectItem>
                {(monitorsData?.monitors ?? []).map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="inline-flex h-9 items-center rounded-md border border-[#222226] bg-[#111113] p-0.5">
            {RANGES.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={`h-full rounded px-3 text-xs font-medium transition-colors ${
                  range === r
                    ? 'bg-[#18181b] text-[#05d7a0]'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* SLA Summary Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-lg border border-[#222226] bg-[#111113] p-4">
          <div className="text-xs font-medium text-zinc-400">Overall SLA ({range})</div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-zinc-100">
            {summary?.overallSla !== null && summary?.overallSla !== undefined
              ? `${summary.overallSla.toFixed(2)}%`
              : '—'}
          </div>
        </div>
        <div className="rounded-lg border border-[#222226] bg-[#111113] p-4">
          <div className="text-xs font-medium text-zinc-400">Avg Latency</div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-zinc-100">
            {summary?.avgResponseTimeMs !== null && summary?.avgResponseTimeMs !== undefined
              ? `${summary.avgResponseTimeMs} ms`
              : '—'}
          </div>
        </div>
        <div className="rounded-lg border border-[#222226] bg-[#111113] p-4">
          <div className="text-xs font-medium text-zinc-400">P95 Latency</div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-zinc-100">
            {summary?.p95ResponseTimeMs !== null && summary?.p95ResponseTimeMs !== undefined
              ? `${summary.p95ResponseTimeMs} ms`
              : '—'}
          </div>
        </div>
        <div className="rounded-lg border border-[#222226] bg-[#111113] p-4">
          <div className="text-xs font-medium text-zinc-400">Total Downtime</div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-zinc-100">
            {summary && summary.totalChecks > 0
              ? formatDuration(summary.totalDowntimeSeconds)
              : '—'}
          </div>
        </div>
      </div>

      {/* Response Time Chart with Compact Legend */}
      <div className="rounded-lg border border-[#222226] bg-[#111113]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222226] px-4 py-3">
          <h2 className="text-sm font-semibold tracking-tight text-zinc-100">
            Response Time (Avg & P95 ms)
          </h2>
          <div className="flex items-center gap-4 text-xs text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#05d7a0]" />
              Avg (ms)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#f59e0b]" />
              P95 (ms)
            </span>
          </div>
        </div>
        <div className="p-4">

        {isLoading ? (
          <div className="flex items-center justify-center h-64">
            <Spinner className="text-[#05d7a0]" />
          </div>
        ) : !summary || summary.totalChecks === 0 ? (
          <div className="flex h-64 flex-col items-center justify-center text-center px-4">
            <Activity className="h-8 w-8 text-zinc-600" />
            <p className="mt-2.5 text-xs font-medium text-zinc-300">
              No latency data yet
            </p>
            <p className="mt-1 max-w-sm text-xs text-zinc-500">
              Complete at least one monitor check to populate latency trend data.
            </p>
          </div>
        ) : (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={series}>
                <CartesianGrid stroke="#222226" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" stroke="#71717a" fontSize={11} tickLine={false} />
                <YAxis stroke="#71717a" fontSize={11} tickLine={false} width={44} />
                <RechartsTooltip
                  contentStyle={{
                    backgroundColor: '#111113',
                    border: '1px solid #222226',
                    borderRadius: '6px',
                    fontSize: '12px',
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="avgMs"
                  name="Avg (ms)"
                  stroke="#05d7a0"
                  strokeWidth={2}
                  connectNulls={false}
                  dot={{ r: 2.5, fill: '#05d7a0', strokeWidth: 0 }}
                  activeDot={{ r: 4 }}
                />
                <Line
                  type="monotone"
                  dataKey="p95Ms"
                  name="P95 (ms)"
                  stroke="#f59e0b"
                  strokeWidth={2}
                  connectNulls={false}
                  dot={{ r: 2.5, fill: '#f59e0b', strokeWidth: 0 }}
                  activeDot={{ r: 4 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        </div>
      </div>

      {/* Monitors with Most Downtime */}
      <div className="rounded-lg border border-[#222226] bg-[#111113] overflow-hidden">
        <div className="border-b border-[#222226] px-4 py-3 text-sm font-semibold tracking-tight text-zinc-100">
          Monitors with Most Downtime ({range})
        </div>
        {leaders.length === 0 ? (
          <div className="py-10 text-center text-xs text-zinc-500">
            No downtime recorded during this period.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#222226] text-[10px] uppercase tracking-wider text-zinc-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Monitor</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Failed Checks</th>
                  <th className="px-4 py-2.5 font-medium">Downtime</th>
                  <th className="px-4 py-2.5 font-medium text-right">Uptime</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222226]">
                {leaders.map((row) => (
                  <tr key={row.monitorId} className="hover:bg-[#18181b]">
                    <td className="px-4 py-3">
                      <Link
                        to={`/monitors/${row.monitorId}`}
                        className="font-medium text-zinc-100 hover:text-[#05d7a0]"
                      >
                        {row.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={row.status as 'up'} />
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-zinc-300">
                      {row.failedChecks}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[#ef4444]">
                      {formatDuration(row.downtimeSeconds)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-zinc-300">
                      {formatUptime(row.uptimePercent)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
