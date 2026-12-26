import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Preferences } from '@capacitor/preferences';
import { Subject, firstValueFrom } from 'rxjs';

import { AuthService } from './auth.service';
import { threeWayMerge } from './merge';
import { Entity } from './models';
import { parseServerErrors } from './server-errors';
import { SYNC_LOCK, TAB_CHANNEL, TAB_LOCK } from './tabs';

export type OutboxPath = 'categories' | 'events' | 'notes' | 'tasks';

/** A change saved on the device that still has to be sent to the API. */
export interface PendingChange {
  path: OutboxPath;
  kind: 'create' | 'update' | 'delete';
  /** Item id; negative (temporary) for items created offline. */
  id: number;
  /** Request body: the full input for creates, the changed fields for updates. */
  data?: Record<string, unknown>;
  /** Item name, for messages about failed changes. */
  name: string;
  /** Updates and deletes: the item before the first local change, and its version. */
  base?: Record<string, unknown>;
  baseVersion?: number;
}

/**
 * - `fields`: both sides changed the same fields differently;
 * - `deletedElsewhere`: I edited an item deleted on another device;
 * - `editedElsewhere`: I deleted an item edited on another device.
 */
export type ConflictKind = 'fields' | 'deletedElsewhere' | 'editedElsewhere';

/** A change the server could not apply without the user deciding (OFFLINE_PLAN 2 and 3). */
export interface Conflict {
  key: string;
  path: OutboxPath;
  id: number;
  name: string;
  kind: ConflictKind;
  /** For `fields`: the conflicting field names. */
  fields: string[];
  /** My changed fields (for deletes: my last version of the item). */
  mine: Record<string, unknown>;
  base?: Record<string, unknown>;
  /** The server's current item (null when deleted there). */
  theirs: (Entity & Record<string, unknown>) | null;
  createdAt: number;
}

export function conflictKey(path: OutboxPath, id: number): string {
  return `${path}:${id}`;
}

/** Implemented by the stores, which apply the results of a sync to their local data. */
export interface OutboxTarget {
  /** A queued create (`id` temporary) or update was saved; `item` is the server's version. */
  synced(id: number, item: Entity): void;
  /** The item does not exist on the server (deleted elsewhere, or its creation was rejected). */
  gone(id: number): void;
  /** A temporary id of an item in `path` became `to`; update references to it. */
  remapReference(path: OutboxPath, from: number, to: number): void;
  /** Puts an item back as it was (discarding a queued change). */
  applyRemote(item: Entity): void;
}

export interface SyncFailure {
  name: string;
  messages: string[];
}

export interface SyncResult {
  synced: number;
  failures: SyncFailure[];
  /** Changes moved to the conflicts list for the user to resolve. */
  conflicts: number;
}

type SendOutcome =
  'synced' | 'stop' | SyncFailure | { theirs: (Entity & Record<string, unknown>) | null };

/** Fields that refer to other items, and the collection they refer to. */
const REFERENCES: Record<string, OutboxPath> = {
  category: 'categories',
  parent: 'tasks',
  recurrence_parent: 'events',
};
const STORAGE_KEY = 'outbox';
const RETRY_MS = 30_000;

interface Stored {
  userId: number | null;
  changes: PendingChange[];
  idMap: [number, number][];
}

export function isTemporaryId(id: number): boolean {
  return id < 0;
}

/** A request that failed because the server could not be reached (or is down). */
export { isUnavailableError as isConnectionError } from './connectivity.service';

/**
 * The offline outbox: changes made while offline (or while older changes are still waiting)
 * are queued here, persisted on the device, and sent to the API in order once it is reachable.
 */
