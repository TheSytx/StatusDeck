import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
} from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DndContext,
  DragOverlay,
  MeasuringStrategy,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  Activity,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronRight,
  FolderInput,
  FolderMinus,
  FolderTree,
  GripVertical,
  List,
  Minus,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  ACTIVE_MONITOR_TYPES,
  type MonitorGroup,
  type MonitorSummary,
  type MonitorType,
} from '@statusdeck/shared';
import { apiRequest } from '@/lib/api';
import { formatRelativeTime, formatUptime } from '@/lib/format';
import { getStatusStyle } from '@/lib/status-styles';
import { notify } from '@/lib/toast';
import { cn } from '@/lib/utils';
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { FormToggleField } from '@/components/ui/form-toggle';
import { Input, Label } from '@/components/ui/input';
import { MultiSelectDropdown, type MultiSelectOption } from '@/components/ui/multi-select';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge } from '@/components/ui/status-badge';
import { Switch } from '@/components/ui/switch';
import { MonitorFormDialog } from '@/components/admin/MonitorFormDialog';

const MONITOR_TYPE_LABELS: Record<MonitorType, string> = {
  http: 'HTTP',
  tcp: 'TCP',
  dns: 'DNS',
  ping: 'Ping',
  docker: 'Docker',
  postgres: 'PostgreSQL',
  mysql: 'MySQL',
  redis: 'Redis',
  mongodb: 'MongoDB',
  mssql: 'MSSQL',
  mqtt: 'MQTT',
  grpc: 'gRPC',
  push: 'Push',
  webhook: 'Webhook',
  agent_docker: 'Docker (Agent)',
  agent_systemd: 'systemd',
};

type MonitorSortMode =
  | 'name_asc'
  | 'status_down'
  | 'latency_desc'
  | 'uptime_asc'
  | 'last_checked'
  | 'created_desc'
  | 'created_asc';

type MonitorsGroupingMode = 'grouped' | 'flat';

const GROUPING_STORAGE_KEY = 'statusdeck:view:monitors-grouping';
const TREE_COLLAPSE_STORAGE_KEY = 'statusdeck:view:monitors-tree-collapsed';
const DROP_UNGROUP_ZONE_ID = 'drop-ungroup-zone';

interface BulkActionResponse {
  ok: boolean;
  action: 'check' | 'pause' | 'resume' | 'delete' | 'update';
  affected: number;
  skipped: number;
}

interface AlertChannelLite {
  id: string;
  name: string;
  type: string;
}

interface TreeGroupRowData {
  group: MonitorGroup;
  monitors: MonitorSummary[];
  upCount: number;
  downCount: number;
  degradedCount: number;
  pausedCount: number;
  avgLatencyMs: number | null;
  avgUptime24h: number | null;
  lastCheckedAt: number | null;
}

interface ActiveDragState {
  leadMonitor: MonitorSummary;
  movingIds: string[];
  hasGroupedInBatch: boolean;
}

type HoveredDropTarget =
  | { kind: 'group'; groupId: string }
  | { kind: 'ungroup'; targetId: string }
  | null;

function statusSortWeight(m: MonitorSummary): number {
  if (m.paused) return 5;
  switch (m.status) {
    case 'down':
      return 0;
    case 'degraded':
      return 1;
    case 'maintenance':
      return 2;
    case 'pending':
      return 3;
    case 'up':
    default:
      return 4;
  }
}

function loadPersistedCollapsedMap(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(TREE_COLLAPSE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const clean: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'boolean') clean[k] = v;
      }
      return clean;
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

function getMonitorTargetSubtitle(m: MonitorSummary): string {
  return (
    m.url ||
    (m.type === 'agent_docker'
      ? `agent://${m.config?.agentName || m.host || 'agent'}/docker/${m.config?.serviceName || m.config?.containerName || m.name}`
      : m.type === 'agent_systemd'
        ? `agent://${m.config?.agentName || m.host || 'agent'}/systemd/${m.config?.serviceName || m.name}`
        : m.type === 'docker'
          ? `docker://${m.config?.containerName || m.host || 'container'}`
          : m.host
            ? `${m.host}${m.port ? `:${m.port}` : ''}`
            : m.config?.hasConnectionString
              ? 'Encrypted connection string'
              : 'Passive endpoint')
  );
}

function renderGroupStatusSummary(g: TreeGroupRowData) {
  const total = g.monitors.length;
  if (total === 0) {
    return <StatusBadge status="pending" label="Empty" />;
  }
  if (g.pausedCount === total) {
    return <StatusBadge status="paused" label="Paused" />;
  }
  if (g.downCount > 0) {
    return <StatusBadge status="down" label={`Down (${g.downCount}/${total})`} />;
  }
  if (g.upCount === total) {
    return <StatusBadge status="up" label={`Up (${total}/${total})`} />;
  }
  if (g.degradedCount > 0) {
    return <StatusBadge status="degraded" label={`Degraded (${g.degradedCount}/${total})`} />;
  }
  return <StatusBadge status="pending" label={`Up (${g.upCount}/${total})`} />;
}

function DroppableGroupRow({
  data,
  collapsed,
  allSelected,
  someSelected,
  isDropHighlighted,
  onToggleCollapse,
  onToggleSelect,
  onRename,
  onDelete,
}: {
  data: TreeGroupRowData;
  collapsed: boolean;
  allSelected: boolean;
  someSelected: boolean;
  isDropHighlighted: boolean;
  onToggleCollapse: () => void;
  onToggleSelect: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const { setNodeRef } = useDroppable({
    id: `drop-group:${data.group.id}`,
    data: { kind: 'group', targetGroupId: data.group.id },
  });

  const count = data.monitors.length;

  return (
    <tr
      ref={setNodeRef}
      data-testid={`monitor-group-row-${data.group.id}`}
      data-group-id={data.group.id}
      aria-expanded={!collapsed}
      onClick={onToggleCollapse}
      className={cn(
        'cursor-pointer transition-colors',
        isDropHighlighted
          ? 'bg-[#05d7a0]/10 ring-1 ring-inset ring-[#05d7a0]/50'
          : 'bg-[#121216] hover:bg-[#17171c]',
      )}
    >
      <td className="w-14 px-2.5 py-2.5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-1.5">
          <span className="w-4 shrink-0" aria-hidden="true" />
          <button
            type="button"
            role="checkbox"
            disabled={count === 0}
            aria-label={`Select all monitors in ${data.group.name}`}
            aria-checked={allSelected ? true : someSelected ? 'mixed' : false}
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelect();
            }}
            className={cn(
              'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#05d7a0] disabled:cursor-not-allowed disabled:opacity-40',
              allSelected || someSelected
                ? 'border-[#10b981] bg-[#10b981] text-zinc-950'
                : 'border-[#2e2e34] bg-[#09090b] hover:border-zinc-500',
            )}
          >
            {allSelected ? (
              <Check className="h-3 w-3 stroke-[2.5]" />
            ) : someSelected ? (
              <Minus className="h-3 w-3 stroke-[2.5]" />
            ) : null}
          </button>
        </div>
      </td>
      <td className="px-4 py-2.5">
        <div className="flex items-center gap-1.5">
          {collapsed ? (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          )}
          <span className="font-semibold text-zinc-100">{data.group.name}</span>
          <span className="font-mono text-[11px] text-zinc-500">· {count}</span>
          {isDropHighlighted && (
            <span className="ml-1 rounded border border-[#05d7a0]/40 bg-[#05d7a0]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#05d7a0]">
              Drop to move here
            </span>
          )}
        </div>
      </td>
      <td className="px-4 py-2.5">{renderGroupStatusSummary(data)}</td>
      <td className="px-4 py-2.5">
        <span className="rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.5 font-mono text-[11px] text-zinc-400">
          Group
        </span>
      </td>
      <td className="px-4 py-2.5 font-mono text-xs text-zinc-300">
        {count === 0 ? (
          <span className="text-zinc-600">—</span>
        ) : data.avgLatencyMs !== null ? (
          `${data.avgLatencyMs} ms`
        ) : (
          '—'
        )}
      </td>
      <td className="px-4 py-2.5 font-mono text-xs text-zinc-300">
        {count === 0 ? <span className="text-zinc-600">—</span> : formatUptime(data.avgUptime24h)}
      </td>
      <td className="px-4 py-2.5 text-xs text-zinc-400">
        {count === 0 ? (
          <span className="text-zinc-600">—</span>
        ) : (
          formatRelativeTime(data.lastCheckedAt)
        )}
      </td>
      <td className="px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Group actions for ${data.group.name}`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onRename}>
              <Pencil className="h-3.5 w-3.5" />
              Edit Group
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-[#ef4444] focus:text-[#ef4444]"
              onSelect={onDelete}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Group
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </td>
    </tr>
  );
}

