import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { ConnectivityService } from './connectivity.service';
import { CalendarEvent, Category, Entity, Note, Task } from './models';
import { isConnectionError } from './outbox.service';
import { QueryPage, QueryParams } from './paged-query';
import { CategoriesStore, EventsStore, NotesStore, TasksStore } from './stores';

export type SearchType = 'events' | 'notes' | 'tasks' | 'categories';
/** Result groups in the order they are shown. */
export const SEARCH_TYPES: readonly SearchType[] = ['events', 'notes', 'tasks', 'categories'];
/** Shorter queries are not searched (the API answers 400). */
export const MIN_QUERY_LENGTH = 2;
export const DEFAULT_LIMIT = 10;

export interface SearchItems {
  events: CalendarEvent[];
  notes: Note[];
  tasks: Task[];
  categories: Category[];
}

export interface SearchResults {
  query: string;
  /** Matches per type, best first (at most `limit` each). */
  items: SearchItems;
  /** Number of matches per type (before the limit). */
  counts: Record<SearchType, number>;
  /** Searched on this device because the server was unreachable. */
  local: boolean;
}

/** `GET /api/search/` (API contract M1). */
interface ApiSearchResponse {
  query: string;
  results: { type: SearchType; id: number; score: number; item: Entity }[];
  counts: Record<SearchType, number>;
}

export interface SearchOptions {
  types?: readonly SearchType[];
  limit?: number;
}

/** What search needs from a store (method syntax: stores of any entity type fit). */
interface Searchable {
  cacheItems(items: Entity[]): void;
  localPage(params: QueryParams, page: number, pageSize: number): Promise<QueryPage<Entity>>;
}

const empty = (): SearchItems => ({ events: [], notes: [], tasks: [], categories: [] });
const zero = (): Record<SearchType, number> => ({ events: 0, notes: 0, tasks: 0, categories: 0 });

/**
 * Global search over events, notes, tasks and categories: on the server (`/api/search/`,
 * typo-tolerant on PostgreSQL), or — when it is unreachable — over the data stored on this
 * device (case-insensitive substring match on the same fields, newest changes first).
 */
@Injectable({ providedIn: 'root' })
export class SearchService {
  private readonly http = inject(HttpClient);
  private readonly connectivity = inject(ConnectivityService);
  private readonly stores: Record<SearchType, Searchable> = {
    events: inject(EventsStore),
    notes: inject(NotesStore),
    tasks: inject(TasksStore),
    categories: inject(CategoriesStore),
  };

  /** Resolves to null for queries shorter than MIN_QUERY_LENGTH. */
  async search(query: string, options: SearchOptions = {}): Promise<SearchResults | null> {
    const q = query.trim();
    if (q.length < MIN_QUERY_LENGTH) return null;
    const types = options.types ?? SEARCH_TYPES;
    const limit = options.limit ?? DEFAULT_LIMIT;
    if (this.connectivity.reachable()) {
      try {
        return await this.searchServer(q, types, limit);
      } catch (error) {
        if (!isConnectionError(error)) throw error;
      }
    }
    return this.searchDevice(q, types, limit);
  }

  private async searchServer(
    q: string,
    types: readonly SearchType[],
    limit: number,
  ): Promise<SearchResults> {
    let params = new HttpParams().set('q', q).set('limit', limit);
    if (types.length !== SEARCH_TYPES.length) {
      params = params.set('types', types.join(','));
    }
    const response = await firstValueFrom(
      this.http.get<ApiSearchResponse>('/api/search/', { params }),
    );
    const items = empty();
    for (const result of response.results) {
      if (!types.includes(result.type)) continue;
      (items[result.type] as Entity[]).push(result.item);
    }
    for (const type of types) {
      // Detail pages open without another request (and offline, from the device).
      this.stores[type].cacheItems(items[type]);
    }
    return { query: q, items, counts: { ...zero(), ...response.counts }, local: false };
  }

  private async searchDevice(
    q: string,
    types: readonly SearchType[],
    limit: number,
  ): Promise<SearchResults> {
    const items = empty();
    const counts = zero();
    await Promise.all(
      types.map(async (type) => {
        const page = await this.stores[type]
          .localPage({ search: q, ordering: '-updated_at' }, 1, limit)
          .catch(() => ({ count: 0, results: [] as Entity[] }));
        (items[type] as Entity[]) = page.results;
        counts[type] = page.count;
      }),
    );
    return { query: q, items, counts, local: true };
  }
}
