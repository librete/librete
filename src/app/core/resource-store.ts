import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { AuthService } from './auth.service';
import { Entity, Page } from './models';

const PAGE_SIZE = 100;

/**
 * In-memory cache of one REST collection (`/api/<path>/`) of the signed-in user, exposed as
 * signals. All pages are loaded; the collections of a personal organizer are small.
 */
@Injectable()
export abstract class ResourceStore<T extends Entity, TInput> {
  protected readonly http = inject(HttpClient);
  protected abstract readonly path: string;

  private readonly _items = signal<T[]>([]);
  private readonly _loaded = signal(false);
  private readonly _loading = signal(false);
  private pending: Promise<void> | null = null;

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
    return item;
  }

  async update(id: number, changes: Partial<TInput>): Promise<T> {
    const item = await firstValueFrom(this.http.patch<T>(`${this.url}${id}/`, changes));
    this.upsert(item);
    return item;
  }

  async remove(id: number): Promise<void> {
    await firstValueFrom(this.http.delete(`${this.url}${id}/`));
    this.removeWhere((item) => item.id === id);
  }

  /** Drops cached items, e.g. ones deleted on the server by a cascade. */
  removeWhere(predicate: (item: T) => boolean): void {
    this._items.update((items) => items.filter((item) => !predicate(item)));
  }

  reset(): void {
    this._items.set([]);
    this._loaded.set(false);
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
      const params = new HttpParams().set('page', page).set('page_size', PAGE_SIZE);
      const response = await firstValueFrom(this.http.get<Page<T>>(this.url, { params }));
      items.push(...response.results);
      if (!response.next) {
        return items;
      }
    }
  }
}
