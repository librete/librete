import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Preferences } from '@capacitor/preferences';
import { Subject, firstValueFrom } from 'rxjs';

import { AuthService } from './auth.service';
import { Entity } from './models';
import { parseServerErrors } from './server-errors';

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
}

/** Implemented by the stores, which apply the results of a sync to their local data. */
export interface OutboxTarget {
  /** A queued create (`id` temporary) or update was saved; `item` is the server's version. */
  synced(id: number, item: Entity): void;
  /** The item does not exist on the server (deleted elsewhere, or its creation was rejected). */
  gone(id: number): void;
  /** A temporary id of an item in `path` became `to`; update references to it. */
  remapReference(path: OutboxPath, from: number, to: number): void;
}

export interface SyncFailure {
  name: string;
  messages: string[];
}

export interface SyncResult {
  synced: number;
  failures: SyncFailure[];
}

/** Fields that refer to other items, and the collection they refer to. */
const REFERENCES: Record<string, OutboxPath> = { category: 'categories', parent: 'tasks' };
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

/** A request that failed because the server could not be reached. */
export function isConnectionError(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 0;
}

/**
 * The offline outbox: changes made while offline (or while older changes are still waiting)
 * are queued here, persisted on the device, and sent to the API in order once it is reachable.
 */
@Injectable({ providedIn: 'root' })
export class OutboxService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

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
      this.save([...changes.filter((c) => !same(c)), change]);
      return;
    }

    this.save([...changes, change]);
  }

  /** Sends queued changes in order. Stops at the first connection problem. */
  flush(): Promise<SyncResult> {
    this.flushing ??= this.doFlush().finally(() => (this.flushing = null));
    return this.flushing;
  }

  /** Loads the queue saved on this device (after the session has been restored). */
  async restore(): Promise<void> {
    const { value } = await Preferences.get({ key: STORAGE_KEY }).catch(() => ({ value: null }));
    if (!value) return;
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
    await Preferences.remove({ key: STORAGE_KEY }).catch(() => undefined);
  }

  private async doFlush(): Promise<SyncResult> {
    this.cancelRetry();
    const result: SyncResult = { synced: 0, failures: [] };
    if (this.auth.token() === null) return result;
    this._syncing.set(true);
    try {
      while (this._changes().length) {
        const change = this._changes()[0];
        const outcome = await this.send(change);
        if (outcome === 'stop') {
          this.scheduleRetry();
          break;
        }
        let changes = this._changes().slice(1);
        if (outcome === 'synced') {
          result.synced++;
        } else {
          result.failures.push({ name: change.name, messages: outcome.messages });
          this.targets.get(change.path)?.gone(this.resolve(change.id));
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
    if (result.synced || result.failures.length) {
      this.results.next(result);
    }
    return result;
  }

  private async send(change: PendingChange): Promise<'synced' | 'stop' | SyncFailure> {
    const url = `/api/${change.path}/`;
    const id = this.resolve(change.id);
    const data = this.resolveReferences(change.data);
    const target = this.targets.get(change.path);
    try {
      if (change.kind === 'create') {
        const item = await firstValueFrom(this.http.post<Entity>(url, data));
        this._idMap.update((map) => new Map(map).set(change.id, item.id));
        target?.synced(change.id, item);
        for (const other of this.targets.values()) {
          other.remapReference(change.path, change.id, item.id);
        }
      } else if (change.kind === 'update') {
        const item = await firstValueFrom(this.http.patch<Entity>(`${url}${id}/`, data));
        target?.synced(id, item);
      } else {
        await firstValueFrom(this.http.delete(`${url}${id}/`));
      }
      return 'synced';
    } catch (error) {
      if (!(error instanceof HttpErrorResponse)) throw error;
      if (error.status === 0 || error.status === 401 || error.status >= 500) {
        return 'stop';
      }
      if (error.status === 404) {
        // Deleted elsewhere: there is nothing left to update or delete.
        if (change.kind !== 'delete') target?.gone(id);
        return 'synced';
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

  private save(changes: PendingChange[]): void {
    this._changes.set(changes);
    // The id map stays in memory after syncing: open pages may still use temporary ids.
    const stored: Stored = {
      userId: this.auth.user()?.id ?? null,
      changes,
      idMap: [...this._idMap()],
    };
    void (
      changes.length
        ? Preferences.set({ key: STORAGE_KEY, value: JSON.stringify(stored) })
        : Preferences.remove({ key: STORAGE_KEY })
    ).catch(() => undefined);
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
