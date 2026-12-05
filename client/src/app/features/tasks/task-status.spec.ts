import { describe, expect, it } from 'vitest';

import { Task } from '../../core/models';
import { comparePriority, priorityColor } from './task-status';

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
