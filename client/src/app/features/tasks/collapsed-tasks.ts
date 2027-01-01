import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { Preferences } from '@capacitor/preferences';

import { Task } from '../../core/models';
import { TasksStore } from '../../core/stores';

const PREFERENCES_KEY = 'librete.collapsed-tasks';
/** Older choices are forgotten: nothing tells this device which tasks are gone for good. */
const MAX_KEPT = 500;

/** `client_id` stays the same when a task made offline gets its id from the server. */
const keyOf = (task: Task) => task.client_id ?? String(task.id);

/**
 * Which tasks have their subtasks hidden, remembered on this device. Active tasks show them
 * unless the user hid them; finished ones hide them unless the user opened them since.
 */
@Injectable({ providedIn: 'root' })
export class CollapsedTasks {
  private readonly store = inject(TasksStore);
  /** Active tasks with their subtasks hidden, and finished ones with them shown. */
  private readonly closed = signal<ReadonlySet<string>>(new Set());
  private readonly opened = signal<ReadonlySet<string>>(new Set());
  private readonly _ready = signal(false);
  /** The choices have been read from the device. */
  readonly ready = this._ready.asReadonly();

  constructor() {
    void this.restore();
    // A task that is active again hides its subtasks the next time it is finished.
    effect(() => {
      const opened = this.opened();
      if (!opened.size) return;
      const active = this.store
        .items()
        .filter((task) => task.status !== 'finished' && opened.has(keyOf(task)));
      if (active.length) {
        untracked(() => this.change(this.opened, active, false));
      }
    });
  }

  has(task: Task): boolean {
    return task.status === 'finished'
      ? !this.opened().has(keyOf(task))
      : this.closed().has(keyOf(task));
  }

  set(tasks: readonly Task[], collapsed: boolean): void {
    const finished = tasks.filter((task) => task.status === 'finished');
    const active = tasks.filter((task) => task.status !== 'finished');
    this.change(this.opened, finished, !collapsed);
    this.change(this.closed, active, collapsed);
  }

  private change(choice: typeof this.closed, tasks: readonly Task[], included: boolean): void {
    if (!tasks.length) return;
    const keys = new Set(choice());
    for (const key of tasks.map(keyOf)) {
      keys.delete(key);
      if (included) keys.add(key);
    }
    choice.set(new Set([...keys].slice(-MAX_KEPT)));
    const value = JSON.stringify({ closed: [...this.closed()], opened: [...this.opened()] });
    void Preferences.set({ key: PREFERENCES_KEY, value }).catch(() => undefined);
  }

  private async restore(): Promise<void> {
    try {
      const { value } = await Preferences.get({ key: PREFERENCES_KEY });
      const saved = value ? JSON.parse(value) : {};
      this.closed.set(new Set(saved.closed ?? []));
      this.opened.set(new Set(saved.opened ?? []));
    } catch {
      // Everything is shown.
    }
    this._ready.set(true);
  }
}
