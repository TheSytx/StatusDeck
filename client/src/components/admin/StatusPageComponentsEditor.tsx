import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Folder, GripVertical, Layers, Pencil, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

export interface AdminGroupRow {
  id: string;
  name: string;
  description: string | null;
  collapsedByDefault: boolean;
  sortOrder: number;
}

export interface AdminComponentRow {
  id: string;
  groupId: string | null;
  monitorId: string | null;
  name: string;
  description: string | null;
  sortOrder: number;
}

export type UnifiedAdminItem =
  | { type: 'group'; group: AdminGroupRow; components: AdminComponentRow[] }
  | { type: 'component'; component: AdminComponentRow };

export type ReorderPayloadItem =
  | { type: 'group'; id: string; componentIds: string[] }
  | { type: 'component'; id: string };

const GROUP_PREFIX = 'group:';
const GROUP_HEADER_PREFIX = 'group-header:';
const DROP_GROUP_PREFIX = 'drop-group:';
const COMP_PREFIX = 'comp:';
const DROP_ROOT_TOP = 'drop-root-top';
const DROP_ROOT_BOTTOM = 'drop-root-bottom';

function groupDndId(id: string) {
  return `${GROUP_PREFIX}${id}`;
}
function groupHeaderDndId(id: string) {
  return `${GROUP_HEADER_PREFIX}${id}`;
}
function dropGroupDndId(id: string) {
  return `${DROP_GROUP_PREFIX}${id}`;
}
function compDndId(id: string) {
  return `${COMP_PREFIX}${id}`;
}

export function buildUnifiedAdminItems(
  groups: AdminGroupRow[],
  components: AdminComponentRow[],
): UnifiedAdminItem[] {
  const sortedGroups = [...groups].sort((a, b) => a.sortOrder - b.sortOrder);
  const groupedMap = new Map<string, AdminComponentRow[]>();
  const standalone: AdminComponentRow[] = [];

  for (const c of components) {
    if (c.groupId) {
      const list = groupedMap.get(c.groupId) || [];
      list.push(c);
      groupedMap.set(c.groupId, list);
    } else {
      standalone.push(c);
    }
  }

  for (const list of groupedMap.values()) {
    list.sort((a, b) => a.sortOrder - b.sortOrder);
  }
  standalone.sort((a, b) => a.sortOrder - b.sortOrder);

  const groupOrders = new Set(sortedGroups.map((g) => g.sortOrder));
  const hasLegacyCollision =
    sortedGroups.length > 0 &&
    standalone.length > 0 &&
    standalone.some((c) => groupOrders.has(c.sortOrder));

  if (hasLegacyCollision) {
    return [
      ...sortedGroups.map((group) => ({
        type: 'group' as const,
        group,
        components: groupedMap.get(group.id) ?? [],
      })),
      ...standalone.map((component) => ({
        type: 'component' as const,
        component,
      })),
    ];
  }

  const combined: Array<{ sortOrder: number; item: UnifiedAdminItem }> = [
    ...sortedGroups.map((group) => ({
      sortOrder: group.sortOrder,
      item: {
        type: 'group' as const,
        group,
        components: groupedMap.get(group.id) ?? [],
      },
    })),
    ...standalone.map((component) => ({
      sortOrder: component.sortOrder,
      item: {
        type: 'component' as const,
        component,
      },
    })),
  ];

  combined.sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    if (a.item.type !== b.item.type) return a.item.type === 'group' ? -1 : 1;
    return 0;
  });

  return combined.map((entry) => entry.item);
}

export function flattenUnifiedAdminItems(items: UnifiedAdminItem[]): {
  groups: AdminGroupRow[];
  components: AdminComponentRow[];
  payloadItems: ReorderPayloadItem[];
} {
  const groups: AdminGroupRow[] = [];
  const components: AdminComponentRow[] = [];
  const payloadItems: ReorderPayloadItem[] = [];

  items.forEach((item, topIndex) => {
    if (item.type === 'group') {
      groups.push({ ...item.group, sortOrder: topIndex });
      const compIds: string[] = [];
      item.components.forEach((c, compIndex) => {
        components.push({ ...c, groupId: item.group.id, sortOrder: compIndex });
        compIds.push(c.id);
      });
      payloadItems.push({ type: 'group', id: item.group.id, componentIds: compIds });
    } else {
      components.push({ ...item.component, groupId: null, sortOrder: topIndex });
      payloadItems.push({ type: 'component', id: item.component.id });
    }
  });

  return { groups, components, payloadItems };
}

