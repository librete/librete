import { Task } from '../../core/models';
import { comparePosition, positionOf } from '../../core/stores';

/** A task in the list of a tree, with its subtasks in the rows below it. */
export interface TreeRow {
  task: Task;
  depth: number;
  /** The task it is shown under, or null at the first level. */
  parent: number | null;
  /** How many subtasks it has at every depth, also when they are hidden. */
  subtasks: number;
  collapsed: boolean;
}

/** Where a row would land: `index` among the other rows. */
export interface Slot {
  index: number;
  depth: number;
  parent: number | null;
}

/**
 * The rows of the given tasks in their order. A task whose parent isn't among them is shown
 * under the closest ancestor that is (`all` finds them), otherwise at the first level.
 */
export function buildRows(
  tasks: readonly Task[],
  all: ReadonlyMap<number, Task>,
  isCollapsed: (task: Task) => boolean,
): TreeRow[] {
  const shown = new Set(tasks.map((task) => task.id));
  const children = new Map<number | null, Task[]>();
  for (const task of [...tasks].sort(comparePosition)) {
    const seen = new Set([task.id]);
    let parent = task.parent;
    while (parent !== null && !shown.has(parent) && !seen.has(parent)) {
      seen.add(parent);
      parent = all.get(parent)?.parent ?? null;
    }
    if (parent !== null && !shown.has(parent)) parent = null;
    children.set(parent, [...(children.get(parent) ?? []), task]);
  }
  const rows: TreeRow[] = [];
  /** Returns how many tasks it went through. */
  const add = (parent: number | null, depth: number, visible: boolean): number => {
    let count = 0;
    for (const task of children.get(parent) ?? []) {
      const row = { task, depth, parent, subtasks: 0, collapsed: isCollapsed(task) };
      if (visible) rows.push(row);
      row.subtasks = add(task.id, depth + 1, visible && !row.collapsed);
      count += 1 + row.subtasks;
    }
    return count;
  };
  add(null, 0, true);
  return rows;
}

/** How many of the rows after `index` belong to the row there. */
export function rowsBelow(rows: readonly TreeRow[], index: number): number {
  let end = index + 1;
  while (end < rows.length && rows[end].depth > rows[index].depth) end++;
  return end - index - 1;
}

/** The row that a row at `index` and `depth` would be under. */
function parentRow(rows: readonly TreeRow[], index: number, depth: number): TreeRow | undefined {
  return depth === 0
    ? undefined
    : rows
        .slice(0, index)
        .reverse()
        .find((row) => row.depth < depth);
}

/**
 * Where a row dragged to `index` among the other `rows` lands when it is meant to be at
 * `depth`: at most one level below the row above it, and never between a task and its
 * subtasks. A row that moves a level up therefore goes below the subtasks that follow it.
 */
export function project(
  rows: readonly TreeRow[],
  index: number,
  depth: number,
  canNest: (parent: Task) => boolean = () => true,
): Slot {
  index = Math.max(0, Math.min(index, rows.length));
  depth = Math.max(0, Math.min(depth, (rows[index - 1]?.depth ?? -1) + 1));
  let parent = parentRow(rows, index, depth);
  while (parent && !canNest(parent.task)) {
    depth = parent.depth;
    parent = parentRow(rows, index, depth);
  }
  while (rows[index] && rows[index].depth > depth) index++;
  return { index, depth, parent: parent?.task.id ?? null };
}

/** The task that comes before the slot under the same parent. */
export function previousIn(rows: readonly TreeRow[], slot: Slot): Task | undefined {
  const row = rows
    .slice(0, slot.index)
    .reverse()
    .find((row) => row.depth <= slot.depth);
  return row?.depth === slot.depth ? row.task : undefined;
}

/**
 * The positions that put a task at `index` among `siblings` (sorted, without the task): its
 * own, and those of the siblings after it if there is no number left in between.
 */
export function positionsAt(
  siblings: readonly Task[],
  index: number,
): { position: number; moved: { task: Task; position: number }[] } | null {
  const before = siblings[index - 1];
  const after = siblings[index];
  if (!before && !after) return null; // alone: any position will do
  if (!after) return { position: positionOf(before) + 1, moved: [] };
  if (!before) return { position: positionOf(after) - 1, moved: [] };
  const middle = (positionOf(before) + positionOf(after)) / 2;
  if (middle > positionOf(before) && middle < positionOf(after)) {
    return { position: middle, moved: [] };
  }
  const position = positionOf(before) + 1;
  const moved: { task: Task; position: number }[] = [];
  let last = position;
  for (const task of siblings.slice(index)) {
    if (positionOf(task) > last) break;
    last += 1;
    moved.push({ task, position: last });
  }
  return { position, moved };
}
