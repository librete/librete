import { HttpErrorResponse } from '@angular/common/http';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { API, flushPromises, setup } from '../testing';
import { AuthService } from './auth.service';
import { ConnectivityService } from './connectivity.service';
import { Category, Note, Task } from './models';
import { SearchService } from './search.service';
import { CategoriesStore, NotesStore, TasksStore } from './stores';

const note = (id: number, name: string, text = '', updated = '2030-01-01T00:00:00Z'): Note => ({
  id,
  name,
  category: 1,
  text,
  created_at: '2030-01-01T00:00:00Z',
  updated_at: updated,
});
const task = (id: number, name: string): Task => ({
  id,
  name,
  category: 1,
  parent: null,
  start_date: null,
  end_date: null,
  description: '',
  priority: '',
  status: 'active',
  created_at: '2030-01-01T00:00:00Z',
  updated_at: '2030-01-01T00:00:00Z',
});
const category = (id: number, name: string, description = ''): Category => ({
  id,
  name,
  description,
  color: null,
  events_count: 0,
  notes_count: 0,
  tasks_count: 0,
  created_at: '2030-01-01T00:00:00Z',
  updated_at: '2030-01-01T00:00:00Z',
});
const page = <T>(results: T[]) => ({ count: results.length, next: null, previous: null, results });
const isSearch = (r: { url: string }) => r.url === `${API}/api/search/`;

describe('SearchService', () => {
  let http: HttpTestingController;
  let search: SearchService;

  beforeEach(async () => {
    let storage;
    ({ http, storage } = setup());
    search = TestBed.inject(SearchService);
    storage.token = 'tok';
    const restore = TestBed.inject(AuthService).restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush({ id: 1 });
    await restore;
  });

  /** Puts notes, tasks and categories on the device (as loading their lists does). */
  async function storeOnDevice() {
    const notes = TestBed.inject(NotesStore);
    const tasks = TestBed.inject(TasksStore);
    const categories = TestBed.inject(CategoriesStore);
    const loads = [notes.load(), tasks.load(), categories.load()];
    http
      .expectOne((r) => r.url === `${API}/api/notes/`)
      .flush(
        page([
          note(1, 'Shopping', 'Milk and eggs', '2030-01-01T00:00:00Z'),
          note(2, 'Recipes', 'Pancakes need MILK', '2030-02-01T00:00:00Z'),
          note(3, 'Ideas', 'nothing here'),
        ]),
      );
    http.expectOne((r) => r.url === `${API}/api/tasks/`).flush(page([task(4, 'Buy milk')]));
    http
      .expectOne((r) => r.url === `${API}/api/categories/`)
      .flush(page([category(5, 'Dairy', 'Milk products'), category(6, 'Работа')]));
    await Promise.all(loads);
    await Promise.all([notes, tasks, categories].map((store) => store.whenPersisted()));
  }

  it('does not search for fewer than 2 characters', async () => {
    expect(await search.search(' m ')).toBeNull();
    http.expectNone(isSearch);
  });

  it('asks the server and groups the results by type, best first', async () => {
    const searching = search.search('  milk ');
    const request = http.expectOne(isSearch);
    expect(request.request.params.get('q')).toBe('milk');
    expect(request.request.params.get('limit')).toBe('10');
    expect(request.request.params.has('types')).toBe(false);
    request.flush({
      query: 'milk',
      results: [
        { type: 'notes', id: 2, score: 0.9, item: note(2, 'Recipes', 'milk') },
        { type: 'tasks', id: 4, score: 0.8, item: task(4, 'Buy milk') },
        { type: 'notes', id: 1, score: 0.5, item: note(1, 'Shopping', 'Milk') },
      ],
      counts: { events: 0, notes: 2, tasks: 1, categories: 0 },
    });
    const results = (await searching)!;
    expect(results.local).toBe(false);
    expect(results.query).toBe('milk');
    expect(results.items.notes.map((n) => n.id)).toEqual([2, 1]);
    expect(results.items.tasks.map((t) => t.id)).toEqual([4]);
    expect(results.items.events).toEqual([]);
    expect(results.counts).toEqual({ events: 0, notes: 2, tasks: 1, categories: 0 });
    // Kept for the detail pages.
    expect(TestBed.inject(NotesStore).find(2)?.name).toBe('Recipes');
  });

  it('can ask for more results of one type', async () => {
    const searching = search.search('milk', { types: ['notes'], limit: 50 });
    const request = http.expectOne(isSearch);
    expect(request.request.params.get('types')).toBe('notes');
    expect(request.request.params.get('limit')).toBe('50');
    request.flush({ query: 'milk', results: [], counts: { notes: 0 } });
    expect((await searching)!.counts.events).toBe(0);
  });

  it('searches the device when the server is down', async () => {
    await storeOnDevice();
    const searching = search.search('milk');
    http.expectOne(isSearch).flush('down', { status: 503, statusText: 'Unavailable' });
    const results = (await searching)!;
    expect(results.local).toBe(true);
    // Case-insensitive, same fields as the API, recently changed first.
    expect(results.items.notes.map((n) => n.id)).toEqual([2, 1]);
    expect(results.items.tasks.map((t) => t.id)).toEqual([4]);
    expect(results.items.categories.map((c) => c.id)).toEqual([5]);
    expect(results.counts).toEqual({ events: 0, notes: 2, tasks: 1, categories: 1 });
  });

  it('searches the device without asking while offline, also in Cyrillic', async () => {
    await storeOnDevice();
    TestBed.inject(ConnectivityService).report(new HttpErrorResponse({ status: 503 }));
    const results = (await search.search('РАБ'))!;
    http.expectNone(isSearch);
    expect(results.local).toBe(true);
    expect(results.items.categories.map((c) => c.name)).toEqual(['Работа']);
  });

  it('limits device results per type but counts them all', async () => {
    await storeOnDevice();
    TestBed.inject(ConnectivityService).report(new HttpErrorResponse({ status: 503 }));
    const results = (await search.search('milk', { types: ['notes'], limit: 1 }))!;
    expect(results.items.notes.map((n) => n.id)).toEqual([2]);
    expect(results.counts.notes).toBe(2);
    expect(results.items.tasks).toEqual([]);
  });

  it('reports other server errors', async () => {
    const searching = search.search('milk');
    http
      .expectOne(isSearch)
      .flush({ q: ['Too short'] }, { status: 400, statusText: 'Bad Request' });
    await expect(searching).rejects.toBeInstanceOf(HttpErrorResponse);
  });
});
