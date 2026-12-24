import { Task } from '../../core/models';
import { TasksStore, dueDate, statusChange } from '../../core/stores';
import { UiService } from '../../core/ui.service';

export const PRIORITIES = ['high', 'medium', 'low'] as const;

export const DUE_GROUPS = ['overdue', 'today', 'week', 'later', 'none'] as const;
export type DueGroup = (typeof DUE_GROUPS)[number];

/** An unfinished task whose due date has passed. */
export function isOverdue(task: Task, now = new Date()): boolean {
  const due = dueDate(task);
  return task.status === 'active' && due !== null && new Date(due) < now;
}

/** Where a task falls by due date: past, later today, in the next 7 days, later or undated. */
export function dueGroup(task: Task, now = new Date()): DueGroup {
  const due = dueDate(task);
  if (due === null) return 'none';
  if (isOverdue(task, now)) return 'overdue';
  const date = new Date(due);
  const midnight = (days: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  if (date < midnight(1)) return 'today';
  return date < midnight(8) ? 'week' : 'later';
}

/** Soonest due first, undated last. */
export function compareDue(a: Task, b: Task): number {
  const time = (task: Task) => {
    const due = dueDate(task);
    return due ? new Date(due).getTime() : Infinity;
  };
  return time(a) - time(b) || 0;
}

const PRIORITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2, '': 3 };

export function comparePriority(a: Task, b: Task): number {
  return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
}

export function priorityColor(priority: string): string {
  return { high: 'danger', medium: 'warning', low: 'success' }[priority] ?? 'medium';
}

/** Marks a task finished or active again. */
export async function toggleTask(task: Task, store: TasksStore, ui: UiService): Promise<void> {
  const status = task.status === 'finished' ? 'active' : 'finished';
  try {
    await store.update(task.id, statusChange(status));
    if (status === 'finished') {
      await ui.toast('tasks.finished', { name: task.name });
    }
  } catch (error) {
    await ui.error(error);
  }
}
