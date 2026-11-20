import { Injectable, inject } from '@angular/core';

import {
  CalendarEvent,
  CalendarEventInput,
  Category,
  CategoryInput,
  Note,
  NoteInput,
  Task,
  TaskInput,
} from './models';
import { ResourceStore } from './resource-store';

@Injectable({ providedIn: 'root' })
export class EventsStore extends ResourceStore<CalendarEvent, CalendarEventInput> {
  protected readonly path = 'events';
}

@Injectable({ providedIn: 'root' })
export class NotesStore extends ResourceStore<Note, NoteInput> {
  protected readonly path = 'notes';
}

@Injectable({ providedIn: 'root' })
export class TasksStore extends ResourceStore<Task, TaskInput> {
  protected readonly path = 'tasks';

  override async remove(id: number): Promise<void> {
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

  /** Deleting a category deletes its events, notes and tasks on the server. */
  override async remove(id: number): Promise<void> {
    await super.remove(id);
    this.events.removeWhere((event) => event.category === id);
    this.notes.removeWhere((note) => note.category === id);
    this.tasks.removeWhere((task) => task.category === id);
  }

  /** Category item counts change when items are added or removed elsewhere. */
  refresh(): Promise<void> {
    return this.load(true);
  }
}
