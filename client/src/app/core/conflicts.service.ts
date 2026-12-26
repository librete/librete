import { Injectable, computed, inject, signal } from '@angular/core';

import { LOCAL_DB } from './local-db';
import { Entity } from './models';
import { Conflict, OutboxPath, OutboxService, conflictKey } from './outbox.service';
import { ResourceStore } from './resource-store';
import { CategoriesStore, EventsStore, NotesStore, TasksStore } from './stores';
import { TAB_CHANNEL } from './tabs';

/** Per-field choice when resolving a `fields` conflict. */
export type FieldChoice = 'mine' | 'theirs';

/**
 * Changes that conflicted with edits made on another device, kept on the device until the
 * user resolves them on the Sync page (OFFLINE_PLAN decisions 2 and 3). While a conflict is
 * open, the item keeps my version on this device.
 */
@Injectable({ providedIn: 'root' })
export class ConflictsService {
  private readonly db = inject(LOCAL_DB);
  private readonly outbox = inject(OutboxService);
  private readonly channel = inject(TAB_CHANNEL);
  private readonly categories = inject(CategoriesStore);
  private readonly stores: Record<OutboxPath, ResourceStore<Entity, unknown>> = {
    categories: inject(CategoriesStore) as unknown as ResourceStore<Entity, unknown>,
    events: inject(EventsStore) as unknown as ResourceStore<Entity, unknown>,
    notes: inject(NotesStore) as unknown as ResourceStore<Entity, unknown>,
    tasks: inject(TasksStore) as unknown as ResourceStore<Entity, unknown>,
  };

  private readonly _conflicts = signal<Conflict[]>([]);
  readonly conflicts = this._conflicts.asReadonly();
  readonly count = computed(() => this._conflicts().length);
  /** `path:id` keys of items with an open conflict (for list markers). */
  readonly keys = computed(() => new Set(this._conflicts().map((c) => c.key)));

  constructor() {
    this.outbox.conflicts.subscribe((conflict) => void this.add(conflict));
  }

  async restore(): Promise<void> {
    const stored = await this.db.conflicts.toArray().catch(() => []);
    this._conflicts.set(stored.sort((a, b) => a.createdAt - b.createdAt));
  }

  has(path: OutboxPath, id: number): boolean {
    return this.keys().has(conflictKey(path, id));
  }

  /**
   * Resolves a `fields` conflict: for each conflicting field keep mine or theirs; my other
   * changes are kept too. `keepCopy` (notes) also saves my version as a separate copy.
   */
  async resolveFields(
    conflict: Conflict,
    choices: Record<string, FieldChoice>,
    keepCopy = false,
  ): Promise<void> {
    const store = this.stores[conflict.path];
    const theirs = conflict.theirs!;
    const changes: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(conflict.mine)) {
      if (conflict.fields.includes(field) && (choices[field] ?? 'theirs') === 'theirs') continue;
      changes[field] = value;
    }
    if (keepCopy) {
      const mine = { ...theirs, ...conflict.mine } as Record<string, unknown>;
      delete mine['id'];
      await store.create(this.inputOf({ ...mine, name: `${mine['name']} (2)` }));
      for (const field of conflict.fields) delete changes[field];
    }
    // Start from the server's version, then apply what the user kept.
    store.applyRemote(theirs);
    if (Object.keys(changes).length) {
      await store.update(conflict.id, changes);
    }
    await this.remove(conflict);
  }

  /**
   * I edited an item that was deleted elsewhere or is no longer shared with me: restore it with
   * my edits, or accept that it's gone.
   */
  async resolveDeletedElsewhere(conflict: Conflict, restore: boolean): Promise<void> {
    const store = this.stores[conflict.path];
    // The sync has usually removed it from this device by now.
    const last = (store.find(conflict.id) as Record<string, unknown> | undefined) ?? conflict.base;
    store.removeRemote(conflict.id);
    if (restore && last) {
      await store.create(this.inputOf(this.inUsableCategory({ ...last, ...conflict.mine })));
    }
    await this.remove(conflict);
  }

  /** Moves an item to an own category when I can't add to the one it was in any more. */
  private inUsableCategory(item: Record<string, unknown>): Record<string, unknown> {
    const usable = this.categories.editable();
    if (!('category' in item) || !usable.length) return item;
    if (usable.some((category) => category.id === item['category'])) return item;
    const moved: Record<string, unknown> = { ...item, category: usable[0].id };
    // What it belonged to stayed behind.
    for (const field of ['parent', 'recurrence_parent', 'original_start']) {
      if (field in moved) moved[field] = null;
    }
    return moved;
  }

  /** I deleted an item edited elsewhere: delete it anyway, or keep their version. */
  async resolveEditedElsewhere(conflict: Conflict, deleteAnyway: boolean): Promise<void> {
    const store = this.stores[conflict.path];
    const theirs = conflict.theirs!;
    store.applyRemote(theirs);
    if (deleteAnyway) {
      await store.remove(theirs.id);
    }
    await this.remove(conflict);
  }

  private async add(conflict: Conflict): Promise<void> {
    this._conflicts.update((list) => [...list.filter((c) => c.key !== conflict.key), conflict]);
    await this.db.conflicts.put(conflict).catch(() => undefined);
    this.channel.post('conflicts');
  }

  private async remove(conflict: Conflict): Promise<void> {
    this._conflicts.update((list) => list.filter((c) => c.key !== conflict.key));
    await this.db.conflicts.delete(conflict.key).catch(() => undefined);
    this.channel.post('conflicts');
  }

  /** The writable fields of an item (what a create request takes). */
  private inputOf(item: Record<string, unknown>): never {
    const input = { ...item };
    for (const field of [
      'id',
      'version',
      'client_id',
      'created_at',
      'updated_at',
      'events_count',
      'notes_count',
      'tasks_count',
    ]) {
      delete input[field];
    }
    return input as never;
  }
}
