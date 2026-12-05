import { computed, signal } from '@angular/core';

import { Entity, Page } from './models';

export type QueryParams = Record<string, string | number | boolean | null | undefined>;

/** A page of results; `local` when it comes from the device because the API is unreachable. */
export type QueryPage<T> = Page<T> & { local?: boolean };

/** What a PagedQuery needs from its store. */
export interface QuerySource<T> {
  fetchPage(params: QueryParams, page: number, pageSize: number): Promise<QueryPage<T>>;
  cacheItems(items: T[]): void;
}

/**
 * One server-side filtered/sorted list (e.g. upcoming events, notes matching a search),
 * loaded page by page. Created with `store.query(...)`; the store keeps it in sync with
 * local changes (see ResourceStore).
 */
export class PagedQuery<T extends Entity> {
  private readonly _items = signal<T[]>([]);
  private readonly _hasMore = signal(false);
  private readonly _loaded = signal(false);
  private readonly _local = signal(false);
  private page = 0;
  /** Ignores responses of requests superseded by a newer reload. */
  private generation = 0;

  readonly items = this._items.asReadonly();
  readonly hasMore = this._hasMore.asReadonly();
  readonly loaded = this._loaded.asReadonly();
  /** The results come from the device (the server was unreachable). */
  readonly local = this._local.asReadonly();
  readonly empty = computed(() => this._loaded() && this._items().length === 0);

  constructor(
    private readonly source: QuerySource<T>,
    private params: QueryParams,
    private readonly pageSize = 25,
    /** Optional client-side check, so edited items leave lists they no longer belong to. */
    private readonly matches?: (item: T) => boolean,
  ) {}

  /** Loads the first page (again). */
  async reload(): Promise<void> {
    const generation = ++this.generation;
    const response = await this.source.fetchPage(this.params, 1, this.pageSize);
    if (generation !== this.generation) return;
    this.source.cacheItems(response.results);
    this.page = 1;
    this._local.set(!!response.local);
    this._items.set(response.results);
    this._hasMore.set(response.next !== null);
    this._loaded.set(true);
  }

  /** Appends the next page (for infinite scroll). */
  async loadMore(): Promise<void> {
    if (!this._hasMore()) return;
    const generation = this.generation;
    const response = await this.source.fetchPage(this.params, this.page + 1, this.pageSize);
    if (generation !== this.generation) return;
    this.source.cacheItems(response.results);
    this.page += 1;
    const known = new Set(this._items().map((item) => item.id));
    this._items.update((items) => [...items, ...response.results.filter((i) => !known.has(i.id))]);
    this._hasMore.set(response.next !== null);
  }

  /** Changes filters/search/ordering and reloads. */
  setParams(changes: QueryParams): Promise<void> {
    this.params = { ...this.params, ...changes };
    return this.reload();
  }

  /** Called by the store when an item was updated. */
  itemUpdated(item: T): void {
    if (!this._items().some((existing) => existing.id === item.id)) return;
    if (this.matches && !this.matches(item)) {
      this.itemsRemoved((existing) => existing.id === item.id);
      return;
    }
    this._items.update((items) =>
      items.map((existing) => (existing.id === item.id ? item : existing)),
    );
  }

  /** Called by the store for an item created offline (its position is unknown: first). */
  itemCreatedLocally(item: T): void {
    if (!this._loaded() || (this.matches && !this.matches(item))) return;
    if (this._items().some((existing) => existing.id === item.id)) return;
    this._items.update((items) => [item, ...items]);
  }

  /** Called by the store when an item created offline got its real id. */
  itemReplaced(temporaryId: number, item: T): void {
    this._items.update((items) =>
      items.map((existing) => (existing.id === temporaryId ? item : existing)),
    );
  }

  /** Called by the store when items were deleted. */
  itemsRemoved(predicate: (item: T) => boolean): void {
    this._items.update((items) => items.filter((item) => !predicate(item)));
  }

  clear(): void {
    this.generation++;
    this.page = 0;
    this._items.set([]);
    this._hasMore.set(false);
    this._loaded.set(false);
  }
}
