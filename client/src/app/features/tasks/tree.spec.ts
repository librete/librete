import { describe, expect, it } from 'vitest';

import { Task } from '../../core/models';
import { buildRows, positionsAt, previousIn, project, rowsBelow } from './tree';

const task = (id: number, parent: number | null = null, position = id): Task =>
  ({ id, name: `${id}`, parent, position, created_at: '2027-01-01T00:00:00Z' }) as Task;
const rowsOf = (tasks: Task[], collapsed: number[] = [], all = tasks) =>
  buildRows(tasks, new Map(all.map((t) => [t.id, t])), (t) => collapsed.includes(t.id));
/** Rows as text: a dash per level. */
const draw = (rows: ReturnType<typeof rowsOf>) =>
  rows.map((row) => '-'.repeat(row.depth) + row.task.id);

// 1 > (2 > 3, 4), 5
const TREE = [task(1), task(2, 1), task(3, 2), task(4, 1), task(5)];

describe('buildRows', () => {
  it('puts subtasks below their parent, in their order', () => {
    expect(draw(rowsOf([task(5), task(3, 2), task(4, 1, 1), task(2, 1), task(1)]))).toEqual([
      '1',
      '-4',
      '-2',
      '--3',
      '5',
    ]);
  });

  it('hides the subtasks of a collapsed task, but counts them', () => {
    const rows = rowsOf(TREE, [1]);
    expect(draw(rows)).toEqual(['1', '5']);
    expect(rows.map((row) => row.subtasks)).toEqual([3, 0]);
  });

  it('shows a task without its parent under the closest ancestor', () => {
    const without = (id: number) => TREE.filter((t) => t.id !== id);
    expect(draw(rowsOf(without(2), [], TREE))).toEqual(['1', '-3', '-4', '5']);
    expect(draw(rowsOf(without(1), [], TREE))).toEqual(['2', '-3', '4', '5']);
  });

  it('orders tasks without a position by their creation', () => {
    const old = { ...task(9), position: undefined, created_at: '1970-01-01T00:00:03.500Z' };
    expect(draw(rowsOf([task(4), old, task(3)]))).toEqual(['3', '9', '4']);
  });

  it('survives tasks that are each other’s parent', () => {
    expect(draw(rowsOf([task(1)], [], [task(1, 2), task(2, 3), task(3, 2)]))).toEqual(['1']);
  });
});

it('rowsBelow counts the visible subtasks', () => {
  expect([0, 1, 2, 3, 4].map((index) => rowsBelow(rowsOf(TREE), index))).toEqual([3, 1, 0, 0, 0]);
});

describe('project', () => {
  const flat = rowsOf([task(1), task(2), task(3)]);
  const rows = rowsOf(TREE);

  it('dragged to the right, a task goes under the one above it', () => {
    expect(project(flat, 1, 1)).toEqual({ index: 1, depth: 1, parent: 1 });
    // Never more than one level deeper, and the first one can't.
    expect(project(flat, 1, 5)).toEqual({ index: 1, depth: 1, parent: 1 });
    expect(project(flat, 0, 1)).toEqual({ index: 0, depth: 0, parent: null });
  });

  it('dragged to the left, it goes a level up, below the subtasks that follow it', () => {
    // Between 2 and 4, both under 1.
    const others = rowsOf([task(1), task(2, 1), task(4, 1), task(5)]);
    expect(project(others, 2, 0)).toEqual({ index: 3, depth: 0, parent: null });
  });

  it('never separates a task from its subtasks', () => {
    expect(project(rows, 1, 0)).toEqual({ index: 4, depth: 0, parent: null });
    expect(project(rows, 2, 1)).toEqual({ index: 3, depth: 1, parent: 1 });
  });

  it('skips parents the task may not have', () => {
    expect(project(rows, 3, 3, (parent) => parent.id !== 3)).toMatchObject({ depth: 2, parent: 2 });
    expect(project(rows, 3, 3, () => false)).toEqual({ index: 4, depth: 0, parent: null });
  });

  it('previousIn finds the sibling before the slot', () => {
    expect(previousIn(rows, project(rows, 3, 1))?.id).toBe(2);
    expect(previousIn(rows, project(rows, 4, 0))?.id).toBe(1);
    expect(previousIn(rows, project(rows, 1, 1))).toBeUndefined();
  });
});

describe('positionsAt', () => {
  it('takes a number between the neighbours', () => {
    expect(positionsAt([task(1), task(2)], 1)).toEqual({ position: 1.5, moved: [] });
    expect(positionsAt([task(1), task(2)], 0)).toEqual({ position: 0, moved: [] });
    expect(positionsAt([task(1), task(2)], 2)).toEqual({ position: 3, moved: [] });
    expect(positionsAt([], 0)).toBeNull();
  });

  it('makes room when there is none, moving as few as possible', () => {
    const siblings = [task(1, null, 5), task(2, null, 5), task(3, null, 6.5), task(4, null, 20)];
    expect(positionsAt(siblings, 1)).toEqual({
      position: 6,
      moved: [
        { task: siblings[1], position: 7 },
        { task: siblings[2], position: 8 },
      ],
    });
  });
});
