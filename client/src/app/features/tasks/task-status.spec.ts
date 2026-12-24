import { describe, expect, it } from 'vitest';

import { Task } from '../../core/models';
import { compareDue, comparePriority, dueGroup, isOverdue, priorityColor } from './task-status';

const task = (priority: Task['priority']) => ({ priority }) as Task;

describe('task priorities', () => {
  it('sorts high, medium, low, then none', () => {
    const sorted = [task(''), task('low'), task('high'), task('medium')].sort(comparePriority);
    expect(sorted.map((t) => t.priority)).toEqual(['high', 'medium', 'low', '']);
  });

  it('maps priorities to colours', () => {
    expect(priorityColor('high')).toBe('danger');
    expect(priorityColor('')).toBe('medium');
  });
});

describe('task due dates', () => {
  // Thursday 24 December 2026, 14:00 local time.
  const now = new Date(2026, 11, 24, 14);
  const at = (days: number, hours: number) => new Date(2026, 11, 24 + days, hours).toISOString();
  const due = (end: string | null, start: string | null = null, status = 'active') =>
    ({ end_date: end, start_date: start, status }) as Task;

  it('groups by the due date, falling back to the start date', () => {
    expect(dueGroup(due(at(-1, 9)), now)).toBe('overdue');
    expect(dueGroup(due(at(0, 9)), now)).toBe('overdue');
    expect(dueGroup(due(at(0, 23)), now)).toBe('today');
    expect(dueGroup(due(at(1, 0)), now)).toBe('week');
    expect(dueGroup(due(at(7, 23)), now)).toBe('week');
    expect(dueGroup(due(at(8, 0)), now)).toBe('later');
    expect(dueGroup(due(null, at(0, 20)), now)).toBe('today');
    expect(dueGroup(due(null), now)).toBe('none');
  });

  it('never calls a finished task overdue', () => {
    expect(isOverdue(due(at(-1, 9)), now)).toBe(true);
    expect(isOverdue(due(at(-1, 9), null, 'finished'), now)).toBe(false);
    expect(isOverdue(due(null), now)).toBe(false);
  });

  it('sorts soonest due first and undated last', () => {
    const tasks = [due(null), due(at(3, 9)), due(null, at(1, 9)), due(at(-2, 9))];
    expect(tasks.sort(compareDue).map((task) => task.end_date ?? task.start_date)).toEqual([
      at(-2, 9),
      at(1, 9),
      at(3, 9),
      null,
    ]);
  });
});
