import { Task } from '../../core/models';
import { TasksStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';

export const PRIORITIES = ['high', 'medium', 'low'] as const;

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
    await store.update(task.id, { status });
    if (status === 'finished') {
      await ui.toast('tasks.finished', { name: task.name });
    }
  } catch (error) {
    await ui.error(error);
  }
}