function getLayoutSignature(items: UnifiedAdminItem[]): string {
  return JSON.stringify(
    items.map((item) =>
      item.type === 'group'
        ? { g: item.group.id, c: item.components.map((c) => c.id) }
        : { c: item.component.id },
    ),
  );
}

function findComponentLocation(
  items: UnifiedAdminItem[],
  componentId: string,
): { container: 'root'; index: number; component: AdminComponentRow } | { container: string; groupIndex: number; index: number; component: AdminComponentRow } | null {
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.type === 'component' && item.component.id === componentId) {
      return { container: 'root', index: i, component: item.component };
    }
    if (item.type === 'group') {
      const idx = item.components.findIndex((c) => c.id === componentId);
      if (idx !== -1) {
        return {
          container: item.group.id,
          groupIndex: i,
          index: idx,
          component: item.components[idx],
        };
      }
    }
  }
  return null;
}

function resolveComponentDropTarget(
  items: UnifiedAdminItem[],
  overId: string,
): { targetContainer: 'root' | string; targetIndex: number } | null {
  if (overId === DROP_ROOT_TOP) {
    return { targetContainer: 'root', targetIndex: 0 };
  }
  if (overId === DROP_ROOT_BOTTOM) {
    return { targetContainer: 'root', targetIndex: items.length };
  }
  if (overId.startsWith(DROP_GROUP_PREFIX)) {
    const targetGroupId = overId.slice(DROP_GROUP_PREFIX.length);
    const grp = items.find((it) => it.type === 'group' && it.group.id === targetGroupId);
    if (!grp || grp.type !== 'group') return null;
    return { targetContainer: targetGroupId, targetIndex: grp.components.length };
  }
  if (overId.startsWith(GROUP_PREFIX) || overId.startsWith(GROUP_HEADER_PREFIX)) {
    const targetGroupId = overId.startsWith(GROUP_PREFIX)
      ? overId.slice(GROUP_PREFIX.length)
      : overId.slice(GROUP_HEADER_PREFIX.length);
    const grpIdx = items.findIndex((it) => it.type === 'group' && it.group.id === targetGroupId);
    if (grpIdx === -1) return null;
    return { targetContainer: 'root', targetIndex: grpIdx };
  }
  if (overId.startsWith(COMP_PREFIX)) {
    const overCompId = overId.slice(COMP_PREFIX.length);
    const overLoc = findComponentLocation(items, overCompId);
    if (!overLoc) return null;
    return { targetContainer: overLoc.container, targetIndex: overLoc.index };
  }
  return null;
}

function applyCrossContainerMove(
  prev: UnifiedAdminItem[],
  compId: string,
  targetContainer: 'root' | string,
  targetIndex: number,
): UnifiedAdminItem[] {
  const loc = findComponentLocation(prev, compId);
  if (!loc || loc.container === targetContainer) return prev;

  const movingComp: AdminComponentRow = {
    ...loc.component,
    groupId: targetContainer === 'root' ? null : targetContainer,
  };

  // 1. Remove from source container
  const withoutSource: UnifiedAdminItem[] = [];
  for (const item of prev) {
    if (loc.container === 'root') {
      if (item.type === 'component' && item.component.id === compId) continue;
      withoutSource.push(item);
    } else if (item.type === 'group' && item.group.id === loc.container) {
      withoutSource.push({
        ...item,
        components: item.components.filter((c) => c.id !== compId),
      });
    } else {
      withoutSource.push(item);
    }
  }

  // 2. Insert into target container
  if (targetContainer === 'root') {
    const clamped = Math.max(0, Math.min(targetIndex, withoutSource.length));
    const next = [...withoutSource];
    next.splice(clamped, 0, { type: 'component', component: movingComp });
    return next;
  }

  return withoutSource.map((item) => {
    if (item.type !== 'group' || item.group.id !== targetContainer) return item;
    const clamped = Math.max(0, Math.min(targetIndex, item.components.length));
    const nextComps = [...item.components];
    nextComps.splice(clamped, 0, movingComp);
    return { ...item, components: nextComps };
  });
}

