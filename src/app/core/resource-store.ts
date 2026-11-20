import { HttpClient, HttpParams } from '@angular/common/http';
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { AuthService } from './auth.service';
import { Entity, Page } from './models';
import { PagedQuery, QueryParams, QuerySource } from './paged-query';

const PAGE_SIZE = 100;

/**
 * In-memory cache of one REST collection (`/api/<path>/`) of the signed-in user, exposed as
 * signals. All pages are loaded; the collections of a personal organizer are small.
 */
@Injectable()
export abstract class ResourceStore<T extends Entity, TInput> implements QuerySource<T> {
  protected readonly http = inject(HttpClient);
  protected abstract readonly path: string;

  private readonly _items = signal<T[]>([]);
  private readonly _loaded = signal(false);
  private readonly _loading = signal(false);
  private pending: Promise<void> | null = null;
  private readonly queries = new Set<PagedQuery<T>>();

  readonly items = this._items.asReadonly();
  readonly loaded = this._loaded.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly byId = computed(() => new Map(this._items().map((item) => [item.id, item])));

  constructor() {
    const auth = inject(AuthService);
    // Forget everything when the user signs out.
    effect(() => {
      if (auth.token() === null) {
        untracked(() => this.reset());
      }
    });
  }

  protected get url(): string {
    return `/api/${this.path}/`;
  }

  /**
   * A server-side filtered/sorted, paged list. Call `release` when the page that uses it is
   * destroyed (`releaseOnDestroy` in a component).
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
    let httpParams = new HttpParams().set('page', page).set('page_size', pageSize);
    for (const [key, value] of Object.entries(params)) {
      if (value !== null && value !== undefined && value !== '') {
        httpParams = httpParams.set(key, String(value));
      }
    }
    return firstValueFrom(this.http.get<Page<T>>(this.url, { params: httpParams }));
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
        this._items.set(items);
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
    const cached = this.byId().get(id);
    if (cached) {
      return cached;
    }
    const item = await firstValueFrom(this.http.get<T>(`${this.url}${id}/`));
    this.upsert(item);
    return item;
  }

  async create(input: TInput): Promise<T> {
    const item = await firstValueFrom(this.http.post<T>(this.url, input));
    this._items.update((items) => [...items, item]);
    // Where a new item belongs in a sorted, paged list is known only to the server.
    for (const query of this.queries) {
      query.reload().catch(() => undefined);
    }
    return item;
  }

  async update(id: number, changes: Partial<TInput>): Promise<T> {
    const item = await firstValueFrom(this.http.patch<T>(`${this.url}${id}/`, changes));
    this.upsert(item);
    for (const query of this.queries) {
      query.itemUpdated(item);
    }
    return item;
  }

  async remove(id: number): Promise<void> {
    await firstValueFrom(this.http.delete(`${this.url}${id}/`));
    this.removeWhere((item) => item.id === id);
  }

  /** Drops cached items, e.g. ones deleted on the server by a cascade. */
  removeWhere(predicate: (item: T) => boolean): void {
    this._items.update((items) => items.filter((item) => !predicate(item)));
    for (const query of this.queries) {
      query.itemsRemoved(predicate);
    }
  }

  reset(): void {
    this._items.set([]);
    this._loaded.set(false);
    for (const query of this.queries) {
      query.clear();
    }
  }

  protected upsert(item: T): void {
    this._items.update((items) =>
      items.some((existing) => existing.id === item.id)
        ? items.map((existing) => (existing.id === item.id ? item : existing))
        : [...items, item],
    );
  }

  private async fetchAll(): Promise<T[]> {
    const items: T[] = [];
    for (let page = 1; ; page++) {
      const response = await this.fetchPage({}, page, PAGE_SIZE);
      items.push(...response.results);
      if (!response.next) {
        return items;
      }
    }
  }
}
