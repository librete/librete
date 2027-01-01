import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { API, FakeTokenStorage, flushPromises, setup } from '../testing';
import { AuthService } from './auth.service';
import { Category, Note, Task } from './models';
import { OutboxService } from './outbox.service';
import { CategoriesStore, NotesStore, TasksStore } from './stores';

const note = (id: number, category = 1): Note => ({
  id,
  name: `Note ${id}`,
  category,
  text: '',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});
const task = (id: number, parent: number | null = null): Task => ({
  id,
  name: `Task ${id}`,
  category: 1,
  parent,
  start_date: null,
  end_date: null,
  description: '',
  priority: '',
  status: 'active',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});
const category = (id: number, counts: Partial<Category> = {}): Category => ({
  id,
  name: `Category ${id}`,
  description: '',
  events_count: 0,
  notes_count: 0,
  tasks_count: 0,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  ...counts,
});
const page = <T>(results: T[], next: string | null = null) => ({
  count: results.length,
  next,
  previous: null,
  results,
});

describe('ResourceStore', () => {
  let http: HttpTestingController;
  let storage: FakeTokenStorage;
  let notes: NotesStore;

  beforeEach(async () => {
    ({ http, storage } = setup());
    notes = TestBed.inject(NotesStore);
    // Sign in so that the stores keep their data.
    storage.token = 'tok';
    const restore = TestBed.inject(AuthService).restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush({ id: 1 });
    await restore;
  });

  it('loads every page', async () => {
    const load = notes.load();
    http
      .expectOne(`${API}/api/notes/?page=1&page_size=100`)
      .flush(page([note(1)], `${API}/api/notes/?page=2&page_size=100`));
    await flushPromises();
    http.expectOne(`${API}/api/notes/?page=2&page_size=100`).flush(page([note(2)]));
    await load;

    expect(notes.items().map((n) => n.id)).toEqual([1, 2]);
    expect(notes.loaded()).toBe(true);
    expect(notes.byId().get(2)?.name).toBe('Note 2');
  });

  it('loads only once unless forced, and shares a pending load', async () => {
    const first = notes.load();
    const second = notes.load();
    http.expectOne((r) => r.url === `${API}/api/notes/`).flush(page([note(1)]));
    await Promise.all([first, second]);

    await notes.load();
    http.expectNone((r) => r.url === `${API}/api/notes/`);

    const forced = notes.load(true);
    http.expectOne((r) => r.url === `${API}/api/notes/`).flush(page([note(1), note(2)]));
    await forced;
    expect(notes.items()).toHaveLength(2);
  });

  it('creates, updates and removes immutably', async () => {
    const before = notes.items();
    const created = notes.create({ name: 'New', category: 1, text: 'x' });
    http.expectOne(`${API}/api/notes/`).flush(note(5));
    await created;
    expect(notes.items()).not.toBe(before);
    expect(notes.items().map((n) => n.id)).toEqual([5]);

    const updated = notes.update(5, { name: 'Renamed' });
    const patch = http.expectOne(`${API}/api/notes/5/`);
    expect(patch.request.method).toBe('PATCH');
    patch.flush({ ...note(5), name: 'Renamed' });
    await updated;
    expect(notes.byId().get(5)?.name).toBe('Renamed');

    const removed = notes.remove(5);
    http.expectOne(`${API}/api/notes/5/`).flush(null);
    await removed;
    expect(notes.items()).toEqual([]);
  });

  it('sends a category colour, and only when it changed', async () => {
    const categories = TestBed.inject(CategoriesStore);
    const created = categories.create({ name: 'Trip', description: '', color: '#1976d2' });
    const post = http.expectOne(`${API}/api/categories/`);
    expect(post.request.body.color).toBe('#1976d2');
    post.flush(category(9, { name: 'Trip', color: '#1976d2' }));
    await created;

    // Saving the form unchanged sends nothing; a stored category without a colour field
    // counts as "no colour".
    expect(await categories.update(9, { name: 'Trip', color: '#1976d2' })).toMatchObject({
      color: '#1976d2',
    });
    http.expectNone(`${API}/api/categories/9/`);

    const updated = categories.update(9, { name: 'Trip', color: null });
    const patch = http.expectOne(`${API}/api/categories/9/`);
    expect(patch.request.body).toEqual({ color: null });
    patch.flush(category(9, { name: 'Trip', color: null }));
    await updated;
    expect(categories.byId().get(9)?.color).toBeNull();
  });

  it('fetches a single item that is not cached', async () => {
    const result = notes.get(7);
    http.expectOne(`${API}/api/notes/7/`).flush(note(7));
    expect((await result).id).toBe(7);
    expect(notes.byId().has(7)).toBe(true);
  });

  it('forgets everything when the user signs out', async () => {
    const created = notes.create({ name: 'New', category: 1, text: 'x' });
    http.expectOne(`${API}/api/notes/`).flush(note(5));
    await created;

    const logout = TestBed.inject(AuthService).logout();
    http.expectOne(`${API}/_allauth/app/v1/auth/session`).flush({});
    await logout;
    TestBed.tick();
    expect(notes.items()).toEqual([]);
    expect(notes.loaded()).toBe(false);
  });

  describe('a task with subtasks', () => {
    const TIME = '2026-02-01T10:00:00Z';
    const EARLIER = '2026-01-15T10:00:00Z';
    let tasks: TasksStore;
    const state = () =>
      Object.fromEntries(tasks.items().map((t) => [t.id, [t.status, t.finished_at, t.version]]));
    const load = async (items: Task[]) => {
      tasks = TestBed.inject(TasksStore);
      const load = tasks.load();
      http.expectOne((r) => r.url === `${API}/api/tasks/`).flush(page(items));
      await load;
    };
    const finished = (id: number, parent: number | null, finished_at: string | null): Task => ({
      ...task(id, parent),
      version: 1,
      status: 'finished',
      finished_at,
    });
    const active = (id: number, parent: number | null = null): Task => ({
      ...task(id, parent),
      version: 1,
      finished_at: null,
    });

    it('finishes those that are active with it, without more requests', async () => {
      await load([active(1), active(2, 1), active(3, 2), finished(4, 1, EARLIER), active(5)]);
      const done = tasks.update(1, { status: 'finished', finished_at: TIME });
      http
        .expectOne(`${API}/api/tasks/1/`)
        .flush({ ...active(1), version: 2, status: 'finished', finished_at: TIME });
      await done;
      http.verify();
      expect(state()).toEqual({
        1: ['finished', TIME, 2],
        2: ['finished', TIME, 2],
        3: ['finished', TIME, 2],
        4: ['finished', EARLIER, 1],
        5: ['active', null, 1],
      });
    });

    it('reopens only those that were finished with it', async () => {
      await load([
        finished(1, null, TIME),
        finished(2, 1, '2026-02-01T10:00:00.000Z'),
        finished(3, 1, EARLIER),
        finished(4, 1, null),
      ]);
      const done = tasks.update(1, { status: 'active', finished_at: null });
      http.expectOne(`${API}/api/tasks/1/`).flush({ ...active(1), version: 2 });
      await done;
      expect(state()).toEqual({
        1: ['active', null, 2],
        2: ['active', null, 2],
        3: ['finished', EARLIER, 1],
        4: ['finished', null, 1],
      });
    });

    it('leaves subtasks alone that the user can only view', async () => {
      TestBed.inject(CategoriesStore).cacheItems([{ ...category(2), role: 'viewer' }]);
      await load([active(1), { ...active(2, 1), category: 2 }]);
      const done = tasks.update(1, { status: 'finished', finished_at: TIME });
      http
        .expectOne(`${API}/api/tasks/1/`)
        .flush({ ...active(1), version: 2, status: 'finished', finished_at: TIME });
      await done;
      expect(state()).toEqual({ 1: ['finished', TIME, 2], 2: ['active', null, 1] });
    });

    it('offline, queues only what the server would not do itself', async () => {
      await load([active(1), active(2, 1)]);
      const added = tasks.create({ ...task(0, 1), name: 'Offline' });
      http
        .expectOne((r) => r.method === 'POST')
        .error(new ProgressEvent('error'), { status: 0, statusText: '' });
      const { id } = await added;
      await tasks.update(1, { status: 'finished', finished_at: TIME });

      expect(tasks.items().map((t) => t.status)).toEqual(['finished', 'finished', 'finished']);
      expect(tasks.find(2)?.version).toBe(1);
      const queued = TestBed.inject(OutboxService).pending('tasks');
      // The new subtask reaches the server as finished; it may do so after its parent.
      expect(new Set(queued.map((change) => change.id))).toEqual(new Set([1, id]));
    });

    it('puts new tasks last', async () => {
      const far = Date.now() / 1000 + 1000;
      await load([{ ...active(1), position: far }, active(2)]);
      void tasks.create({ ...task(0), name: 'New' });
      await flushPromises();
      const { body } = http.expectOne((r) => r.method === 'POST').request;
      expect(body.position).toBe(far + 1);
    });
  });

  it('removes subtasks with their parent task', async () => {
    const tasks = TestBed.inject(TasksStore);
    const load = tasks.load();
    http
      .expectOne((r) => r.url === `${API}/api/tasks/`)
      .flush(page([task(1), task(2, 1), task(3, 2), task(4)]));
    await load;

    const removed = tasks.remove(1);
    http.expectOne(`${API}/api/tasks/1/`).flush(null);
    await removed;
    expect(tasks.items().map((t) => t.id)).toEqual([4]);
  });

  it('removes a deleted category’s items from the other stores', async () => {
    const categories = TestBed.inject(CategoriesStore);
    const loadNotes = notes.load();
    http.expectOne((r) => r.url === `${API}/api/notes/`).flush(page([note(1, 1), note(2, 2)]));
    await loadNotes;

    const removed = categories.remove(1);
    http.expectOne(`${API}/api/categories/1/`).flush(null);
    await removed;
    expect(notes.items().map((n) => n.id)).toEqual([2]);
    expect(categories.items()).toEqual([] as Category[]);
  });

  describe('category counts', () => {
    let categories: CategoriesStore;

    beforeEach(async () => {
      categories = TestBed.inject(CategoriesStore);
      const load = categories.load();
      http
        .expectOne((r) => r.url === `${API}/api/categories/`)
        .flush(page([category(1, { notes_count: 2, tasks_count: 3 }), category(2)]));
      await load;
    });

    const count = (id: number, field: 'notes_count' | 'tasks_count') =>
      categories.byId().get(id)![field];

    it('go up on create and move with the item, without requests', async () => {
      const created = notes.create({ name: 'New', category: 1, text: 'x' });
      http.expectOne(`${API}/api/notes/`).flush(note(9, 1));
      await created;
      expect(count(1, 'notes_count')).toBe(3);

      const moved = notes.update(9, { category: 2 });
      http.expectOne(`${API}/api/notes/9/`).flush(note(9, 2));
      await moved;
      expect(count(1, 'notes_count')).toBe(2);
      expect(count(2, 'notes_count')).toBe(1);
      http.expectNone((r) => r.url === `${API}/api/categories/`);
    });

    it('go down for a task and its subtasks', async () => {
      const tasks = TestBed.inject(TasksStore);
      const load = tasks.load();
      http
        .expectOne((r) => r.url === `${API}/api/tasks/`)
        .flush(page([task(1), task(2, 1), task(3)]));
      await load;

      const removed = tasks.remove(1);
      http.expectOne(`${API}/api/tasks/1/`).flush(null);
      await removed;
      expect(count(1, 'tasks_count')).toBe(1);
    });

    it('are reloaded when an uncached item is deleted', async () => {
      const removed = notes.remove(42);
      http.expectOne(`${API}/api/notes/42/`).flush(null);
      await removed;
      http.expectOne((r) => r.url === `${API}/api/categories/`).flush(page([category(1)]));
    });

    it('never go below zero', () => {
      categories.adjustCount(2, 'notes_count', -5);
      expect(count(2, 'notes_count')).toBe(0);
    });
  });
});