function SortableComponentRow({
  comp,
  monitorName,
  standalone = false,
  onEdit,
  onDelete,
}: {
  comp: AdminComponentRow;
  monitorName: string;
  standalone?: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: compDndId(comp.id),
    data: {
      kind: 'component',
      componentId: comp.id,
      container: standalone ? 'root' : (comp.groupId ?? 'root'),
    },
  });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
      }}
      data-testid={`component-item-${comp.id}`}
      data-component-id={comp.id}
      data-standalone={standalone ? 'true' : 'false'}
      className={cn(
        'flex items-center justify-between gap-3 bg-[#09090b] px-3.5 py-2.5 text-sm',
        standalone && 'rounded-md border border-[#222226]',
        isDragging && 'opacity-30',
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Drag ${comp.name}`}
          className="flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded text-zinc-600 transition-colors hover:text-zinc-300 active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4" />
        </button>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-zinc-200">{comp.name}</span>
            {standalone && (
              <span className="shrink-0 rounded border border-[#222226] bg-[#111113] px-1.5 py-0.5 text-[10px] font-medium text-zinc-500">
                Standalone
              </span>
            )}
          </div>
          <div className="truncate text-xs text-zinc-500">Monitor: {monitorName}</div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <Button variant="ghost" size="icon-sm" aria-label="Edit component" onClick={onEdit}>
          <Pencil className="h-3.5 w-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Delete component"
          className="text-zinc-500 hover:text-[#ef4444]"
          onClick={onDelete}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

function SortableGroupCard({
  group,
  components,
  monitorNameMap,
  isDraggingComponent,
  onEditGroup,
  onDeleteGroup,
  onEditComponent,
  onDeleteComponent,
}: {
  group: AdminGroupRow;
  components: AdminComponentRow[];
  monitorNameMap: Map<string, string>;
  isDraggingComponent: boolean;
  onEditGroup: () => void;
  onDeleteGroup: () => void;
  onEditComponent: (c: AdminComponentRow) => void;
  onDeleteComponent: (c: AdminComponentRow) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: groupDndId(group.id),
    data: {
      kind: 'group',
      groupId: group.id,
      container: 'root',
    },
  });

  const { setNodeRef: setHeaderDropRef } = useDroppable({
    id: groupHeaderDndId(group.id),
    data: {
      kind: 'group-header',
      groupId: group.id,
    },
  });

  const { setNodeRef: setBodyDropRef, isOver: isOverBody } = useDroppable({
    id: dropGroupDndId(group.id),
    data: {
      kind: 'group-body',
      groupId: group.id,
    },
  });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
      }}
      data-testid={`group-card-${group.id}`}
      data-group-id={group.id}
      className={cn(
        'overflow-hidden rounded-md border bg-[#09090b] transition-colors',
        isDragging
          ? 'border-dashed border-[#2e2e36] opacity-35'
          : isDraggingComponent && isOverBody
            ? 'border-[#05d7a0]/60'
            : 'border-[#222226]',
      )}
    >
      <div
        ref={setHeaderDropRef}
        className="flex items-center justify-between border-b border-[#222226] bg-[#111113] px-3.5 py-2.5"
      >
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            {...attributes}
            {...listeners}
            aria-label={`Drag group ${group.name}`}
            className="flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded text-zinc-600 transition-colors hover:text-zinc-300 active:cursor-grabbing"
          >
            <GripVertical className="h-4 w-4" />
          </button>
          <span className="truncate text-sm font-medium text-zinc-100">{group.name}</span>
          <span className="shrink-0 text-xs text-zinc-500">
            · {components.length} component{components.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button variant="ghost" size="icon-sm" aria-label="Edit group" onClick={onEditGroup}>
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Delete group"
            className="text-zinc-500 hover:text-[#ef4444]"
            onClick={onDeleteGroup}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <div
        ref={setBodyDropRef}
        data-testid={`group-dropzone-${group.id}`}
        className={cn(
          'transition-colors',
          isDraggingComponent && isOverBody && 'bg-[#05d7a0]/[0.04]',
        )}
      >
        <SortableContext
          items={components.map((c) => compDndId(c.id))}
          strategy={verticalListSortingStrategy}
        >
          {components.length === 0 ? (
            <div
              className={cn(
                'm-2.5 flex min-h-[44px] items-center justify-center rounded border border-dashed px-4 py-2.5 text-xs transition-colors',
                isDraggingComponent && isOverBody
                  ? 'border-[#05d7a0]/60 bg-[#05d7a0]/[0.06] text-[#05d7a0]'
                  : isDraggingComponent
                    ? 'border-[#2e2e36] text-zinc-400'
                    : 'border-[#222226] text-zinc-500',
              )}
            >
              {isDraggingComponent
                ? 'Drop component into this group'
                : 'No components inside this group yet.'}
            </div>
          ) : (
            <div className="divide-y divide-[#222226]">
              {components.map((c) => (
                <SortableComponentRow
                  key={c.id}
                  comp={c}
                  monitorName={
                    c.monitorId ? (monitorNameMap.get(c.monitorId) ?? 'Linked') : 'Manual / Unlinked'
                  }
                  onEdit={() => onEditComponent(c)}
                  onDelete={() => onDeleteComponent(c)}
                />
              ))}
            </div>
          )}
        </SortableContext>
      </div>
    </div>
  );
}

function RootStandaloneDropRail({ id, label }: { id: string; label: string }) {
  const { setNodeRef, isOver } = useDroppable({
    id,
    data: { kind: 'root-rail' },
  });

  return (
    <div
      ref={setNodeRef}
      data-testid={id}
      className={cn(
        'flex h-10 items-center justify-center rounded-md border border-dashed text-xs font-medium transition-colors',
        isOver
          ? 'border-[#05d7a0] bg-[#05d7a0]/10 text-[#05d7a0]'
          : 'border-[#2a2a30] bg-[#09090b]/70 text-zinc-500',
      )}
    >
      {label}
    </div>
  );
}

interface StatusPageComponentsEditorProps {
  groups: AdminGroupRow[];
  components: AdminComponentRow[];
  monitorNameMap: Map<string, string>;
  onEditGroup: (g: AdminGroupRow) => void;
  onDeleteGroup: (g: AdminGroupRow) => void;
  onEditComponent: (c: AdminComponentRow) => void;
  onDeleteComponent: (c: AdminComponentRow) => void;
  onPersistLayout: (
    nextItems: UnifiedAdminItem[],
    prevItems: UnifiedAdminItem[],
  ) => Promise<void>;
}

export function StatusPageComponentsEditor({
  groups,
  components,
  monitorNameMap,
  onEditGroup,
  onDeleteGroup,
  onEditComponent,
  onDeleteComponent,
  onPersistLayout,
}: StatusPageComponentsEditorProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const serverItems = useMemo(
    () => buildUnifiedAdminItems(groups, components),
    [groups, components],
  );

  const [items, setItems] = useState<UnifiedAdminItem[]>(serverItems);
  const itemsRef = useRef<UnifiedAdminItem[]>(items);
  itemsRef.current = items;

  const [activeDrag, setActiveDrag] = useState<
    | { type: 'group'; group: AdminGroupRow; componentCount: number }
    | { type: 'component'; component: AdminComponentRow }
    | null
  >(null);

  const dragSnapshotRef = useRef<UnifiedAdminItem[] | null>(null);
  const isDraggingRef = useRef(false);
  const pendingPersistRef = useRef(false);
  const recentlyMovedCrossContainerRef = useRef(false);

  // Sync from server only when not actively dragging or awaiting an optimistic save
  useEffect(() => {
    if (!isDraggingRef.current && !pendingPersistRef.current) {
      setItems(serverItems);
    }
  }, [serverItems]);

  const topLevelDndIds = useMemo(
    () =>
      items.map((item) =>
        item.type === 'group' ? groupDndId(item.group.id) : compDndId(item.component.id),
      ),
    [items],
  );

  const topLevelSet = useMemo(() => new Set(topLevelDndIds), [topLevelDndIds]);

  const collisionDetection = useCallback<CollisionDetection>(
    (args) => {
      const activeId = String(args.active.id);

      // Dragging a group: only collide with top-level sortable containers (groups + standalone components)
      if (activeId.startsWith(GROUP_PREFIX)) {
        const topContainers = args.droppableContainers.filter((c) =>
          topLevelSet.has(String(c.id)),
        );
        const pointerHits = pointerWithin({ ...args, droppableContainers: topContainers });
        if (pointerHits.length > 0) return pointerHits;
        return closestCenter({ ...args, droppableContainers: topContainers });
      }

      // Dragging a component: prefer pointerWithin with strict specificity priority
      if (activeId.startsWith(COMP_PREFIX)) {
        const pointerHits = pointerWithin(args);

        if (pointerHits.length > 0) {
          // 1. Top/bottom root standalone drop rails
          const rootRailHit = pointerHits.find(
            (h) => String(h.id) === DROP_ROOT_TOP || String(h.id) === DROP_ROOT_BOTTOM,
          );
          if (rootRailHit) return [rootRailHit];

          // 2. Direct component row (child inside a group or standalone component)
          const compHit = pointerHits.find((h) => String(h.id).startsWith(COMP_PREFIX));
          if (compHit) return [compHit];

          // 3. Group body drop zone (empty group or padding inside group body)
          const bodyHit = pointerHits.find((h) => String(h.id).startsWith(DROP_GROUP_PREFIX));
          if (bodyHit) return [bodyHit];

          // 4. Group header -> map to its parent sortable group:* id so top-level SortableContext translates smoothly
          const headerHit = pointerHits.find((h) => String(h.id).startsWith(GROUP_HEADER_PREFIX));
          if (headerHit) {
            const gId = String(headerHit.id).slice(GROUP_HEADER_PREFIX.length);
            const mapped = args.droppableContainers.find((c) => String(c.id) === groupDndId(gId));
            if (mapped) {
              return [{ id: mapped.id, data: { droppableContainer: mapped, value: 0 } }];
            }
          }

          return [pointerHits[0]];
        }

        // Fallback when pointer is in a small gap between cards
        const fallbackContainers = args.droppableContainers.filter((c) => {
          const cid = String(c.id);
          return (
            cid.startsWith(COMP_PREFIX) ||
            cid.startsWith(GROUP_PREFIX) ||
            cid.startsWith(DROP_GROUP_PREFIX) ||
            cid === DROP_ROOT_TOP ||
            cid === DROP_ROOT_BOTTOM
          );
        });
        return closestCenter({ ...args, droppableContainers: fallbackContainers });
      }

      return closestCenter(args);
    },
    [topLevelSet],
  );

  const handleDragStart = (event: DragStartEvent) => {
    const activeId = String(event.active.id);
    isDraggingRef.current = true;
    dragSnapshotRef.current = itemsRef.current;

    if (activeId.startsWith(GROUP_PREFIX)) {
      const gId = activeId.slice(GROUP_PREFIX.length);
      const found = itemsRef.current.find(
        (item) => item.type === 'group' && item.group.id === gId,
      );
      if (found && found.type === 'group') {
        setActiveDrag({
          type: 'group',
          group: found.group,
          componentCount: found.components.length,
        });
      }
      return;
    }

    if (activeId.startsWith(COMP_PREFIX)) {
      const cId = activeId.slice(COMP_PREFIX.length);
      const loc = findComponentLocation(itemsRef.current, cId);
      if (loc) {
        setActiveDrag({ type: 'component', component: loc.component });
      }
    }
  };

  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event;
    if (!over) return;

    const activeId = String(active.id);
    const overId = String(over.id);

    // Groups only reorder at top-level in onDragEnd (handled cleanly by SortableContext transforms)
    if (!activeId.startsWith(COMP_PREFIX)) return;
    if (activeId === overId) return;

    if (recentlyMovedCrossContainerRef.current) return;

    const compId = activeId.slice(COMP_PREFIX.length);
    const current = itemsRef.current;
    const activeLoc = findComponentLocation(current, compId);
    if (!activeLoc) return;

    const resolved = resolveComponentDropTarget(current, overId);
    if (!resolved || activeLoc.container === resolved.targetContainer) {
      // Same container: let SortableContext translate smoothly and commit in onDragEnd
      return;
    }

    // Cross-container move: update local state synchronously
    recentlyMovedCrossContainerRef.current = true;
    window.requestAnimationFrame(() => {
      recentlyMovedCrossContainerRef.current = false;
    });

    setItems((prev) =>
      applyCrossContainerMove(prev, compId, resolved.targetContainer, resolved.targetIndex),
    );
  };

  const commitLayout = async (nextItems: UnifiedAdminItem[], prevSnapshot: UnifiedAdminItem[]) => {
    if (getLayoutSignature(nextItems) === getLayoutSignature(prevSnapshot)) {
      return;
    }
    pendingPersistRef.current = true;
    try {
      await onPersistLayout(nextItems, prevSnapshot);
    } catch {
      // Roll back cleanly to pre-drag snapshot if API fails
      setItems(prevSnapshot);
    } finally {
      pendingPersistRef.current = false;
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    const prevSnapshot = dragSnapshotRef.current ?? itemsRef.current;

    isDraggingRef.current = false;
    dragSnapshotRef.current = null;
    setActiveDrag(null);

    let finalItems = itemsRef.current;

    if (over) {
      const activeId = String(active.id);
      const overId = String(over.id);

      if (activeId.startsWith(GROUP_PREFIX)) {
        const gId = activeId.slice(GROUP_PREFIX.length);
        const oldIdx = finalItems.findIndex(
          (item) => item.type === 'group' && item.group.id === gId,
        );
        const newIdx = finalItems.findIndex((item) =>
          item.type === 'group'
            ? groupDndId(item.group.id) === overId
            : compDndId(item.component.id) === overId,
        );
        if (oldIdx !== -1 && newIdx !== -1 && oldIdx !== newIdx) {
          finalItems = arrayMove(finalItems, oldIdx, newIdx);
          setItems(finalItems);
        }
      } else if (activeId.startsWith(COMP_PREFIX)) {
        const compId = activeId.slice(COMP_PREFIX.length);
        const activeLoc = findComponentLocation(finalItems, compId);

        if (activeLoc) {
          const resolved = resolveComponentDropTarget(finalItems, overId);
          if (resolved && resolved.targetContainer !== activeLoc.container) {
            finalItems = applyCrossContainerMove(
              finalItems,
              compId,
              resolved.targetContainer,
              resolved.targetIndex,
            );
            setItems(finalItems);
          } else if (
            overId === DROP_ROOT_TOP &&
            activeLoc.container === 'root' &&
            activeLoc.index !== 0
          ) {
            finalItems = arrayMove(finalItems, activeLoc.index, 0);
            setItems(finalItems);
          } else if (
            overId === DROP_ROOT_BOTTOM &&
            activeLoc.container === 'root' &&
            activeLoc.index !== finalItems.length - 1
          ) {
            finalItems = arrayMove(finalItems, activeLoc.index, finalItems.length - 1);
            setItems(finalItems);
          } else if (activeLoc.container === 'root') {
            const newIdx = finalItems.findIndex((item) =>
              item.type === 'group'
                ? groupDndId(item.group.id) === overId ||
                  groupHeaderDndId(item.group.id) === overId
                : compDndId(item.component.id) === overId,
            );
            if (newIdx !== -1 && newIdx !== activeLoc.index) {
              finalItems = arrayMove(finalItems, activeLoc.index, newIdx);
              setItems(finalItems);
            }
          } else if (overId.startsWith(COMP_PREFIX)) {
            const overCompId = overId.slice(COMP_PREFIX.length);
            const overLoc = findComponentLocation(finalItems, overCompId);
            if (
              overLoc &&
              overLoc.container === activeLoc.container &&
              overLoc.index !== activeLoc.index
            ) {
              finalItems = finalItems.map((item) => {
                if (item.type !== 'group' || item.group.id !== activeLoc.container) return item;
                return {
                  ...item,
                  components: arrayMove(item.components, activeLoc.index, overLoc.index),
                };
              });
              setItems(finalItems);
            }
          }
        }
      }
    }

    void commitLayout(finalItems, prevSnapshot);
  };

  const handleDragCancel = () => {
    isDraggingRef.current = false;
    setActiveDrag(null);
    if (dragSnapshotRef.current) {
      setItems(dragSnapshotRef.current);
      dragSnapshotRef.current = null;
    }
  };

  const isDraggingComponent = activeDrag?.type === 'component';

  if (items.length === 0) {
    return (
      <div className="py-10 text-center text-xs text-zinc-500">
        No components linked yet. Add a group or component to display 90-day uptime bars on your public page.
      </div>
    );
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <div className="space-y-3" data-testid="components-unified-list">
        <SortableContext items={topLevelDndIds} strategy={verticalListSortingStrategy}>
          {items.map((item) => {
            if (item.type === 'group') {
              return (
                <SortableGroupCard
                  key={groupDndId(item.group.id)}
                  group={item.group}
                  components={item.components}
                  monitorNameMap={monitorNameMap}
                  isDraggingComponent={isDraggingComponent}
                  onEditGroup={() => onEditGroup(item.group)}
                  onDeleteGroup={() => onDeleteGroup(item.group)}
                  onEditComponent={onEditComponent}
                  onDeleteComponent={onDeleteComponent}
                />
              );
            }

            const comp = item.component;
            return (
              <SortableComponentRow
                key={compDndId(comp.id)}
                comp={comp}
                standalone
                monitorName={
                  comp.monitorId
                    ? (monitorNameMap.get(comp.monitorId) ?? 'Linked')
                    : 'Manual / Unlinked'
                }
                onEdit={() => onEditComponent(comp)}
                onDelete={() => onDeleteComponent(comp)}
              />
            );
          })}
        </SortableContext>

        {/* Bottom drop rail (mounted only during component drag so existing items never shift Y) */}
        {isDraggingComponent && (
          <RootStandaloneDropRail
            id={DROP_ROOT_BOTTOM}
            label="Drop here to place as top-level standalone component"
          />
        )}
      </div>

      {/* Crisp fixed-height DragOverlay (zero vertical stretch, zero drop jump) */}
      <DragOverlay dropAnimation={null}>
        {activeDrag?.type === 'group' ? (
          <div className="flex h-11 items-center justify-between gap-3 rounded-md border border-[#05d7a0]/50 bg-[#141417] px-3.5 shadow-2xl shadow-black/80">
            <div className="flex min-w-0 items-center gap-2">
              <GripVertical className="h-4 w-4 shrink-0 text-[#05d7a0]" />
              <Folder className="h-4 w-4 shrink-0 text-zinc-400" />
              <span className="truncate text-sm font-medium text-zinc-100">
                {activeDrag.group.name}
              </span>
            </div>
            <span className="shrink-0 rounded border border-[#222226] bg-[#09090b] px-2 py-0.5 text-xs text-zinc-400">
              {activeDrag.componentCount} component{activeDrag.componentCount === 1 ? '' : 's'}
            </span>
          </div>
        ) : activeDrag?.type === 'component' ? (
          <div className="flex items-center justify-between gap-3 rounded-md border border-[#05d7a0]/50 bg-[#141417] px-3.5 py-2.5 text-sm shadow-2xl shadow-black/80">
            <div className="flex min-w-0 items-center gap-2.5">
              <GripVertical className="h-4 w-4 shrink-0 text-[#05d7a0]" />
              <Layers className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
              <div className="min-w-0">
                <div className="truncate font-medium text-zinc-100">
                  {activeDrag.component.name}
                </div>
                <div className="truncate text-xs text-zinc-500">
                  Monitor:{' '}
                  {activeDrag.component.monitorId
                    ? (monitorNameMap.get(activeDrag.component.monitorId) ?? 'Linked')
                    : 'Manual / Unlinked'}
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
