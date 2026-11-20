import { HttpClient, HttpParams } from '@angular/common/http';
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { Subject, firstValueFrom } from 'rxjs';

import { AuthService } from './auth.service';
import { Entity, Page } from './models';
import { ConnectivityService } from './connectivity.service';
import {
  OutboxPath,
  OutboxService,
  OutboxTarget,
  isConnectionError,
  isTemporaryId,
} from './outbox.service';
import { PagedQuery, QueryParams, QuerySource } from './paged-query';

const PAGE_SIZE = 100;

/**
 * In-memory cache of one REST collection (`/api/<path>/`) of the signed-in user, exposed as
 * signals, with server-side paged queries and offline support: while offline (or while older
 * offline changes are still queued) changes are applied locally and queued in the outbox.
 */
@Injectable()
export abstract class ResourceStore<T extends Entity, TInput>
  implements QuerySource<T>, OutboxTarget
{
  protected readonly http = inject(HttpClient);
  protected readonly outbox = inject(OutboxService);
  private readonly connectivity = inject(ConnectivityService);
  protected abstract readonly path: OutboxPath;

  private readonly _items = signal<T[]>([]);
  private readonly _loaded = signal(false);
  private readonly _loading = signal(false);
  private pending: Promise<void> | null = null;
  private readonly queries = new Set<PagedQuery<T>>();

  readonly items = this._items.asReadonly();
  readonly loaded = this._loaded.asReadonly();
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

  async fetchPage(params: QueryParams, page: number, pageSize: number): Promise<Page<T>> {
    const response = await this.requestPage(params, page, pageSize);
    return { ...response, results: this.overlay(response.results, page === 1) };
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
    if (this._loaded() && !force) {
      return Promise.resolve();
    }
    this._loading.set(true);
    this.pending = this.fetchAll()
      .then((items) => {
        this._items.set(this.overlay(items, true));
        this._loaded.set(true);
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
    if (isTemporaryId(id)) {
      throw new Error(`Unknown local item ${id}`);
    }
    const item = await firstValueFrom(this.http.get<T>(`${this.url}${id}/`));
    this.upsert(item);
    return item;
  }

  async create(input: TInput): Promise<T> {
    if (!this.mustQueue()) {
      try {
        const item = await firstValueFrom(this.http.post<T>(this.url, input));
        this._items.update((items) => [...items, item]);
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
      ...input,
      id: this.outbox.newTemporaryId(),
      created_at: now,
      updated_at: now,
    } as unknown as T;
    this.queue('create', item, input as Record<string, unknown>);
    this._items.update((items) => [...items, item]);
    for (const query of this.queries) {
      query.itemCreatedLocally(item);
    }
    this.changed.next();
    return item;
  }

  async update(id: number, changes: Partial<TInput>): Promise<T> {
    id = this.outbox.resolve(id);
    if (!this.mustQueue(id)) {
      try {
        const item = await firstValueFrom(this.http.patch<T>(`${this.url}${id}/`, changes));
        this.applyUpdate(item);
        return item;
      } catch (error) {
        if (!isConnectionError(error)) throw error;
      }
    }
    const current = this.byId().get(id);
    if (!current) {
      throw new Error(`Unknown item ${id}`);
    }
    const item = { ...current, ...changes, updated_at: new Date().toISOString() } as T;
    this.queue('update', item, changes as Record<string, unknown>);
    this.applyUpdate(item);
    return item;
  }

  async remove(id: number): Promise<void> {
    id = this.outbox.resolve(id);
    let queued = this.mustQueue(id);
    if (!queued) {
      try {
        await firstValueFrom(this.http.delete(`${this.url}${id}/`));
      } catch (error) {
        if (!isConnectionError(error)) throw error;
        queued = true;
      }
    }
    if (queued) {
      const name = this.byId().get(id)?.name ?? '';
      this.outbox.add({ path: this.path, kind: 'delete', id, name });
      this.flushSoon();
    }
    this.removeWhere((item) => item.id === id);
  }

  /** Drops cached items, e.g. ones deleted on the server by a cascade. */
  removeWhere(predicate: (item: T) => boolean): void {
    this._items.update((items) => items.filter((item) => !predicate(item)));
    for (const query of this.queries) {
      query.itemsRemoved(predicate);
    }
    this.changed.next();
  }

  reset(): void {
    this._items.set([]);
    this._loaded.set(false);
    for (const query of this.queries) {
      query.clear();
    }
  }

  // OutboxTarget

  synced(id: number, item: Entity): void {
    const synced = item as T;
    if (id !== synced.id) {
      this._items.update((items) =>
        items.map((existing) => (existing.id === id ? synced : existing)),
      );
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

  protected upsert(item: T): void {
    this._items.update((items) =>
      items.some((existing) => existing.id === item.id)
        ? items.map((existing) => (existing.id === item.id ? item : existing))
        : [...items, item],
    );
  }

  /** Replaces a reference field (e.g. `category`) holding `from` with `to` in cached items. */
  protected remapField(field: keyof T, from: number, to: number): void {
    const affected = this.items().filter((item) => item[field] === from);
    for (const item of affected) {
      this.applyUpdate({ ...item, [field]: to });
    }
  }

  private applyUpdate(item: T): void {
    this.upsert(item);
    for (const query of this.queries) {
      query.itemUpdated(item);
    }
    this.changed.next();
  }

  /** API unreachable, an item that only exists locally, or older changes still waiting. */
  private mustQueue(id?: number): boolean {
    return (
      !this.connectivity.reachable() ||
      this.outbox.count() > 0 ||
      (id !== undefined && isTemporaryId(id))
    );
  }

  private queue(kind: 'create' | 'update', item: T, data: Record<string, unknown>): void {
    this.outbox.add({ path: this.path, kind, id: item.id, data, name: item.name });
    this.flushSoon();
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
