import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { eventParams } from '../features/events/event-list.page';
import { API, flushPromises, setup } from '../testing';
import { AuthService } from './auth.service';
import { Note } from './models';
import { NotesStore } from './stores';

const note = (id: number, name = `Note ${id}`): Note => ({
  id,
  name,
  category: 1,
  text: '',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});
const page = (results: Note[], next: string | null = null) => ({
  count: results.length,
  next,
  previous: null,
  results,
});
const isNotesList = (r: { url: string }) => r.url === `${API}/api/notes/`;

describe('PagedQuery', () => {
  let http: HttpTestingController;
  let store: NotesStore;

  beforeEach(async () => {
    let storage;
    ({ http, storage } = setup());
    store = TestBed.inject(NotesStore);
    storage.token = 'tok';
    const restore = TestBed.inject(AuthService).restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush({ id: 1 });
    await restore;
  });

  const expectPage = (pageNumber: number): TestRequest => {
    const request = http.expectOne(isNotesList);
    expect(request.request.params.get('page')).toBe(String(pageNumber));
    return request;
  };

  it('loads page by page with the given filters', async () => {
    const query = store.query({ ordering: '-created_at', search: 'milk', empty: '' }, 2);
    const reload = query.reload();
    const first = expectPage(1);
    expect(first.request.params.get('ordering')).toBe('-created_at');
    expect(first.request.params.get('search')).toBe('milk');
    expect(first.request.params.get('page_size')).toBe('2');
    expect(first.request.params.has('empty')).toBe(false);
    first.flush(page([note(1), note(2)], 'next'));
    await reload;
    expect(query.items().map((n) => n.id)).toEqual([1, 2]);
    expect(query.hasMore()).toBe(true);

    const more = query.loadMore();
    expectPage(2).flush(page([note(2), note(3)]));
    await more;
    expect(query.items().map((n) => n.id)).toEqual([1, 2, 3]); // no duplicates
    expect(query.hasMore()).toBe(false);
    expect(store.byId().get(3)).toBeTruthy(); // cached for detail pages
    expect(store.loaded()).toBe(false); // but the collection is not "fully loaded"
  });

  it('ignores responses of superseded requests', async () => {
    const query = store.query({});
    const first = query.setParams({ search: 'a' });
    const second = query.setParams({ search: 'ab' });
    const [old, latest] = http.match(isNotesList);
    latest.flush(page([note(2, 'ab')]));
    old.flush(page([note(1, 'a')]));
    await Promise.all([first, second]);
    expect(query.items().map((n) => n.id)).toEqual([2]);
  });

  it('follows local updates, deletes and creates', async () => {
    const query = store.query({}, 25, (n) => !n.name.startsWith('hidden'));
    const reload = query.reload();
    http.expectOne(isNotesList).flush(page([note(1), note(2), note(3)]));
    await reload;

    const update = store.update(1, { name: 'Renamed' });
    http.expectOne(`${API}/api/notes/1/`).flush(note(1, 'Renamed'));
    await update;
    expect(query.items()[0].name).toBe('Renamed');

    const hide = store.update(2, { name: 'hidden now' });
    http.expectOne(`${API}/api/notes/2/`).flush(note(2, 'hidden now'));
    await hide;
    expect(query.items().map((n) => n.id)).toEqual([1, 3]);

    const remove = store.remove(3);
    http.expectOne(`${API}/api/notes/3/`).flush(null);
    await remove;
    expect(query.items().map((n) => n.id)).toEqual([1]);

    const create = store.create({ name: 'New', category: 1, text: '' });
    http.expectOne((r) => r.method === 'POST').flush(note(4, 'New'));
    await create;
    await flushPromises();
    http.expectOne(isNotesList).flush(page([note(4, 'New'), note(1, 'Renamed')]));
    await flushPromises();
    expect(query.items().map((n) => n.id)).toEqual([4, 1]);
  });

  it('stops following changes once released', async () => {
    const query = store.query({});
    store.release(query);
    const create = store.create({ name: 'New', category: 1, text: '' });
    http.expectOne((r) => r.method === 'POST').flush(note(4));
    await create;
    await flushPromises();
    http.expectNone(isNotesList);
  });
});

describe('eventParams', () => {
  const now = new Date('2030-05-01T12:00:00Z');

  it('selects ongoing and future events, soonest first', () => {
    expect(eventParams('upcoming', 'x', now)).toEqual({
      end_date__gte: '2030-05-01T12:00:00.000Z',
      end_date__lte: null,
      ordering: 'start_date',
      search: 'x',
    });
  });

  it('selects past events, latest first', () => {
    expect(eventParams('past', '', now)).toMatchObject({
      end_date__lte: '2030-05-01T12:00:00.000Z',
      ordering: '-start_date',
    });
  });
});
