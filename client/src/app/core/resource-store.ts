import { HttpClient, HttpErrorResponse, HttpHeaders, HttpParams } from '@angular/common/http';
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { Subject, firstValueFrom } from 'rxjs';

import { AuthService } from './auth.service';
import { Entity, Page } from './models';
import { ConnectivityService } from './connectivity.service';
import { LOCAL_DB } from './local-db';
import { runLocalQuery } from './local-query';
import { newClientId, sameValue } from './merge';
import {
  OutboxPath,
  OutboxService,
  OutboxTarget,
  PendingChange,
  isConnectionError,
  isTemporaryId,
} from './outbox.service';
import { PagedQuery, QueryPage, QueryParams, QuerySource } from './paged-query';

const PAGE_SIZE = 100;

function isConflict(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 409;
}

function changedFields<T, I>(current: T, changes: Partial<I>): Partial<I> {
  const record = current as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(changes).filter(([field, value]) => !sameValue(record[field], value)),
  ) as Partial<I>;
}

function isNotFound(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 404;
}

/** The server's current item from a 409 answer (null for 404: deleted). */
function theirsOf(error: unknown): (Entity & Record<string, unknown>) | null {
  return isConflict(error) ? ((error as HttpErrorResponse).error?.current ?? null) : null;
}

/**
 * One REST collection (`/api/<path>/`) of the signed-in user, exposed as signals, with
 * server-side paged queries and offline support:
 * - every item the app receives is also stored on the device (IndexedDB, write-through) and
 *   loaded from there at start-up, so data is available while the server is unreachable;
 * - lists and lookups fall back to the device data when the API cannot be reached;
 * - changes made while it is unreachable (or while older changes are still queued) are
 *   applied locally and queued in the outbox.
 */