@Injectable({ providedIn: 'root' })
export class OutboxService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly lock = inject(TAB_LOCK);
  private readonly channel = inject(TAB_CHANNEL);
  /** Writes of the queue to device storage, in order. */
  private writing: Promise<unknown> = Promise.resolve();

  private readonly _changes = signal<PendingChange[]>([]);
  private readonly _idMap = signal(new Map<number, number>());
  private readonly _syncing = signal(false);
  private readonly targets = new Map<OutboxPath, OutboxTarget>();
  private flushing: Promise<SyncResult> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private lastTemporaryId = 0;

  readonly changes = this._changes.asReadonly();
  readonly count = computed(() => this._changes().length);
  readonly syncing = this._syncing.asReadonly();
  /** Emits after every sync that sent or rejected at least one change. */
  readonly results = new Subject<SyncResult>();
  /** Changes that conflict with edits made elsewhere (handled by ConflictsService). */
  readonly conflicts = new Subject<Conflict>();

  constructor() {
    // Unsynced changes belong to the user who made them: drop them on sign-out.
    this.auth.signedOut.subscribe(() => void this.clear());
  }

  register(path: OutboxPath, target: OutboxTarget): void {
    this.targets.set(path, target);
  }

  newTemporaryId(): number {
    this.lastTemporaryId = Math.min(this.lastTemporaryId - 1, -Date.now());
    return this.lastTemporaryId;
  }

  /** The real id of an item created offline once it has been synced, else `id`. */
  resolve(id: number): number {
    return this._idMap().get(id) ?? id;
  }

  pending(path: OutboxPath): PendingChange[] {
    return this._changes().filter((change) => change.path === path);
  }

  /** Queues a change, merging it with earlier changes to the same item. */
  add(change: PendingChange): void {
    const changes = [...this._changes()];
    const same = (c: PendingChange) => c.path === change.path && c.id === change.id;

    if (change.kind === 'update') {
      const earlier = changes.find((c) => same(c) && c.kind !== 'delete');
      if (earlier) {
        const index = changes.indexOf(earlier);
        changes[index] = {
          ...earlier,
          data: { ...earlier.data, ...change.data },
          name: change.name,
        };
        this.save(changes);
        return;
      }
    }

    if (change.kind === 'delete') {
      if (changes.some((c) => same(c) && c.kind === 'create')) {
        // Never reached the server: forget it and everything created inside it.
        this.save(this.withoutDependents(changes, change.path, change.id).changes);
        return;
      }
      // An edit queued earlier knows what the item looked like before my changes.
      const earlier = changes.find((c) => same(c) && c.kind === 'update');
      const deletion = earlier
        ? {
            ...change,
            base: change.base ?? earlier.base,
            baseVersion: change.baseVersion ?? earlier.baseVersion,
          }
        : change;
      this.save([...changes.filter((c) => !same(c)), deletion]);
      return;
    }

    this.save([...changes, change]);
  }

  /**
   * A change the server rejected because the item changed (409, `theirs` = its current
   * version) or was deleted (404, `theirs` = null) elsewhere: queues my changes merged onto
   * their version, or reports a conflict for the user.
   */
  rejected(change: PendingChange, theirs: (Entity & Record<string, unknown>) | null): void {
    const retry = this.merge(change, theirs);
    if (retry === 'done') return;
    if (retry) {
      this.add(retry);
      return;
    }
    this.conflicts.next(this.toConflict(change, theirs));
  }

  /**
   * Drops a queued change and undoes it on this device: a new item disappears, an edited or
   * deleted item is put back as it was.
   */
  discard(change: PendingChange): void {
    const target = this.targets.get(change.path);
    const changes = this._changes().filter((c) => c !== change);
    if (change.kind === 'create') {
      const dropped = this.withoutDependents(changes, change.path, change.id);
      this.save(dropped.changes);
      target?.gone(change.id);
      for (const removed of dropped.removed) this.targets.get(removed.path)?.gone(removed.id);
      return;
    }
    this.save(changes);
    if (change.base) {
      target?.applyRemote(change.base as unknown as Entity);
    }
  }

  /** Sends queued changes in order. Stops at the first connection problem. */
  flush(): Promise<SyncResult> {
    // One tab at a time; the queue is re-read inside the lock, so changes another tab made
    // or already sent are seen.
    this.flushing ??= this.lock(SYNC_LOCK, async () => {
      await this.restore();
      return this.doFlush();
    }).finally(() => (this.flushing = null));
    return this.flushing;
  }

  /** Loads the queue saved on this device (after the session has been restored). */
  async restore(): Promise<void> {
    let value: string | null;
    let written: Promise<unknown>;
    do {
      written = this.writing;
      await written;
      ({ value } = await Preferences.get({ key: STORAGE_KEY }).catch(() => ({ value: null })));
      // A change queued while reading isn't in what was read: read again, or it would be lost.
    } while (written !== this.writing);
    if (!value) {
      // Nothing stored: nothing waiting (another tab may have sent it all).
      this._changes.set([]);
      return;
    }
    try {
      const stored = JSON.parse(value) as Stored;
      const userId = this.auth.user()?.id ?? null;
      if (userId !== null && stored.userId !== null && stored.userId !== userId) {
        await this.clear();
        return;
      }
      this._changes.set(stored.changes ?? []);
      this._idMap.set(new Map(stored.idMap ?? []));
    } catch {
      await this.clear();
    }
  }

  async clear(): Promise<void> {
    this._changes.set([]);
    this._idMap.set(new Map());
    this.cancelRetry();
    // After the writes still under way, which would bring the queue back.
    this.writing = this.writing.then(() =>
      Preferences.remove({ key: STORAGE_KEY }).catch(() => undefined),
    );
    await this.writing;
  }

  private async doFlush(): Promise<SyncResult> {
    this.cancelRetry();
    const result: SyncResult = { synced: 0, failures: [], conflicts: 0 };
    if (this.auth.token() === null) return result;
    this._syncing.set(true);
    try {
      let merged = false; // the head change was already merged once
      while (this._changes().length) {
        const change = this._changes()[0];
        const outcome = await this.send(change);
        if (outcome === 'stop') {
          this.scheduleRetry();
          break;
        }
        let changes = this._changes().slice(1);
        if (outcome !== 'synced' && 'theirs' in outcome) {
          const retry = merged ? null : this.merge(change, outcome.theirs);
          if (retry === 'done') {
            result.synced++;
          } else if (retry) {
            // Re-send only my changes on top of the server's current version.
            merged = true;
            this.save([retry, ...changes]);
            continue;
          } else {
            this.conflicts.next(this.toConflict(change, outcome.theirs));
            result.conflicts++;
          }
          merged = false;
          this.save(changes);
          continue;
        }
        merged = false;
        if (outcome === 'synced') {
          result.synced++;
        } else {
          result.failures.push({ name: change.name, messages: outcome.messages });
          const target = this.targets.get(change.path);
          if (change.kind !== 'create' && change.base) {
            // Still there, but the change was refused (e.g. the user may only view it now).
            target?.applyRemote(change.base as unknown as Entity);
          } else {
            target?.gone(this.resolve(change.id));
          }
          if (change.kind === 'create') {
            // Items created inside the rejected one cannot be saved either.
            const dropped = this.withoutDependents(changes, change.path, change.id);
            changes = dropped.changes;
            for (const removed of dropped.removed) {
              this.targets.get(removed.path)?.gone(removed.id);
            }
          }
        }
        this.save(changes);
      }
    } finally {
      this._syncing.set(false);
    }
    if (result.synced || result.failures.length || result.conflicts) {
      this.results.next(result);
    }
    return result;
  }

  /**
   * After a 409: merges my changes with the server's version. Returns the change to re-send,
   * 'done' when nothing is left to send, or null when the user has to decide.
   */
  private merge(
    change: PendingChange,
    theirs: (Entity & Record<string, unknown>) | null,
  ): PendingChange | 'done' | null {
    if (change.kind !== 'update' || !theirs) return null;
    const { changes, conflicts } = threeWayMerge(change.base, change.data ?? {}, theirs);
    if (conflicts.length) return null;
    if (!Object.keys(changes).length) {
      this.targets.get(change.path)?.synced(this.resolve(change.id), theirs);
      return 'done';
    }
    return { ...change, data: changes, base: theirs, baseVersion: theirs.version as number };
  }

  private toConflict(
    change: PendingChange,
    theirs: (Entity & Record<string, unknown>) | null,
  ): Conflict {
    const id = this.resolve(change.id);
    const kind: ConflictKind =
      change.kind === 'delete' ? 'editedElsewhere' : theirs ? 'fields' : 'deletedElsewhere';
    const fields =
      kind === 'fields' ? threeWayMerge(change.base, change.data ?? {}, theirs!).conflicts : [];
    return {
      key: conflictKey(change.path, id),
      path: change.path,
      id,
      name: change.name,
      kind,
      fields,
      mine: change.kind === 'delete' ? (change.base ?? {}) : (change.data ?? {}),
      base: change.base,
      theirs,
      createdAt: Date.now(),
    };
  }

  private async send(change: PendingChange): Promise<SendOutcome> {
    const url = `/api/${change.path}/`;
    const id = this.resolve(change.id);
    const data = this.resolveReferences(change.data);
    const target = this.targets.get(change.path);
    // Edits and deletes are conditional on the version they were based on.
    const headers =
      change.kind !== 'create' && change.baseVersion !== undefined && !isTemporaryId(id)
        ? new HttpHeaders({ 'If-Match': String(change.baseVersion) })
        : undefined;
    try {
      if (change.kind === 'create') {
        const item = await firstValueFrom(this.http.post<Entity>(url, data));
        this._idMap.update((map) => new Map(map).set(change.id, item.id));
        target?.synced(change.id, item);
        for (const other of this.targets.values()) {
          other.remapReference(change.path, change.id, item.id);
        }
      } else if (change.kind === 'update') {
        const item = await firstValueFrom(
          this.http.patch<Entity>(`${url}${id}/`, data, { headers }),
        );
        target?.synced(id, item);
      } else {
        await firstValueFrom(this.http.delete(`${url}${id}/`, { headers }));
      }
      return 'synced';
    } catch (error) {
      if (!(error instanceof HttpErrorResponse)) throw error;
      if (error.status === 0 || error.status === 401 || error.status >= 500) {
        return 'stop';
      }
      if (error.status === 409) {
        // Changed elsewhere since my change was made.
        return { theirs: error.error?.current ?? null };
      }
      if (error.status === 404) {
        // Deleting something already deleted elsewhere: done. Editing it: the user decides.
        return change.kind === 'delete' ? 'synced' : { theirs: null };
      }
      const { fields, general } = parseServerErrors(error);
      return { name: change.name, messages: [...general, ...Object.values(fields).flat()] };
    }
  }

  /** Replaces temporary ids in reference fields with the real ids once known. */
  private resolveReferences(data?: Record<string, unknown>) {
    if (!data) return data;
    const resolved = { ...data };
    for (const field of Object.keys(REFERENCES)) {
      if (typeof resolved[field] === 'number') {
        resolved[field] = this.resolve(resolved[field] as number);
      }
    }
    return resolved;
  }

  /** Removes the changes of an unsynced item and of items that reference it, recursively. */
  private withoutDependents(changes: PendingChange[], path: OutboxPath, id: number) {
    const doomed = [{ path, id }];
    const removed: { path: OutboxPath; id: number }[] = [];
    let remaining = changes;
    while (doomed.length) {
      const item = doomed.pop()!;
      const references = (c: PendingChange) =>
        Object.entries(REFERENCES).some(
          ([field, target]) => target === item.path && c.data?.[field] === item.id,
        );
      for (const c of remaining) {
        if (c.kind === 'create' && references(c)) {
          doomed.push({ path: c.path, id: c.id });
          removed.push({ path: c.path, id: c.id });
        }
      }
      remaining = remaining.filter(
        (c) =>
          !((c.path === item.path && c.id === item.id) || (c.kind !== 'create' && references(c))),
      );
      remaining = remaining.filter((c) => !removed.some((r) => r.path === c.path && r.id === c.id));
    }
    return { changes: remaining, removed };
  }

  private save(changes: PendingChange[], notify = true): void {
    this._changes.set(changes);
    if (notify) this.channel.post('outbox');
    // The id map stays in memory after syncing: open pages may still use temporary ids.
    const stored: Stored = {
      userId: this.auth.user()?.id ?? null,
      changes,
      idMap: [...this._idMap()],
    };
    this.writing = this.writing.then(() =>
      (changes.length
        ? Preferences.set({ key: STORAGE_KEY, value: JSON.stringify(stored) })
        : Preferences.remove({ key: STORAGE_KEY })
      ).catch(() => undefined),
    );
  }

  private scheduleRetry(): void {
    this.cancelRetry();
    this.retryTimer = setTimeout(() => void this.flush(), RETRY_MS);
  }

  private cancelRetry(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }
}
