import { InjectionToken } from '@angular/core';
import Dexie, { Table } from 'dexie';

import { CalendarEvent, Category, Note, Task } from './models';
import { Conflict, OutboxPath } from './outbox.service';

/** Key/value metadata, e.g. the owner of the stored data. */
export interface MetaRow {
  key: string;
  value: unknown;
}

/** When a note was last opened (notes opened recently are kept on the device). */
export interface OpenedRow {
  id: number;
  openedAt: number;
}

/**
 * Data kept on the device (IndexedDB) so Librete works while the server is unreachable:
 * categories and tasks in full, events and notes within a time window (see `retention`).
 */
export class LibreteDatabase extends Dexie {
  categories!: Table<Category, number>;
  events!: Table<CalendarEvent, number>;
  notes!: Table<Note, number>;
  tasks!: Table<Task, number>;
  meta!: Table<MetaRow, string>;
  notesOpened!: Table<OpenedRow, number>;
  conflicts!: Table<Conflict, string>;

  constructor(name = 'librete') {
    super(name);
    this.version(1).stores({
      categories: 'id',
      events: 'id, start_date, end_date, category',
      notes: 'id, updated_at, category',
      tasks: 'id, category, parent',
      meta: 'key',
      notesOpened: 'id, openedAt',
    });
    this.version(2).stores({ conflicts: 'key, path' });
  }

  table_<T>(path: OutboxPath): Table<T, number> {
    return this.table(path) as Table<T, number>;
  }

  async clearAll(): Promise<void> {
    await Promise.all(this.tables.map((table) => table.clear()));
  }
}

export const LOCAL_DB = new InjectionToken<LibreteDatabase>('LOCAL_DB', {
  providedIn: 'root',
  factory: () => new LibreteDatabase(),
});