@Injectable()
export abstract class ResourceStore<T extends Entity, TInput>
  implements QuerySource<T>, OutboxTarget
{
  protected readonly http = inject(HttpClient);
  protected readonly outbox = inject(OutboxService);
  private readonly connectivity = inject(ConnectivityService);
  protected readonly db = inject(LOCAL_DB);
  protected abstract readonly path: OutboxPath;
  /** Fields searched by `?search=` (same as the API's `search_fields`). */
  protected abstract readonly searchFields: readonly (keyof T)[];

  private readonly _items = signal<T[]>([]);
  private readonly _loaded = signal(false);
  private readonly _loading = signal(false);
  /** Loaded from the server in this session (not only from the device). */
  private readonly _fresh = signal(false);
  private pending: Promise<void> | null = null;
  /** Device database writes, in order. */
  private writes: Promise<void> = Promise.resolve();
  private readonly queries = new Set<PagedQuery<T>>();

  readonly items = this._items.asReadonly();
  /** Data is available (from the server or from the device). */
  readonly loaded = this._loaded.asReadonly();
  /** Data comes from the server in this session (else possibly stale device data). */
  readonly fresh = this._fresh.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly byId = computed(() => new Map(this._items().map((item) => [item.id, item])));
  /** Emits after any local change to the data (create, update, delete, sync). */
  readonly changed = new Subject<void>();

  constructor() {
    const auth = inject(AuthService);
    // Forget everything when the user signs out.
    effect(() => {
      if (auth.token() === null) {
        untracked(() => this.reset());
      }
    });
    // `path` is set by the subclass after this constructor has run.
    queueMicrotask(() => this.outbox.register(this.path, this));
  }

  protected get url(): string {
    return `/api/${this.path}/`;
  }

  /** Field values of a new item that the server would fill in. */
  protected defaults(): Partial<T> {
    return {};
  }

  /** The cached item, also when `id` is the temporary id of an item synced since. */
  find(id: number): T | undefined {
    return this.byId().get(this.outbox.resolve(id));
  }

  /**
   * A server-side filtered/sorted, paged list. Call `release` when the page that uses it is
   * destroyed (or use `watchQuery`).
   */
  query(params: QueryParams, pageSize = 25, matches?: (item: T) => boolean): PagedQuery<T> {
    const query = new PagedQuery<T>(this, params, pageSize, matches);
    this.queries.add(query);
    return query;
  }

  /** Like `query`, released automatically with the calling component (injection context). */
  watchQuery(params: QueryParams, pageSize = 25, matches?: (item: T) => boolean): PagedQuery<T> {
    const query = this.query(params, pageSize, matches);
    inject(DestroyRef).onDestroy(() => this.release(query));
    return query;
  }

  release(query: PagedQuery<T>): void {
    this.queries.delete(query);
  }

  /** Reloads every active query (e.g. after reconnecting). */
  reloadQueries(): Promise<void[]> {
    return Promise.all([...this.queries].map((query) => query.reload()));
  }

  /** Loads what is stored on the device (at start-up, before the server answers). */
  async hydrate(): Promise<void> {
    const rows = await this.table.toArray().catch(() => [] as T[]);
    if (rows.length) {
      const known = new Set(this._items().map((item) => item.id));
      this._items.update((items) => [...items, ...rows.filter((row) => !known.has(row.id))]);
    }
    // The device holds the whole collection once it has been loaded in full before.
    const complete = await this.db.meta.get(this.completeKey).catch(() => undefined);
    if (complete?.value) {
      this._loaded.set(true);
    }
  }

  /** Replaces the data in memory with what is on the device (another tab changed it). */
  async refreshFromDevice(): Promise<void> {
    await this.writes;
    const rows = await this.table.toArray().catch(() => null);
    if (rows === null) return;
    this._items.set(rows);
    for (const query of this.queries) {
      query.reload().catch(() => undefined);
    }
  }

  /** Waits for pending device database writes (tests, sign-out). */
  whenPersisted(): Promise<void> {
    return this.writes;
  }

  /** Removes device data outside the retention window (see subclasses). */
  async prune(): Promise<void> {
    // Kept in full by default.
  }

  async fetchPage(params: QueryParams, page: number, pageSize: number): Promise<QueryPage<T>> {
    if (this.connectivity.reachable()) {
      try {
        const response = await this.requestPage(params, page, pageSize);
        return { ...response, results: this.overlay(response.results, page === 1) };
      } catch (error) {
        if (!isConnectionError(error)) throw error;
      }
    }
    return this.localPage(params, page, pageSize);
  }

  /** The same query run on the data stored on this device. */
  async localPage(params: QueryParams, page: number, pageSize: number): Promise<QueryPage<T>> {
    await this.writes;
    const rows = await this.table.toArray();
    return { ...runLocalQuery(rows, params, page, pageSize, this.searchFields), local: true };
  }

  /** All items matching server-side filters (every page), with queued local changes. */
  async fetchMatching(params: QueryParams): Promise<T[]> {
    const items: T[] = [];
    for (let page = 1; ; page++) {
      const response = await this.requestPage(params, page, PAGE_SIZE);
      items.push(...response.results);
      if (!response.next) {
        return this.overlay(items, true);
      }
    }
  }

  /** Adds fetched items to the cache (`byId`) without marking the collection loaded. */
  cacheItems(items: T[]): void {
    for (const item of items) {
      this.upsert(item);
    }
  }

  /** Loads the collection once; pass `force` to reload (e.g. pull-to-refresh). */
  load(force = false): Promise<void> {
    if (this.pending) {
      return this.pending;
    }
    if (this._fresh() && !force) {
      return Promise.resolve();
    }
    this._loading.set(true);
    this.pending = this.fetchAll()
      .then((items) => {
        const all = this.overlay(items, true);
        this._items.set(all);
        this._loaded.set(true);
        this._fresh.set(true);
        this.persistAll(all);
      })
      .finally(() => {
        this._loading.set(false);
        this.pending = null;
      });
    return this.pending;
  }

  /** Returns the item from the cache, fetching it if needed. */
  async get(id: number): Promise<T> {
    const cached = this.find(id);
    if (cached) {
      return cached;
    }
    id = this.outbox.resolve(id);
    if (!isTemporaryId(id) && this.connectivity.reachable()) {
      try {
        const item = await firstValueFrom(this.http.get<T>(`${this.url}${id}/`));
        this.upsert(item);
        return item;
      } catch (error) {
        if (!isConnectionError(error)) throw error;
      }
    }
    const stored = await this.table.get(id).catch(() => undefined);
    if (!stored) {
      throw new Error(`Item ${id} is not available on this device`);
    }
    this.upsert(stored, false);
    return stored;
  }

  async create(input: TInput, clientId = newClientId()): Promise<T> {
    // The client id makes retries safe: the server returns the existing item.
    const body = { ...input, client_id: clientId } as Record<string, unknown>;
    if (!this.mustQueue()) {
      try {
        const item = await firstValueFrom(this.http.post<T>(this.url, body));
        this._items.update((items) => [...items, item]);
        this.persist([item]);
        // Where a new item belongs in a sorted, paged list is known only to the server.
        for (const query of this.queries) {
          query.reload().catch(() => undefined);
        }
        this.changed.next();
        return item;
      } catch (error) {
        if (!isConnectionError(error)) throw error;
      }
    }
    const now = new Date().toISOString();
    const item = {
      ...this.defaults(),
      ...body,
      id: this.outbox.newTemporaryId(),
      created_at: now,
      updated_at: now,
    } as unknown as T;
    this.outbox.add({ path: this.path, kind: 'create', id: item.id, data: body, name: item.name });
    this.flushSoon();
    this._items.update((items) => [...items, item]);
    this.persist([item]);
    for (const query of this.queries) {
      query.itemCreatedLocally(item);
    }
    this.changed.next();
    return item;
  }

  async update(id: number, changes: Partial<TInput>): Promise<T> {
    id = this.outbox.resolve(id);
    const current = this.byId().get(id);
    if (current) {
      // Only what actually changed: forms submit every field, and sending unchanged ones
      // would overwrite (and conflict with) edits made elsewhere.
      changes = changedFields(current, changes);
      if (!Object.keys(changes).length) return current;
    }
    if (!this.mustQueue(id)) {
      try {
        const item = await firstValueFrom(
          this.http.patch<T>(`${this.url}${id}/`, changes, { headers: this.ifMatch(current) }),
        );
        this.applyUpdate(item);
        return item;
      } catch (error) {
        if (current && (isConflict(error) || isNotFound(error))) {
          // Changed (409) or deleted (404) elsewhere: merge, or let the user decide.
          const item = { ...current, ...changes, updated_at: new Date().toISOString() } as T;
          this.applyUpdate(item);
          this.outbox.rejected(this.updateChange(current, changes), theirsOf(error));
          this.flushSoon();
          return item;
        }
        if (!isConnectionError(error)) throw error;
      }
    }
    if (!current) {
      throw new Error(`Unknown item ${id}`);
    }
    const item = { ...current, ...changes, updated_at: new Date().toISOString() } as T;
    this.outbox.add(this.updateChange(current, changes));
    this.flushSoon();
    this.applyUpdate(item);
    return item;
  }

  async remove(id: number): Promise<void> {
    id = this.outbox.resolve(id);
    const current = this.byId().get(id);
    let queued = this.mustQueue(id);
    if (!queued) {
      try {
        await firstValueFrom(
          this.http.delete(`${this.url}${id}/`, { headers: this.ifMatch(current) }),
        );
      } catch (error) {
        if (isConflict(error)) {
          // Edited elsewhere since I loaded it: the user decides.
          this.outbox.rejected(this.deleteChange(id, current), theirsOf(error));
        } else if (!isNotFound(error)) {
          // 404: already deleted elsewhere, nothing left to do.
          if (!isConnectionError(error)) throw error;
          queued = true;
        }
      }
    }
    if (queued) {
      this.outbox.add(this.deleteChange(id, current));
      this.flushSoon();
    }
    this.removeWhere((item) => item.id === id);
  }

  /** Drops cached items, e.g. ones deleted on the server by a cascade. */
  removeWhere(predicate: (item: T) => boolean): void {
    const removed = this._items().filter(predicate);
    this._items.update((items) => items.filter((item) => !predicate(item)));
    this.persist(
      [],
      removed.map((item) => item.id),
    );
    for (const query of this.queries) {
      query.itemsRemoved(predicate);
    }
    this.changed.next();
  }

  reset(): void {
    this._items.set([]);
    this._loaded.set(false);
    this._fresh.set(false);
    for (const query of this.queries) {
      query.clear();
    }
  }

  // Delta sync (changes made on other devices)

  /** Whether an item changed elsewhere should be kept on this device (retention window). */
  wanted(item: T): boolean {
    void item;
    return true;
  }

  /** Applies an item created or changed on another device. */
  applyRemote(item: T): void {
    this.applyUpdate(item);
  }

  /** Applies a deletion made on another device. */
  removeRemote(id: number): void {
    if (this.byId().has(id)) {
      this.removeWhere((item) => item.id === id);
    } else {
      this.persist([], [id]);
    }
  }

  // OutboxTarget

  synced(id: number, item: Entity): void {
    const synced = item as T;
    if (id !== synced.id) {
      this._items.update((items) =>
        items.map((existing) => (existing.id === id ? synced : existing)),
      );
      this.persist([synced], [id]);
      for (const query of this.queries) {
        query.itemReplaced(id, synced);
      }
      this.changed.next();
    } else {
      this.applyUpdate(synced);
    }
  }

  gone(id: number): void {
    this.removeWhere((item) => item.id === id);
  }

  remapReference(path: OutboxPath, from: number, to: number): void {
    void path;
    void from;
    void to;
  }

  protected upsert(item: T, store = true): void {
    this._items.update((items) =>
      items.some((existing) => existing.id === item.id)
        ? items.map((existing) => (existing.id === item.id ? item : existing))
        : [...items, item],
    );
    if (store) {
      this.persist([item]);
    }
  }

  protected get table() {
    return this.db.table_<T>(this.path);
  }

  /** Ids with queued changes: always kept on the device, whatever their age. */
  protected pendingIds(): Set<number> {
    return new Set(this.outbox.pending(this.path).map((change) => this.outbox.resolve(change.id)));
  }

  private get completeKey(): string {
    return `complete:${this.path}`;
  }

  /** Writes items to the device database (in order with other writes; errors ignored). */
  private persist(put: T[], remove: number[] = []): void {
    if (!put.length && !remove.length) return;
    this.writes = this.writes
      .then(async () => {
        if (remove.length) await this.table.bulkDelete(remove);
        if (put.length) await this.table.bulkPut(put);
      })
      .catch(() => undefined);
  }

  /** Replaces the stored collection after a full load. */
  private persistAll(items: T[]): void {
    this.writes = this.writes
      .then(async () => {
        await this.db.transaction('rw', this.table, this.db.meta, async () => {
          await this.table.clear();
          await this.table.bulkPut(items);
          await this.db.meta.put({ key: this.completeKey, value: true });
        });
      })
      .catch(() => undefined);
  }

  /** Replaces a reference field (e.g. `category`) holding `from` with `to` in cached items. */
  protected remapField(field: keyof T, from: number, to: number): void {
    const affected = this.items().filter((item) => item[field] === from);
    for (const item of affected) {
      this.applyUpdate({ ...item, [field]: to });
    }
  }

  /** Changes a cached item (here only: nothing is sent). */
  protected applyUpdate(item: T): void {
    this.upsert(item);
    for (const query of this.queries) {
      query.itemUpdated(item);
    }
    this.changed.next();
  }

  private updateChange(current: T, changes: Partial<TInput>): PendingChange {
    return {
      path: this.path,
      kind: 'update',
      id: current.id,
      data: changes as Record<string, unknown>,
      name: (changes as Partial<Entity>).name ?? current.name,
      base: { ...current } as Record<string, unknown>,
      baseVersion: current.version,
    };
  }

  private deleteChange(id: number, current: T | undefined): PendingChange {
    return {
      path: this.path,
      kind: 'delete',
      id,
      name: current?.name ?? '',
      base: current ? ({ ...current } as Record<string, unknown>) : undefined,
      baseVersion: current?.version,
    };
  }

  private ifMatch(item: T | undefined): HttpHeaders | undefined {
    return item?.version !== undefined
      ? new HttpHeaders({ 'If-Match': String(item.version) })
      : undefined;
  }

  /** API unreachable, an item that only exists locally, or older changes still waiting. */
  private mustQueue(id?: number): boolean {
    return (
      !this.connectivity.reachable() ||
      this.outbox.count() > 0 ||
      (id !== undefined && isTemporaryId(id))
    );
  }

  /** When online with a backlog, send it right away (keeps the order of changes). */
  private flushSoon(): void {
    if (this.connectivity.reachable()) {
      void this.outbox.flush();
    }
  }

  /** Server data with queued local changes applied on top. */
  private overlay(items: T[], withCreates: boolean): T[] {
    const pending = this.outbox.pending(this.path);
    if (!pending.length) {
      return items;
    }
    const local = this.byId();
    const deleted = new Set(
      pending.filter((c) => c.kind === 'delete').map((c) => this.outbox.resolve(c.id)),
    );
    const updated = new Set(
      pending.filter((c) => c.kind === 'update').map((c) => this.outbox.resolve(c.id)),
    );
    const result = items
      .filter((item) => !deleted.has(item.id))
      .map((item) => (updated.has(item.id) ? (local.get(item.id) ?? item) : item));
    if (!withCreates) {
      return result;
    }
    const created = pending
      .filter((c) => c.kind === 'create')
      .map((c) => local.get(c.id))
      .filter((item): item is T => item !== undefined && !result.some((r) => r.id === item.id));
    return [...created, ...result];
  }

  private requestPage(params: QueryParams, page: number, pageSize: number): Promise<Page<T>> {
    let httpParams = new HttpParams().set('page', page).set('page_size', pageSize);
    for (const [key, value] of Object.entries(params)) {
      if (value !== null && value !== undefined && value !== '') {
        httpParams = httpParams.set(key, String(value));
      }
    }
    return firstValueFrom(this.http.get<Page<T>>(this.url, { params: httpParams }));
  }

  private async fetchAll(): Promise<T[]> {
    const items: T[] = [];
    for (let page = 1; ; page++) {
      const response = await this.requestPage({}, page, PAGE_SIZE);
      items.push(...response.results);
      if (!response.next) {
        return items;
      }
    }
  }
}