function DroppableEmptyGroupRow({
  groupId,
  isDropHighlighted,
}: {
  groupId: string;
  isDropHighlighted: boolean;
}) {
  const { setNodeRef } = useDroppable({
    id: `drop-group-empty:${groupId}`,
    data: { kind: 'group', targetGroupId: groupId },
  });

  return (
    <tr
      ref={setNodeRef}
      data-testid={`empty-group-hint-${groupId}`}
      className={cn(
        'h-9 transition-colors',
        isDropHighlighted ? 'bg-[#05d7a0]/10' : 'bg-[#0e0e11]',
      )}
    >
      <td
        colSpan={8}
        className={cn(
          'px-6 py-2 text-xs',
          isDropHighlighted ? 'font-medium text-[#05d7a0]' : 'text-zinc-500',
        )}
      >
        {isDropHighlighted
          ? 'Drop to assign monitor to this group'
          : 'No monitors yet — drag monitors here to assign'}
      </td>
    </tr>
  );
}

function MonitorTableRow({
  monitor: m,
  indented,
  isTreeMode,
  isSelected,
  isBeingDragged,
  isUngroupDropHighlighted,
  rowIdx,
  flatGroupName,
  onNavigate,
  onCheckboxClick,
  onCheckNow,
  onTogglePause,
  onEdit,
  onDelete,
}: {
  monitor: MonitorSummary;
  indented: boolean;
  isTreeMode: boolean;
  isSelected: boolean;
  isBeingDragged: boolean;
  isUngroupDropHighlighted: boolean;
  rowIdx: number;
  flatGroupName: string | null;
  onNavigate: (e: MouseEvent<HTMLTableRowElement>, id: string) => void;
  onCheckboxClick: (e: MouseEvent, id: string, idx: number) => void;
  onCheckNow: (m: MonitorSummary) => void;
  onTogglePause: (m: MonitorSummary) => void;
  onEdit: (m: MonitorSummary) => void;
  onDelete: (m: MonitorSummary) => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef: setDragRef,
  } = useDraggable({
    id: `drag-mon:${m.id}`,
    data: { monitorId: m.id },
    disabled: !isTreeMode,
  });

  const { setNodeRef: setDropRef } = useDroppable({
    id: m.groupId ? `drop-child:${m.id}` : `drop-root:${m.id}`,
    data: m.groupId
      ? { kind: 'group', targetGroupId: m.groupId }
      : { kind: 'ungroup', targetGroupId: null },
    disabled: !isTreeMode || isBeingDragged,
  });

  const targetSubtitle = getMonitorTargetSubtitle(m);

  return (
    <tr
      ref={isTreeMode ? setDropRef : undefined}
      data-monitor-id={m.id}
      data-indented={indented ? 'true' : 'false'}
      onClick={(e) => onNavigate(e, m.id)}
      className={cn(
        'group cursor-pointer transition-colors',
        isBeingDragged && 'opacity-35',
        isUngroupDropHighlighted
          ? 'bg-[#05d7a0]/[0.08] ring-1 ring-inset ring-[#05d7a0]/45'
          : isSelected
            ? 'bg-[#05d7a0]/[0.04] hover:bg-[#05d7a0]/[0.07]'
            : 'hover:bg-[#18181b]',
      )}
    >
      <td
        className={cn(isTreeMode ? 'w-14 px-2.5 py-3' : 'w-10 px-3 py-3')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-1.5">
          {isTreeMode && (
            <button
              ref={setDragRef}
              type="button"
              {...attributes}
              {...listeners}
              aria-label={`Drag ${m.name}`}
              title="Drag to move between groups"
              className={cn(
                'flex h-5 w-4 shrink-0 cursor-grab items-center justify-center rounded text-zinc-600 transition-opacity hover:text-zinc-300 focus-visible:opacity-100 active:cursor-grabbing',
                isBeingDragged ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
              )}
            >
              <GripVertical className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            role="checkbox"
            aria-label={`Select ${m.name}`}
            aria-checked={isSelected}
            onClick={(e) => onCheckboxClick(e, m.id, rowIdx)}
            className={cn(
              'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#05d7a0]',
              isSelected
                ? 'border-[#10b981] bg-[#10b981] text-zinc-950'
                : 'border-[#2e2e34] bg-[#09090b] hover:border-zinc-500',
            )}
          >
            {isSelected && <Check className="h-3 w-3 stroke-[2.5]" />}
          </button>
        </div>
      </td>
      <td className={cn('relative py-3 pr-4', indented ? 'pl-9' : 'px-4')}>
        {indented && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 left-[23px] top-0 w-px bg-[#222226]"
          />
        )}
        <Link
          to={`/monitors/${m.id}`}
          onClick={(e) => e.stopPropagation()}
          className="font-medium text-zinc-100 hover:text-[#05d7a0]"
        >
          {m.name}
        </Link>
        <div className="mt-0.5 flex items-center gap-2">
          <span className="max-w-xs truncate font-mono text-xs text-zinc-500">
            {targetSubtitle}
          </span>
          {flatGroupName && (
            <span className="shrink-0 rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.2 text-[10px] text-zinc-500">
              {flatGroupName}
            </span>
          )}
        </div>
      </td>
      <td className="px-4 py-3">
        <StatusBadge status={m.paused ? 'paused' : m.status} />
      </td>
      <td className="px-4 py-3">
        <span className="rounded border border-[#222226] bg-[#09090b] px-1.5 py-0.5 font-mono text-[11px] text-zinc-300">
          {MONITOR_TYPE_LABELS[m.type] ?? m.type}
        </span>
      </td>
      <td className="px-4 py-3 font-mono text-xs text-zinc-300">
        {m.lastResponseTimeMs !== null ? `${m.lastResponseTimeMs} ms` : '—'}
      </td>
      <td className="px-4 py-3 font-mono text-xs text-zinc-300">{formatUptime(m.uptime24h)}</td>
      <td className="px-4 py-3 text-xs text-zinc-400">{formatRelativeTime(m.lastCheckedAt)}</td>
      <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Monitor actions">
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {(ACTIVE_MONITOR_TYPES as readonly string[]).includes(m.type) && (
              <DropdownMenuItem onSelect={() => onCheckNow(m)}>
                <RefreshCw className="h-3.5 w-3.5" />
                Check Now
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => onTogglePause(m)}>
              {m.paused ? (
                <>
                  <Play className="h-3.5 w-3.5" />
                  Resume
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  Pause
                </>
              )}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onEdit(m)}>
              <Pencil className="h-3.5 w-3.5" />
              Edit
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-[#ef4444] focus:text-[#ef4444]"
              onSelect={() => onDelete(m)}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </td>
    </tr>
  );
}

function UngroupDropZone({ isHighlighted }: { isHighlighted: boolean }) {
  const { setNodeRef, isOver } = useDroppable({
    id: DROP_UNGROUP_ZONE_ID,
    data: { kind: 'ungroup', targetGroupId: null },
  });

  const active = isOver || isHighlighted;

  return (
    <div
      ref={setNodeRef}
      data-testid="drop-ungroup-zone"
      className={cn(
        'flex h-10 items-center justify-center gap-2 border-t border-dashed px-4 text-xs font-medium transition-colors',
        active
          ? 'border-[#05d7a0] bg-[#05d7a0]/10 text-[#05d7a0]'
          : 'border-[#2a2a30] bg-[#0c0c0e] text-zinc-400',
      )}
    >
      <FolderMinus className="h-3.5 w-3.5 shrink-0" />
      <span>Drop here to remove from group</span>
    </div>
  );
}

export function MonitorsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState<MonitorSortMode>('status_down');

  const [groupingMode, setGroupingMode] = useState<MonitorsGroupingMode>(() => {
    try {
      const saved = window.localStorage.getItem(GROUPING_STORAGE_KEY);
      if (saved === 'grouped' || saved === 'flat') return saved;
    } catch {
      // ignore storage errors
    }
    return 'grouped';
  });

  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>(
    loadPersistedCollapsedMap,
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(GROUPING_STORAGE_KEY, groupingMode);
    } catch {
      // ignore storage errors
    }
  }, [groupingMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem(TREE_COLLAPSE_STORAGE_KEY, JSON.stringify(collapsedMap));
    } catch {
      // ignore storage errors
    }
  }, [collapsedMap]);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<MonitorSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MonitorSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Lightweight Create (with optional monitor selection) / Rename / Delete Group dialogs
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupMonitorIds, setNewGroupMonitorIds] = useState<string[]>([]);
  const [creatingGroup, setCreatingGroup] = useState(false);

  const [renameGroupTarget, setRenameGroupTarget] = useState<MonitorGroup | null>(null);
  const [renameGroupName, setRenameGroupName] = useState('');
  const [savingGroupRename, setSavingGroupRename] = useState(false);

  const [deleteGroupTarget, setDeleteGroupTarget] = useState<MonitorGroup | null>(null);
  const [deletingGroup, setDeletingGroup] = useState(false);

  // Multi-select & bulk state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const lastClickedIdRef = useRef<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState<
    'check' | 'pause' | 'resume' | 'delete' | 'update' | 'move' | null
  >(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);

  // Bulk Edit form state (opt-in per field so untouched fields are preserved)
  const [applyAutoIncident, setApplyAutoIncident] = useState(false);
  const [bulkAutoIncident, setBulkAutoIncident] = useState(true);
  const [applyChannels, setApplyChannels] = useState(false);
  const [bulkChannelIds, setBulkChannelIds] = useState<string[]>([]);
  const [applyInterval, setApplyInterval] = useState(false);
  const [bulkIntervalSeconds, setBulkIntervalSeconds] = useState('60');
  const [applyGroup, setApplyGroup] = useState(false);
  const [bulkGroupId, setBulkGroupId] = useState<string>('none');

  // Sticky Bulk Action Bar smooth mount/unmount animation
  const [barShouldRender, setBarShouldRender] = useState(false);
  const [barVisible, setBarVisible] = useState(false);

  // Tree Drag & Drop active state
  const [activeDrag, setActiveDrag] = useState<ActiveDragState | null>(null);
  const [hoveredTarget, setHoveredTarget] = useState<HoveredDropTarget>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['monitors'],
    queryFn: () => apiRequest<{ monitors: MonitorSummary[] }>('/api/monitors'),
  });

  const { data: groupsData } = useQuery({
    queryKey: ['monitor-groups'],
    queryFn: () => apiRequest<{ groups: MonitorGroup[] }>('/api/monitor-groups'),
  });

  const { data: channelsData } = useQuery({
    queryKey: ['alert-channels'],
    queryFn: () => apiRequest<{ alertChannels: AlertChannelLite[] }>('/api/alert-channels'),
    enabled: bulkEditOpen,
  });

  const alertChannelOptions = useMemo<MultiSelectOption[]>(
    () =>
      (channelsData?.alertChannels ?? []).map((ch) => ({
        value: ch.id,
        label: ch.name,
        group: ch.type.toUpperCase(),
      })),
    [channelsData],
  );

  const monitors = data?.monitors ?? [];
  const monitorGroups = groupsData?.groups ?? [];
  const hasGroups = monitorGroups.length > 0;
  const isTreeMode = hasGroups && groupingMode === 'grouped';

  const monitorById = useMemo(
    () => new Map(monitors.map((m) => [m.id, m])),
    [monitors],
  );

  const groupNameById = useMemo(
    () => new Map(monitorGroups.map((g) => [g.id, g.name])),
    [monitorGroups],
  );

  const groupMonitorCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of monitors) {
      if (m.groupId) {
        map.set(m.groupId, (map.get(m.groupId) ?? 0) + 1);
      }
    }
    return map;
  }, [monitors]);

  // Options for "+ New Group" optional monitor picker (shows muted current group name as hint)
  const newGroupMonitorOptions = useMemo<MultiSelectOption[]>(
    () =>
      [...monitors]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((m) => ({
          value: m.id,
          label: m.name,
          hint: m.groupId ? groupNameById.get(m.groupId) : undefined,
        })),
    [monitors, groupNameById],
  );

  // Keep selection clean if monitors are deleted via SSE or another action
  useEffect(() => {
    if (selectedIds.size === 0) return;
    const valid = new Set(monitors.map((m) => m.id));
    let changed = false;
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (valid.has(id)) next.add(id);
      else changed = true;
    }
    if (changed) setSelectedIds(next);
  }, [monitors, selectedIds]);

  const hasActiveFilters =
    search.trim().length > 0 || typeFilter !== 'all' || statusFilter !== 'all';

  const resetFilters = () => {
    setSearch('');
    setTypeFilter('all');
    setStatusFilter('all');
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = monitors.filter((m) => {
      if (typeFilter !== 'all' && m.type !== typeFilter) return false;
      if (statusFilter !== 'all') {
        const effective = m.paused ? 'paused' : m.status;
        if (effective !== statusFilter) return false;
      }
      if (q) {
        const groupName = m.groupId ? (groupNameById.get(m.groupId) ?? '') : '';
        const target =
          `${m.name} ${m.url ?? ''} ${m.host ?? ''} ${m.config?.serviceName ?? ''} ${m.config?.agentName ?? ''} ${groupName}`.toLowerCase();
        if (!target.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'name_asc':
          return a.name.localeCompare(b.name);
        case 'latency_desc': {
          const la = a.lastResponseTimeMs ?? -1;
          const lb = b.lastResponseTimeMs ?? -1;
          if (la !== lb) return lb - la;
          return a.name.localeCompare(b.name);
        }
        case 'uptime_asc': {
          const ua = a.uptime24h ?? 101;
          const ub = b.uptime24h ?? 101;
          if (ua !== ub) return ua - ub;
          return a.name.localeCompare(b.name);
        }
        case 'last_checked': {
          const ca = a.lastCheckedAt ?? 0;
          const cb = b.lastCheckedAt ?? 0;
          if (ca !== cb) return cb - ca;
          return a.name.localeCompare(b.name);
        }
        case 'created_desc': {
          const ta = a.createdAt ?? 0;
          const tb = b.createdAt ?? 0;
          if (ta !== tb) return tb - ta;
          return a.name.localeCompare(b.name);
        }
        case 'created_asc': {
          const ta = a.createdAt ?? 0;
          const tb = b.createdAt ?? 0;
          if (ta !== tb) return ta - tb;
          return a.name.localeCompare(b.name);
        }
        case 'status_down':
        default: {
          const wa = statusSortWeight(a);
          const wb = statusSortWeight(b);
          if (wa !== wb) return wa - wb;
          return a.name.localeCompare(b.name);
        }
      }
    });
  }, [monitors, search, typeFilter, statusFilter, sortBy, groupNameById]);

  const { treeGroups, rootStandaloneMonitors } = useMemo(() => {
    if (!isTreeMode) {
      return { treeGroups: [] as TreeGroupRowData[], rootStandaloneMonitors: filtered };
    }

    const byGroup = new Map<string, MonitorSummary[]>();
    const standalone: MonitorSummary[] = [];

    for (const m of filtered) {
      if (m.groupId && groupNameById.has(m.groupId)) {
        const arr = byGroup.get(m.groupId) || [];
        arr.push(m);
        byGroup.set(m.groupId, arr);
      } else {
        standalone.push(m);
      }
    }

    const groupsList: TreeGroupRowData[] = [];
    for (const group of monitorGroups) {
      const list = byGroup.get(group.id) ?? [];
      if (list.length === 0 && hasActiveFilters) continue;

      let upCount = 0;
      let downCount = 0;
      let degradedCount = 0;
      let pausedCount = 0;
      let latencySum = 0;
      let latencyCount = 0;
      let uptimeSum = 0;
      let uptimeCount = 0;
      let lastCheckedAt: number | null = null;

      for (const m of list) {
        if (m.paused) {
          pausedCount += 1;
        } else {
          if (m.status === 'up') upCount += 1;
          else if (m.status === 'down') downCount += 1;
          else if (m.status === 'degraded') degradedCount += 1;

          if (m.lastResponseTimeMs !== null) {
            latencySum += m.lastResponseTimeMs;
            latencyCount += 1;
          }
        }
        if (m.uptime24h !== null) {
          uptimeSum += m.uptime24h;
          uptimeCount += 1;
        }
        if (m.lastCheckedAt !== null && (lastCheckedAt === null || m.lastCheckedAt > lastCheckedAt)) {
          lastCheckedAt = m.lastCheckedAt;
        }
      }

      groupsList.push({
        group,
        monitors: list,
        upCount,
        downCount,
        degradedCount,
        pausedCount,
        avgLatencyMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : null,
        avgUptime24h: uptimeCount > 0 ? Number((uptimeSum / uptimeCount).toFixed(2)) : null,
        lastCheckedAt,
      });
    }

    return { treeGroups: groupsList, rootStandaloneMonitors: standalone };
  }, [isTreeMode, filtered, monitorGroups, groupNameById, hasActiveFilters]);

  const isGroupCollapsed = (groupId: string, monitorCount: number): boolean => {
    if (hasActiveFilters && monitorCount > 0) return false;
    const explicit = collapsedMap[groupId];
    if (explicit !== undefined) return explicit;
    return monitorCount === 0;
  };

  const toggleGroupCollapsed = (groupId: string, monitorCount: number) => {
    const currentlyCollapsed = isGroupCollapsed(groupId, monitorCount);
    setCollapsedMap((prev) => ({
      ...prev,
      [groupId]: !currentlyCollapsed,
    }));
  };

  // Flat list of rendered monitor rows in exact visual top-to-bottom order (for Shift+Click)
  const orderedVisibleMonitors = useMemo(() => {
    if (!isTreeMode) return filtered;
    const flat: MonitorSummary[] = [];
    for (const g of treeGroups) {
      const collapsed =
        hasActiveFilters && g.monitors.length > 0
          ? false
          : collapsedMap[g.group.id] !== undefined
            ? collapsedMap[g.group.id]
            : g.monitors.length === 0;
      if (!collapsed) {
        flat.push(...g.monitors);
      }
    }
    flat.push(...rootStandaloneMonitors);
    return flat;
  }, [isTreeMode, filtered, treeGroups, rootStandaloneMonitors, collapsedMap, hasActiveFilters]);

  const visibleRowIndexMap = useMemo(
    () => new Map(orderedVisibleMonitors.map((m, idx) => [m.id, idx])),
    [orderedVisibleMonitors],
  );

  const selectedMonitors = useMemo(
    () => monitors.filter((m) => selectedIds.has(m.id)),
    [monitors, selectedIds],
  );
  const selectedCount = selectedMonitors.length;

  const visibleSelectedCount = useMemo(
    () => filtered.reduce((acc, m) => acc + (selectedIds.has(m.id) ? 1 : 0), 0),
    [filtered, selectedIds],
  );
  const allVisibleSelected = filtered.length > 0 && visibleSelectedCount === filtered.length;
  const someVisibleSelected = visibleSelectedCount > 0 && visibleSelectedCount < filtered.length;

  const hasPausedSelected = selectedMonitors.some((m) => m.paused);
  const hasRunningSelected = selectedMonitors.some((m) => !m.paused);
  const selectedAgentCount = selectedMonitors.filter(
    (m) => m.type === 'agent_docker' || m.type === 'agent_systemd',
  ).length;

  // Smooth slide+fade transition for sticky Bulk Action Bar
  useEffect(() => {
    if (selectedCount > 0) {
      setBarShouldRender(true);
      const rafId = window.requestAnimationFrame(() => setBarVisible(true));
      return () => window.cancelAnimationFrame(rafId);
    }
    setBarVisible(false);
    const timer = window.setTimeout(() => setBarShouldRender(false), 200);
    return () => window.clearTimeout(timer);
  }, [selectedCount]);

  // Esc clears selection when no modal is open
  useEffect(() => {
    if (selectedCount === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !dialogOpen &&
        !bulkEditOpen &&
        !bulkDeleteOpen &&
        !deleteTarget &&
        !createGroupOpen &&
        !renameGroupTarget &&
        !deleteGroupTarget &&
        !activeDrag
      ) {
        setSelectedIds(new Set());
        lastClickedIdRef.current = null;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    selectedCount,
    dialogOpen,
    bulkEditOpen,
    bulkDeleteOpen,
    deleteTarget,
    createGroupOpen,
    renameGroupTarget,
    deleteGroupTarget,
    activeDrag,
  ]);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    lastClickedIdRef.current = null;
  }, []);

  const handleToggleAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const m of filtered) next.delete(m.id);
      } else {
        for (const m of filtered) next.add(m.id);
      }
      return next;
    });
    lastClickedIdRef.current = null;
  };

  const handleToggleGroupSelection = (groupMonitors: MonitorSummary[]) => {
    if (groupMonitors.length === 0) return;
    const allSelected = groupMonitors.every((m) => selectedIds.has(m.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        for (const m of groupMonitors) next.delete(m.id);
      } else {
        for (const m of groupMonitors) next.add(m.id);
      }
      return next;
    });
    lastClickedIdRef.current = null;
  };

  const handleRowCheckboxClick = useCallback(
    (e: MouseEvent, monitorId: string, rowIdx: number) => {
      e.stopPropagation();
      const isShift = e.shiftKey;
      const anchorId = lastClickedIdRef.current;

      if (isShift && anchorId) {
        const anchorIdx = orderedVisibleMonitors.findIndex((m) => m.id === anchorId);
        if (anchorIdx !== -1 && rowIdx !== -1) {
          const start = Math.min(anchorIdx, rowIdx);
          const end = Math.max(anchorIdx, rowIdx);
          setSelectedIds((prev) => {
            const next = new Set(prev);
            for (let i = start; i <= end; i++) {
              next.add(orderedVisibleMonitors[i].id);
            }
            return next;
          });
          lastClickedIdRef.current = monitorId;
          return;
        }
      }

      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(monitorId)) next.delete(monitorId);
        else next.add(monitorId);
        return next;
      });
      lastClickedIdRef.current = monitorId;
    },
    [orderedVisibleMonitors],
  );

  const handleRowNavigate = useCallback(
    (e: MouseEvent<HTMLTableRowElement>, monitorId: string) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, a, [role="checkbox"], [role="menuitem"], input')) {
        return;
      }
      navigate(`/monitors/${monitorId}`);
    },
    [navigate],
  );

  // Optimistic group move (shared by Drag & Drop and quick Move to Group)
  const moveMonitorsToGroupOptimistic = useCallback(
    async (
      ids: string[],
      targetGroupId: string | null,
      options?: { clearSelectionAfter?: boolean; useBulkBusy?: boolean },
    ) => {
      const uniqueIds = Array.from(new Set(ids));
      const effectiveIds = uniqueIds.filter(
        (id) => (monitorById.get(id)?.groupId ?? null) !== targetGroupId,
      );
      if (effectiveIds.length === 0) return;

      const prevCache = queryClient.getQueryData<{ monitors: MonitorSummary[] }>(['monitors']);
      const effectiveSet = new Set(effectiveIds);

      // Synchronous optimistic cache update (zero teleport)
      queryClient.setQueryData<{ monitors: MonitorSummary[] }>(['monitors'], (old) =>
        old
          ? {
              ...old,
              monitors: old.monitors.map((m) =>
                effectiveSet.has(m.id) ? { ...m, groupId: targetGroupId } : m,
              ),
            }
          : old,
      );

      // Automatically expand destination group so dropped/moved monitors are immediately visible
      if (targetGroupId !== null) {
        setCollapsedMap((prev) => ({ ...prev, [targetGroupId]: false }));
      }

      if (options?.clearSelectionAfter) {
        clearSelection();
      }
      if (options?.useBulkBusy) {
        setBulkBusy('move');
      }

      try {
        if (effectiveIds.length === 1) {
          await apiRequest(`/api/monitors/${effectiveIds[0]}`, {
            method: 'PATCH',
            body: JSON.stringify({ groupId: targetGroupId }),
          });
        } else {
          await apiRequest<BulkActionResponse>('/api/monitors/bulk', {
            method: 'POST',
            body: JSON.stringify({
              ids: effectiveIds,
              action: 'update',
              payload: { groupId: targetGroupId },
            }),
          });
        }

        if (targetGroupId !== null) {
          const targetName = groupNameById.get(targetGroupId) ?? 'group';
          if (effectiveIds.length === 1) {
            const monName = monitorById.get(effectiveIds[0])?.name ?? 'Monitor';
            notify.success(`Moved "${monName}" to ${targetName}`);
          } else {
            notify.success(`Moved ${effectiveIds.length} monitors to ${targetName}`);
          }
        } else if (effectiveIds.length === 1) {
          const monName = monitorById.get(effectiveIds[0])?.name ?? 'Monitor';
          notify.success(`Removed "${monName}" from group`);
        } else {
          notify.success(`Removed ${effectiveIds.length} monitors from group`);
        }
      } catch (err) {
        // Roll back to previous snapshot on error
        if (prevCache) {
          queryClient.setQueryData(['monitors'], prevCache);
        }
        notify.error(err instanceof Error ? err.message : 'Failed to move monitors');
      } finally {
        if (options?.useBulkBusy) {
          setBulkBusy(null);
        }
      }
    },
    [monitorById, groupNameById, queryClient, clearSelection],
  );

  // Tree Drag & Drop handlers
  const handleTreeDragStart = (event: DragStartEvent) => {
    const monitorId = event.active.data.current?.monitorId as string | undefined;
    if (!monitorId) return;
    const leadMonitor = monitorById.get(monitorId);
    if (!leadMonitor) return;

    const movingIds =
      selectedIds.has(monitorId) && selectedIds.size > 1
        ? Array.from(selectedIds).filter((id) => monitorById.has(id))
        : [monitorId];

    const hasGroupedInBatch = movingIds.some((id) => Boolean(monitorById.get(id)?.groupId));
    setActiveDrag({ leadMonitor, movingIds, hasGroupedInBatch });
    setHoveredTarget(null);
  };

  const resolveDropTarget = (
    over: DragOverEvent['over'] | DragEndEvent['over'],
    dragState: ActiveDragState | null,
  ): HoveredDropTarget => {
    if (!over || !dragState) return null;
    const data = over.data.current as
      | { kind?: 'group' | 'ungroup'; targetGroupId?: string | null }
      | undefined;
    if (!data?.kind) return null;

    if (data.kind === 'group' && typeof data.targetGroupId === 'string') {
      return { kind: 'group', groupId: data.targetGroupId };
    }
    if (data.kind === 'ungroup' && dragState.hasGroupedInBatch) {
      return { kind: 'ungroup', targetId: String(over.id) };
    }
    return null;
  };

  const handleTreeDragOver = (event: DragOverEvent) => {
    const next = resolveDropTarget(event.over, activeDrag);
    setHoveredTarget((prev) => {
      if (prev === null && next === null) return prev;
      if (prev?.kind === 'ungroup' && next?.kind === 'ungroup' && prev.targetId === next.targetId) {
        return prev;
      }
      if (prev?.kind === 'group' && next?.kind === 'group' && prev.groupId === next.groupId) {
        return prev;
      }
      return next;
    });
  };

  const handleTreeDragEnd = (event: DragEndEvent) => {
    const dragState = activeDrag;
    const target = resolveDropTarget(event.over, dragState);

    setActiveDrag(null);
    setHoveredTarget(null);

    if (!dragState || !target) return;

    const targetGroupId = target.kind === 'group' ? target.groupId : null;
    void moveMonitorsToGroupOptimistic(dragState.movingIds, targetGroupId, {
      clearSelectionAfter: dragState.movingIds.length > 1,
    });
  };

  const handleTreeDragCancel = () => {
    setActiveDrag(null);
    setHoveredTarget(null);
  };

  // Monitor Group CRUD handlers
  const handleCreateGroup = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newGroupName.trim();
    if (!trimmed) return;
    setCreatingGroup(true);
    try {
      const createdRes = await apiRequest<{ group: MonitorGroup }>('/api/monitor-groups', {
        method: 'POST',
        body: JSON.stringify({ name: trimmed }),
      });

      const createdGroup = createdRes.group;
      const assignedIds = [...newGroupMonitorIds];

      if (assignedIds.length > 0 && createdGroup?.id) {
        await apiRequest<BulkActionResponse>('/api/monitors/bulk', {
          method: 'POST',
          body: JSON.stringify({
            ids: assignedIds,
            action: 'update',
            payload: { groupId: createdGroup.id },
          }),
        });
        setCollapsedMap((prev) => ({ ...prev, [createdGroup.id]: false }));
        if (selectedIds.size > 0) {
          clearSelection();
        }
      }

      setNewGroupName('');
      setNewGroupMonitorIds([]);
      setCreateGroupOpen(false);

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['monitor-groups'] }),
        ...(assignedIds.length > 0 ? [queryClient.invalidateQueries({ queryKey: ['monitors'] })] : []),
      ]);

      if (assignedIds.length > 0) {
        notify.success(
          `Created "${createdGroup.name}" with ${assignedIds.length} monitor${assignedIds.length === 1 ? '' : 's'}`,
        );
      } else {
        notify.success(`Monitor group "${createdGroup.name}" created`);
      }
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to create group');
    } finally {
      setCreatingGroup(false);
    }
  };

  const handleRenameGroupSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!renameGroupTarget || !renameGroupName.trim()) return;
    setSavingGroupRename(true);
    try {
      await apiRequest(`/api/monitor-groups/${renameGroupTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: renameGroupName.trim() }),
      });
      setRenameGroupTarget(null);
      setRenameGroupName('');
      await queryClient.invalidateQueries({ queryKey: ['monitor-groups'] });
      notify.success('Monitor group renamed');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to rename group');
    } finally {
      setSavingGroupRename(false);
    }
  };

  const handleConfirmDeleteGroup = async () => {
    if (!deleteGroupTarget) return;
    setDeletingGroup(true);
    try {
      const deletedId = deleteGroupTarget.id;
      await apiRequest(`/api/monitor-groups/${deletedId}`, { method: 'DELETE' });
      setCollapsedMap((prev) => {
        if (!(deletedId in prev)) return prev;
        const next = { ...prev };
        delete next[deletedId];
        return next;
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['monitor-groups'] }),
        queryClient.invalidateQueries({ queryKey: ['monitors'] }),
      ]);
      notify.success('Monitor group deleted (monitors preserved)');
      setDeleteGroupTarget(null);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to delete group');
    } finally {
      setDeletingGroup(false);
    }
  };

  const handleTogglePause = useCallback(
    async (m: MonitorSummary) => {
      try {
        await apiRequest(`/api/monitors/${m.id}/pause`, { method: 'POST' });
        await queryClient.invalidateQueries({ queryKey: ['monitors'] });
        notify.success(m.paused ? 'Monitor resumed' : 'Monitor paused');
      } catch (err) {
        notify.error(err instanceof Error ? err.message : 'Action failed');
      }
    },
    [queryClient],
  );

  const handleCheckNow = useCallback(
    async (m: MonitorSummary) => {
      try {
        await apiRequest(`/api/monitors/${m.id}/check-now`, { method: 'POST' });
        await queryClient.invalidateQueries({ queryKey: ['monitors'] });
        notify.success('Check completed');
      } catch (err) {
        notify.error(err instanceof Error ? err.message : 'Check failed');
      }
    },
    [queryClient],
  );

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/monitors/${deleteTarget.id}`, { method: 'DELETE' });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['monitors'] }),
        queryClient.invalidateQueries({ queryKey: ['agents'] }),
      ]);
      notify.success('Monitor deleted');
      setDeleteTarget(null);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  const runBulkAction = async (action: 'check' | 'pause' | 'resume' | 'delete') => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkBusy(action);
    try {
      const res = await apiRequest<BulkActionResponse>('/api/monitors/bulk', {
        method: 'POST',
        body: JSON.stringify({ ids, action }),
      });

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['monitors'] }),
        ...(action === 'delete' ? [queryClient.invalidateQueries({ queryKey: ['agents'] })] : []),
      ]);

      if (action === 'check') {
        if (res.affected === 0 && res.skipped > 0) {
          notify.info(
            `Skipped ${res.skipped} monitor${res.skipped === 1 ? '' : 's'} (agent, passive, or paused)`,
          );
        } else if (res.skipped > 0) {
          notify.success(
            `Checked ${res.affected} monitor${res.affected === 1 ? '' : 's'} (${res.skipped} agent/passive skipped)`,
          );
        } else {
          notify.success(`Checked ${res.affected} monitor${res.affected === 1 ? '' : 's'}`);
        }
      } else if (action === 'pause') {
        notify.success(`Paused ${res.affected} monitor${res.affected === 1 ? '' : 's'}`);
      } else if (action === 'resume') {
        notify.success(`Resumed ${res.affected} monitor${res.affected === 1 ? '' : 's'}`);
      } else if (action === 'delete') {
        notify.success(`Deleted ${res.affected} monitor${res.affected === 1 ? '' : 's'}`);
        setBulkDeleteOpen(false);
      }

      clearSelection();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Bulk action failed');
    } finally {
      setBulkBusy(null);
    }
  };

  const openBulkEdit = () => {
    setApplyAutoIncident(false);
    setBulkAutoIncident(true);
    setApplyChannels(false);
    setBulkChannelIds([]);
    setApplyInterval(false);
    setBulkIntervalSeconds('60');
    setApplyGroup(false);
    setBulkGroupId('none');
    setBulkEditOpen(true);
  };

  const handleBulkEditSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;

    const payload: {
      autoIncident?: boolean;
      alertChannelIds?: string[] | null;
      intervalSeconds?: number;
      groupId?: string | null;
    } = {};
    if (applyAutoIncident) payload.autoIncident = bulkAutoIncident;
    if (applyChannels) payload.alertChannelIds = bulkChannelIds.length > 0 ? bulkChannelIds : null;
    if (applyInterval) {
      payload.intervalSeconds = Math.max(10, Math.min(86400, Number(bulkIntervalSeconds) || 60));
    }
    if (applyGroup) {
      payload.groupId = bulkGroupId === 'none' ? null : bulkGroupId;
    }

    if (Object.keys(payload).length === 0) {
      notify.info('Enable at least one setting to apply');
      return;
    }

    setBulkBusy('update');
    try {
      const res = await apiRequest<BulkActionResponse>('/api/monitors/bulk', {
        method: 'POST',
        body: JSON.stringify({ ids, action: 'update', payload }),
      });
      await queryClient.invalidateQueries({ queryKey: ['monitors'] });
      if (applyInterval && res.skipped > 0) {
        notify.success(
          `Updated ${res.affected} monitor${res.affected === 1 ? '' : 's'} (interval skipped for ${res.skipped} agent monitor${res.skipped === 1 ? '' : 's'})`,
        );
      } else {
        notify.success(`Updated ${res.affected} monitor${res.affected === 1 ? '' : 's'}`);
      }
      setBulkEditOpen(false);
      clearSelection();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Bulk update failed');
    } finally {
      setBulkBusy(null);
    }
  };

  const movingIdSet = useMemo(
    () => new Set(activeDrag?.movingIds ?? []),
    [activeDrag],
  );

  const hasAnyTableRows = isTreeMode
    ? treeGroups.length > 0 || rootStandaloneMonitors.length > 0
    : filtered.length > 0;

  const tableContent = (
    <div
      data-testid={isTreeMode ? 'monitors-tree-table' : 'monitors-flat-table'}
      className="overflow-hidden rounded-lg border border-[#222226] bg-[#111113]"
    >
      {isLoading ? (
        <div className="flex items-center justify-center py-14">
          <Spinner className="text-[#05d7a0]" />
        </div>
      ) : monitors.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-4 py-14 text-center">
          <Activity className="h-8 w-8 text-zinc-600" />
          <h3 className="mt-3 text-sm font-medium text-zinc-200">No monitors yet</h3>
          <p className="mt-1 max-w-sm text-xs text-zinc-500">
            Start monitoring your APIs, servers, DNS records, or cron jobs in seconds.
          </p>
          <Button
            className="mt-4"
            onClick={() => {
              setEditing(null);
              setDialogOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            Add Monitor
          </Button>
        </div>
      ) : !hasAnyTableRows ? (
        <div className="py-12 text-center text-sm text-zinc-500">
          No monitors match your filters.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#222226] text-[10px] uppercase tracking-wider text-zinc-500">
              <tr>
                <th className={cn(isTreeMode ? 'w-14 px-2.5 py-2.5' : 'w-10 px-3 py-2.5')}>
                  <div className="flex items-center gap-1.5">
                    {isTreeMode && <span className="w-4 shrink-0" aria-hidden="true" />}
                    <button
                      type="button"
                      role="checkbox"
                      aria-label={
                        allVisibleSelected
                          ? 'Deselect all visible monitors'
                          : 'Select all visible monitors'
                      }
                      aria-checked={
                        allVisibleSelected ? true : someVisibleSelected ? 'mixed' : false
                      }
                      onClick={handleToggleAllVisible}
                      className={cn(
                        'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#05d7a0]',
                        allVisibleSelected || someVisibleSelected
                          ? 'border-[#10b981] bg-[#10b981] text-zinc-950'
                          : 'border-[#2e2e34] bg-[#09090b] hover:border-zinc-500',
                      )}
                    >
                      {allVisibleSelected ? (
                        <Check className="h-3 w-3 stroke-[2.5]" />
                      ) : someVisibleSelected ? (
                        <Minus className="h-3 w-3 stroke-[2.5]" />
                      ) : null}
                    </button>
                  </div>
                </th>
                <th className="px-4 py-2.5 font-medium">Name</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Type</th>
                <th className="px-4 py-2.5 font-medium">Latency</th>
                <th className="px-4 py-2.5 font-medium">24h Uptime</th>
                <th className="px-4 py-2.5 font-medium">Last Check</th>
                <th className="px-4 py-2.5 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#222226]">
              {isTreeMode ? (
                <>
                  {treeGroups.map((g) => {
                    const count = g.monitors.length;
                    const collapsed = isGroupCollapsed(g.group.id, count);
                    const grpSelectedCount = g.monitors.reduce(
                      (acc, m) => acc + (selectedIds.has(m.id) ? 1 : 0),
                      0,
                    );
                    const grpAllSelected = count > 0 && grpSelectedCount === count;
                    const grpSomeSelected = grpSelectedCount > 0 && grpSelectedCount < count;
                    const isGroupDropHighlighted =
                      hoveredTarget?.kind === 'group' && hoveredTarget.groupId === g.group.id;

                    return (
                      <Fragment key={g.group.id}>
                        <DroppableGroupRow
                          data={g}
                          collapsed={collapsed}
                          allSelected={grpAllSelected}
                          someSelected={grpSomeSelected}
                          isDropHighlighted={isGroupDropHighlighted}
                          onToggleCollapse={() => toggleGroupCollapsed(g.group.id, count)}
                          onToggleSelect={() => handleToggleGroupSelection(g.monitors)}
                          onRename={() => {
                            setRenameGroupTarget(g.group);
                            setRenameGroupName(g.group.name);
                          }}
                          onDelete={() => setDeleteGroupTarget(g.group)}
                        />

                        {!collapsed &&
                          (count === 0 ? (
                            <DroppableEmptyGroupRow
                              groupId={g.group.id}
                              isDropHighlighted={isGroupDropHighlighted}
                            />
                          ) : (
                            g.monitors.map((m) => (
                              <MonitorTableRow
                                key={m.id}
                                monitor={m}
                                indented={true}
                                isTreeMode={true}
                                isSelected={selectedIds.has(m.id)}
                                isBeingDragged={movingIdSet.has(m.id)}
                                isUngroupDropHighlighted={false}
                                rowIdx={visibleRowIndexMap.get(m.id) ?? -1}
                                flatGroupName={null}
                                onNavigate={handleRowNavigate}
                                onCheckboxClick={handleRowCheckboxClick}
                                onCheckNow={(mon) => void handleCheckNow(mon)}
                                onTogglePause={(mon) => void handleTogglePause(mon)}
                                onEdit={(mon) => {
                                  setEditing(mon);
                                  setDialogOpen(true);
                                }}
                                onDelete={setDeleteTarget}
                              />
                            ))
                          ))}
                      </Fragment>
                    );
                  })}

                  {/* Root-level standalone monitors */}
                  {rootStandaloneMonitors.map((m) => (
                    <MonitorTableRow
                      key={m.id}
                      monitor={m}
                      indented={false}
                      isTreeMode={true}
                      isSelected={selectedIds.has(m.id)}
                      isBeingDragged={movingIdSet.has(m.id)}
                      isUngroupDropHighlighted={
                        Boolean(activeDrag?.hasGroupedInBatch) &&
                        hoveredTarget?.kind === 'ungroup' &&
                        hoveredTarget.targetId === `drop-root:${m.id}`
                      }
                      rowIdx={visibleRowIndexMap.get(m.id) ?? -1}
                      flatGroupName={null}
                      onNavigate={handleRowNavigate}
                      onCheckboxClick={handleRowCheckboxClick}
                      onCheckNow={(mon) => void handleCheckNow(mon)}
                      onTogglePause={(mon) => void handleTogglePause(mon)}
                      onEdit={(mon) => {
                        setEditing(mon);
                        setDialogOpen(true);
                      }}
                      onDelete={setDeleteTarget}
                    />
                  ))}
                </>
              ) : (
                filtered.map((m) => (
                  <MonitorTableRow
                    key={m.id}
                    monitor={m}
                    indented={false}
                    isTreeMode={false}
                    isSelected={selectedIds.has(m.id)}
                    isBeingDragged={false}
                    isUngroupDropHighlighted={false}
                    rowIdx={visibleRowIndexMap.get(m.id) ?? -1}
                    flatGroupName={
                      m.groupId && groupNameById.has(m.groupId)
                        ? (groupNameById.get(m.groupId) ?? null)
                        : null
                    }
                    onNavigate={handleRowNavigate}
                    onCheckboxClick={handleRowCheckboxClick}
                    onCheckNow={(mon) => void handleCheckNow(mon)}
                    onTogglePause={(mon) => void handleTogglePause(mon)}
                    onEdit={(mon) => {
                      setEditing(mon);
                      setDialogOpen(true);
                    }}
                    onDelete={setDeleteTarget}
                  />
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Subtle Ungroup Drop Rail (only revealed at table bottom when dragging grouped monitors) */}
      {isTreeMode && activeDrag?.hasGroupedInBatch && (
        <UngroupDropZone
          isHighlighted={
            hoveredTarget?.kind === 'ungroup' && hoveredTarget.targetId === DROP_UNGROUP_ZONE_ID
          }
        />
      )}
    </div>
  );

  return (
    <div className="flex flex-1 flex-col space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">Monitors</h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            HTTP/HTTPS, TCP, DNS, ICMP Ping, Docker, Databases, MQTT, gRPC, Push, Incoming Webhooks, and Remote Agents.
          </p>
        </div>

        <Button
          type="button"
          variant="secondary"
          className="h-9"
          onClick={() => {
            setNewGroupName('');
            setNewGroupMonitorIds([]);
            setCreateGroupOpen(true);
          }}
        >
          <Plus className="h-3.5 w-3.5" />
          New Group
        </Button>
      </div>

      {/* Clean Single-Row h-9 Filter, Sort & Tree/Flat Toolbar */}
      {monitors.length > 0 && (
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search monitors..."
              className="h-9 pl-9 text-xs"
            />
          </div>

          <div className="w-36 shrink-0">
            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger>
                <SelectValue placeholder="All Types" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Types</SelectItem>
                <SelectItem value="http">HTTP / HTTPS</SelectItem>
                <SelectItem value="tcp">TCP Port</SelectItem>
                <SelectItem value="dns">DNS Record</SelectItem>
                <SelectItem value="ping">ICMP Ping</SelectItem>
                <SelectItem value="docker">Docker Container</SelectItem>
                <SelectItem value="postgres">PostgreSQL</SelectItem>
                <SelectItem value="mysql">MySQL / MariaDB</SelectItem>
                <SelectItem value="redis">Redis</SelectItem>
                <SelectItem value="mongodb">MongoDB</SelectItem>
                <SelectItem value="mssql">MSSQL</SelectItem>
                <SelectItem value="mqtt">MQTT Broker</SelectItem>
                <SelectItem value="grpc">gRPC Health</SelectItem>
                <SelectItem value="push">Push Heartbeat</SelectItem>
                <SelectItem value="webhook">Incoming Webhook</SelectItem>
                <SelectItem value="agent_docker">Docker (Agent)</SelectItem>
                <SelectItem value="agent_systemd">systemd (Agent)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="w-36 shrink-0">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger>
                <SelectValue placeholder="All Statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="up">Up</SelectItem>
                <SelectItem value="degraded">Degraded</SelectItem>
                <SelectItem value="down">Down</SelectItem>
                <SelectItem value="maintenance">Maintenance</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="paused">Paused</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="shrink-0">
            <Select value={sortBy} onValueChange={(v) => setSortBy(v as MonitorSortMode)}>
              <SelectTrigger className="w-auto min-w-[224px] gap-2 whitespace-nowrap [&>span]:overflow-visible [&>span]:text-clip">
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  <SelectValue />
                </span>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="created_desc">Sort: Newest Created</SelectItem>
                <SelectItem value="created_asc">Sort: Oldest Created</SelectItem>
                <SelectItem value="status_down">Sort: Status (Down First)</SelectItem>
                <SelectItem value="name_asc">Sort: Name (A–Z)</SelectItem>
                <SelectItem value="latency_desc">Sort: Latency (Slowest)</SelectItem>
                <SelectItem value="uptime_asc">Sort: 24h Uptime (Lowest)</SelectItem>
                <SelectItem value="last_checked">Sort: Last Checked</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {hasGroups && (
            <div
              role="group"
              aria-label="Monitor layout view"
              className="inline-flex h-9 shrink-0 items-center rounded-md border border-[#222226] bg-[#111113] p-0.5"
            >
              <button
                type="button"
                title="Tree view (grouped)"
                aria-label="Tree view"
                aria-pressed={groupingMode === 'grouped'}
                onClick={() => setGroupingMode('grouped')}
                className={cn(
                  'inline-flex h-7 w-7 items-center justify-center rounded transition-colors',
                  groupingMode === 'grouped'
                    ? 'border border-[#2e2e36] bg-[#1c1c21] text-zinc-100'
                    : 'border border-transparent text-zinc-400 hover:text-zinc-200',
                )}
              >
                <FolderTree className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Flat table view"
                aria-label="Flat view"
                aria-pressed={groupingMode === 'flat'}
                onClick={() => setGroupingMode('flat')}
                className={cn(
                  'inline-flex h-7 w-7 items-center justify-center rounded transition-colors',
                  groupingMode === 'flat'
                    ? 'border border-[#2e2e36] bg-[#1c1c21] text-zinc-100'
                    : 'border border-transparent text-zinc-400 hover:text-zinc-200',
                )}
              >
                <List className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {hasActiveFilters && (
            <Button
              type="button"
              variant="ghost"
              onClick={resetFilters}
              className="h-9 shrink-0 px-2.5 text-xs text-zinc-400 hover:text-zinc-100"
            >
              <X className="h-3.5 w-3.5" />
              Reset
            </Button>
          )}
        </div>
      )}

      {/* Single Unified Indented Tree Table wrapped in DndContext when in Tree Mode */}
      {isTreeMode ? (
        <DndContext
          sensors={sensors}
          collisionDetection={pointerWithin}
          measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
          onDragStart={handleTreeDragStart}
          onDragOver={handleTreeDragOver}
          onDragEnd={handleTreeDragEnd}
          onDragCancel={handleTreeDragCancel}
        >
          {tableContent}

          <DragOverlay dropAnimation={null}>
            {activeDrag ? (
              <div
                data-testid="monitor-drag-overlay"
                className="inline-flex h-10 max-w-xs items-center gap-2.5 rounded-lg border border-[#05d7a0]/50 bg-[#141417] px-3 py-2 text-xs shadow-2xl shadow-black/80"
              >
                <GripVertical className="h-3.5 w-3.5 shrink-0 text-[#05d7a0]" />
                {activeDrag.movingIds.length > 1 ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-zinc-100">
                    <span>Moving</span>
                    <span className="rounded border border-[#05d7a0]/35 bg-[#05d7a0]/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#05d7a0]">
                      {activeDrag.movingIds.length} monitors
                    </span>
                  </span>
                ) : (
                  <>
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{
                        backgroundColor: getStatusStyle(
                          activeDrag.leadMonitor.paused
                            ? 'paused'
                            : activeDrag.leadMonitor.status,
                        ).hex,
                      }}
                    />
                    <span className="truncate font-medium text-zinc-100">
                      {activeDrag.leadMonitor.name}
                    </span>
                  </>
                )}
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      ) : (
        tableContent
      )}

      {/* Sticky Bottom Bulk Action Bar (with One-Click Move to Group) */}
      {barShouldRender && (
        <div
          role="region"
          aria-label="Bulk monitor actions"
          className={cn(
            'sticky bottom-5 z-40 !mt-auto pt-6 transition-all duration-200 ease-out',
            barVisible
              ? 'translate-y-0 opacity-100'
              : 'pointer-events-none translate-y-3 opacity-0',
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#2a2a30] bg-[#141417] px-5 py-3 shadow-2xl">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center rounded-md border border-[#05d7a0]/30 bg-[#05d7a0]/15 px-2.5 py-1 font-mono text-xs font-semibold text-[#05d7a0]">
                {selectedCount} selected
              </span>
              <button
                type="button"
                disabled={bulkBusy !== null}
                onClick={clearSelection}
                className="inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-xs font-medium text-zinc-400 transition-colors hover:bg-[#1e1e23] hover:text-zinc-100 disabled:pointer-events-none disabled:opacity-50"
              >
                <X className="h-3.5 w-3.5" />
                Clear
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={bulkBusy !== null}
                onClick={() => void runBulkAction('check')}
                className="h-9"
              >
                {bulkBusy === 'check' ? <Spinner /> : <RefreshCw className="h-3.5 w-3.5" />}
                Check Now
              </Button>

              {hasRunningSelected && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={bulkBusy !== null}
                  onClick={() => void runBulkAction('pause')}
                  className="h-9"
                >
                  {bulkBusy === 'pause' ? <Spinner /> : <Pause className="h-3.5 w-3.5" />}
                  Pause
                </Button>
              )}

              {hasPausedSelected && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={bulkBusy !== null}
                  onClick={() => void runBulkAction('resume')}
                  className="h-9"
                >
                  {bulkBusy === 'resume' ? <Spinner /> : <Play className="h-3.5 w-3.5" />}
                  Resume
                </Button>
              )}

              {/* One-Click Move to Group Dropdown */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={bulkBusy !== null}
                    className="h-9"
                  >
                    {bulkBusy === 'move' ? <Spinner /> : <FolderInput className="h-3.5 w-3.5" />}
                    Move to Group
                    <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="end" className="min-w-[13rem]">
                  {monitorGroups.length === 0 ? (
                    <DropdownMenuItem
                      onSelect={() => {
                        setNewGroupName('');
                        setNewGroupMonitorIds(Array.from(selectedIds));
                        setCreateGroupOpen(true);
                      }}
                    >
                      <Plus className="h-3.5 w-3.5 text-[#05d7a0]" />
                      Create new group...
                    </DropdownMenuItem>
                  ) : (
                    <>
                      {monitorGroups.map((g) => (
                        <DropdownMenuItem
                          key={g.id}
                          onSelect={() =>
                            void moveMonitorsToGroupOptimistic(Array.from(selectedIds), g.id, {
                              clearSelectionAfter: true,
                              useBulkBusy: true,
                            })
                          }
                          className="justify-between text-xs"
                        >
                          <span className="truncate">{g.name}</span>
                          <span className="ml-2 font-mono text-[11px] text-zinc-500">
                            {groupMonitorCountMap.get(g.id) ?? 0}
                          </span>
                        </DropdownMenuItem>
                      ))}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onSelect={() =>
                          void moveMonitorsToGroupOptimistic(Array.from(selectedIds), null, {
                            clearSelectionAfter: true,
                            useBulkBusy: true,
                          })
                        }
                        className="text-xs text-zinc-300"
                      >
                        <FolderMinus className="h-3.5 w-3.5 text-zinc-400" />
                        Remove from group
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>

              <Button
                type="button"
                variant="secondary"
                disabled={bulkBusy !== null}
                onClick={openBulkEdit}
                className="h-9"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Bulk Edit
              </Button>

              <Button
                type="button"
                variant="destructive"
                disabled={bulkBusy !== null}
                onClick={() => setBulkDeleteOpen(true)}
                className="h-9"
              >
                {bulkBusy === 'delete' ? <Spinner /> : <Trash2 className="h-3.5 w-3.5" />}
                Delete
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Single Monitor Create / Edit Dialog */}
      <MonitorFormDialog open={dialogOpen} onOpenChange={setDialogOpen} editMonitor={editing} />

      {/* Bulk Edit Dialog */}
      <Dialog open={bulkEditOpen} onOpenChange={setBulkEditOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Bulk Edit ({selectedCount} monitors)</DialogTitle>
            <DialogDescription>
              Toggle only the fields you want to update. Unchecked fields keep each monitor&apos;s existing settings.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={handleBulkEditSubmit}
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <DialogBody>
              <div className="space-y-4">
                {/* Auto-create Incidents */}
                <div className="space-y-2.5 rounded-lg border border-[#222226] bg-[#09090b] p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-zinc-200">
                      Update Auto-create Incidents
                    </span>
                    <Switch checked={applyAutoIncident} onCheckedChange={setApplyAutoIncident} />
                  </div>
                  {applyAutoIncident && (
                    <FormToggleField
                      label="Auto-create Incidents"
                      checked={bulkAutoIncident}
                      onCheckedChange={setBulkAutoIncident}
                      helpText="Automatically open and resolve linked status page incidents."
                    />
                  )}
                </div>

                {/* Alert Channels */}
                <div className="space-y-2.5 rounded-lg border border-[#222226] bg-[#09090b] p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-zinc-200">
                      Update Alert Channels
                    </span>
                    <Switch checked={applyChannels} onCheckedChange={setApplyChannels} />
                  </div>
                  {applyChannels && (
                    <div className="space-y-1.5">
                      <Label>Alert Channels</Label>
                      <MultiSelectDropdown
                        options={alertChannelOptions}
                        selected={bulkChannelIds}
                        onChange={setBulkChannelIds}
                        emptySelectionLabel="All active alert channels (default)"
                        emptyOptionsText="No alert channels configured yet."
                        searchPlaceholder="Search alert channels..."
                      />
                    </div>
                  )}
                </div>

                {/* Monitor Group */}
                <div className="space-y-2.5 rounded-lg border border-[#222226] bg-[#09090b] p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-zinc-200">Update Group</span>
                    <Switch checked={applyGroup} onCheckedChange={setApplyGroup} />
                  </div>
                  {applyGroup && (
                    <div className="space-y-1.5">
                      <Label>Target Group</Label>
                      <Select value={bulkGroupId} onValueChange={setBulkGroupId}>
                        <SelectTrigger>
                          <SelectValue placeholder="Select group" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">Remove from group (Ungrouped)</SelectItem>
                          {monitorGroups.map((g) => (
                            <SelectItem key={g.id} value={g.id}>
                              Move to: {g.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>

                {/* Polling Interval */}
                <div className="space-y-2.5 rounded-lg border border-[#222226] bg-[#09090b] p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-zinc-200">
                      Update Check Interval
                    </span>
                    <Switch checked={applyInterval} onCheckedChange={setApplyInterval} />
                  </div>
                  {applyInterval && (
                    <div className="space-y-1.5">
                      <Label htmlFor="bulk-interval">Interval (sec)</Label>
                      <Input
                        id="bulk-interval"
                        type="number"
                        min={10}
                        max={86400}
                        value={bulkIntervalSeconds}
                        onChange={(e) => setBulkIntervalSeconds(e.target.value)}
                      />
                      {selectedAgentCount > 0 && (
                        <p className="text-[11px] text-zinc-500">
                          Note: Interval is skipped for {selectedAgentCount} agent-managed monitor
                          {selectedAgentCount === 1 ? '' : 's'} (controlled by their agent).
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setBulkEditOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  bulkBusy === 'update' ||
                  (!applyAutoIncident && !applyChannels && !applyInterval && !applyGroup)
                }
              >
                {bulkBusy === 'update' && <Spinner />}
                Apply to {selectedCount} Monitor{selectedCount === 1 ? '' : 's'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Create Monitor Group Dialog (with Optional Monitor Picker) */}
      <Dialog
        open={createGroupOpen}
        onOpenChange={(o) => {
          setCreateGroupOpen(o);
          if (!o) {
            setNewGroupName('');
            setNewGroupMonitorIds([]);
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Create Monitor Group</DialogTitle>
            <DialogDescription>
              Group monitors inside the admin tree table. Independent of public status pages.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={handleCreateGroup}
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <DialogBody>
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="new-monitor-group-name">Group Name</Label>
                  <Input
                    id="new-monitor-group-name"
                    value={newGroupName}
                    onChange={(e) => setNewGroupName(e.target.value)}
                    placeholder="Core Infrastructure"
                    autoFocus
                    required
                  />
                </div>

                {monitors.length > 0 && (
                  <div className="space-y-1.5">
                    <Label>Add Monitors (optional)</Label>
                    <MultiSelectDropdown
                      options={newGroupMonitorOptions}
                      selected={newGroupMonitorIds}
                      onChange={setNewGroupMonitorIds}
                      placeholder="Select monitors to include..."
                      searchPlaceholder="Search monitors..."
                      emptyOptionsText="No monitors available."
                    />
                  </div>
                )}
              </div>
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setCreateGroupOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!newGroupName.trim() || creatingGroup}>
                {creatingGroup && <Spinner />}
                Create Group
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Lightweight Rename Monitor Group Dialog */}
      <Dialog
        open={Boolean(renameGroupTarget)}
        onOpenChange={(o) => {
          if (!o) {
            setRenameGroupTarget(null);
            setRenameGroupName('');
          }
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Rename Monitor Group</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={handleRenameGroupSubmit}
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <DialogBody>
              <div className="space-y-1.5">
                <Label htmlFor="rename-monitor-group-name">Group Name</Label>
                <Input
                  id="rename-monitor-group-name"
                  value={renameGroupName}
                  onChange={(e) => setRenameGroupName(e.target.value)}
                  placeholder="Core Infrastructure"
                  autoFocus
                  required
                />
              </div>
            </DialogBody>
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setRenameGroupTarget(null);
                  setRenameGroupName('');
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={!renameGroupName.trim() || savingGroupRename}>
                {savingGroupRename && <Spinner />}
                Save Name
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Monitor Group Confirm (Monitors preserved) */}
      <ConfirmDialog
        open={Boolean(deleteGroupTarget)}
        onOpenChange={(o) => !o && setDeleteGroupTarget(null)}
        title="Delete Monitor Group"
        description={`Delete group "${deleteGroupTarget?.name}"? Monitors inside will not be deleted — they will remain at the root level.`}
        confirmLabel="Delete Group"
        destructive
        loading={deletingGroup}
        onConfirm={handleConfirmDeleteGroup}
      />

      {/* Single Delete Confirm */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Delete Monitor"
        description={`Are you sure you want to permanently delete "${deleteTarget?.name}" and all of its check history?`}
        confirmLabel="Delete Monitor"
        destructive
        loading={deleting}
        onConfirm={handleDelete}
      />

      {/* Bulk Delete Confirm (Radix AlertDialog) */}
      <ConfirmDialog
        open={bulkDeleteOpen}
        onOpenChange={setBulkDeleteOpen}
        title={`Delete ${selectedCount} monitor${selectedCount === 1 ? '' : 's'}?`}
        description={`This permanently deletes ${selectedCount} selected monitor${selectedCount === 1 ? '' : 's'} along with their check history and agent watch links. This action cannot be undone.`}
        confirmLabel={`Delete ${selectedCount} Monitor${selectedCount === 1 ? '' : 's'}`}
        destructive
        loading={bulkBusy === 'delete'}
        onConfirm={() => void runBulkAction('delete')}
      />
    </div>
  );
}
