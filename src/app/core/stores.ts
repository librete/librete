import { Injectable, Injector, inject } from '@angular/core';

import {
  CalendarEvent,
  CalendarEventInput,
  Category,
  CategoryInput,
  Note,
  NoteInput,
  Entity,
  Task,
  TaskInput,
} from './models';
import { OutboxPath } from './outbox.service';
import { ResourceStore } from './resource-store';

type CountField = 'events_count' | 'notes_count' | 'tasks_count';

/**
 * A store of items that belong to a category. Keeps the category's item count in the
 * CategoriesStore up to date locally instead of reloading the categories after each change.
 */
@Injectable()
abstract class CategorizedStore<
  T extends Entity & { category: number },
  TInput,
> extends ResourceStore<T, TInput> {
  protected abstract readonly countField: CountField;
  private readonly injector = inject(Injector);

  // Resolved lazily: CategoriesStore itself depends on the item stores.
  private get categories(): CategoriesStore {
    return this.injector.get(CategoriesStore);
  }

  override async create(input: TInput): Promise<T> {
    const item = await super.create(input);
    this.categories.adjustCount(item.category, this.countField, 1);
    return item;
  }

  override async update(id: number, changes: Partial<TInput>): Promise<T> {
    const before = this.byId().get(id);
    const item = await super.update(id, changes);
    if (before && before.category !== item.category) {
      this.categories.adjustCount(before.category, this.countField, -1);
      this.categories.adjustCount(item.category, this.countField, 1);
    }
    return item;
  }

  override async remove(id: number): Promise<void> {
    const cached = this.byId().has(id);
    await super.remove(id);
    if (!cached) {
      // The category is unknown, so the counts can only be fixed by reloading.
      void this.categories.load(true);
    }
  }

  override removeWhere(predicate: (item: T) => boolean): void {
    for (const item of this.items().filter(predicate)) {
      this.categories.adjustCount(item.category, this.countField, -1);
    }
    super.removeWhere(predicate);
  }

  override remapReference(path: OutboxPath, from: number, to: number): void {
    if (path === 'categories') {
      this.remapField('category' as keyof T, from, to);
    }
  }
}

@Injectable({ providedIn: 'root' })
export class EventsStore extends CategorizedStore<CalendarEvent, CalendarEventInput> {
  protected readonly path = 'events';
  protected readonly countField = 'events_count';

  protected override defaults(): Partial<CalendarEvent> {
    return { location: '', description: '', reminders: [] };
  }
}

@Injectable({ providedIn: 'root' })
export class NotesStore extends CategorizedStore<Note, NoteInput> {
  protected readonly path = 'notes';
  protected readonly countField = 'notes_count';
}

@Injectable({ providedIn: 'root' })
export class TasksStore extends CategorizedStore<Task, TaskInput> {
  protected readonly path = 'tasks';
  protected readonly countField = 'tasks_count';

  protected override defaults(): Partial<Task> {
    return {
      parent: null,
      start_date: null,
      end_date: null,
      description: '',
      priority: '',
      status: 'active',
    };
  }

  override remapReference(path: OutboxPath, from: number, to: number): void {
    super.remapReference(path, from, to);
    if (path === 'tasks') {
      this.remapField('parent', from, to);
    }
  }

  override async remove(id: number): Promise<void> {
    id = this.outbox.resolve(id);
    await super.remove(id);
    // Subtasks are deleted on the server too.
    const descendants = new Set([id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const task of this.items()) {
        if (task.parent !== null && descendants.has(task.parent) && !descendants.has(task.id)) {
          descendants.add(task.id);
          grew = true;
        }
      }
    }
    this.removeWhere((task) => descendants.has(task.id));
  }
}

@Injectable({ providedIn: 'root' })
export class CategoriesStore extends ResourceStore<Category, CategoryInput> {
  protected readonly path = 'categories';
  private readonly events = inject(EventsStore);
  private readonly notes = inject(NotesStore);
  private readonly tasks = inject(TasksStore);

  protected override defaults(): Partial<Category> {
    return { description: '', events_count: 0, notes_count: 0, tasks_count: 0 };
  }

  /** A category created offline keeps the counts of the items added to it meanwhile. */
  override synced(id: number, item: Entity): void {
    const local = this.byId().get(id);
    const category = item as Category;
    super.synced(
      id,
      local && id !== category.id
        ? {
            ...category,
            events_count: local.events_count,
            notes_count: local.notes_count,
            tasks_count: local.tasks_count,
          }
        : category,
    );
  }

  /** Deleting a category deletes its events, notes and tasks on the server. */
  override async remove(id: number): Promise<void> {
    id = this.outbox.resolve(id);
    await super.remove(id);
    this.events.removeWhere((event) => event.category === id);
    this.notes.removeWhere((note) => note.category === id);
    this.tasks.removeWhere((task) => task.category === id);
  }

  /** Applies a local change to a category's item count (no request). */
  adjustCount(id: number, field: CountField, delta: number): void {
    const category = this.byId().get(id);
    if (category) {
      this.upsert({ ...category, [field]: Math.max(0, category[field] + delta) });
    }
  }
}
