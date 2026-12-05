import { HttpErrorResponse } from '@angular/common/http';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Preferences } from '@capacitor/preferences';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { API, FakeTokenStorage, flushPromises, setup } from '../testing';
import { AuthService } from './auth.service';
import { ConnectivityService } from './connectivity.service';
import { LOCAL_DB, LibreteDatabase } from './local-db';
import { LocalDataService } from './local-data.service';
import { CalendarEvent, Category, Note, Page, User } from './models';
import { CategoriesStore, EventsStore, NotesStore } from './stores';

const DAY = 24 * 60 * 60 * 1000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();

const category = (id: number, name = `Category ${id}`): Category => ({
  id,
  name,
  description: '',
  events_count: 0,
  notes_count: 0,
  tasks_count: 0,
  created_at: iso(-1),
  updated_at: iso(-1),
});
const event = (id: number, startDays: number, name = `Event ${id}`): CalendarEvent => ({
  id,
  name,
  category: 1,
  start_date: iso(startDays),
  end_date: iso(startDays + 0.1),
  location: '',
  description: '',
  reminders: [],
  created_at: iso(-1),
  updated_at: iso(-1),
});
const note = (id: number, updatedDays: number, name = `Note ${id}`): Note => ({
  id,
  name,
  category: 1,
  text: 'text',
  created_at: iso(updatedDays),
  updated_at: iso(updatedDays),
});
const page = <T>(results: T[]): Page<T> => ({
  count: results.length,
  next: null,
  previous: null,
  results,
});
const user = { id: 1, email: 'a@example.com', first_name: 'Ana' } as User;

describe('device data', () => {
  let http: HttpTestingController;
  let storage: FakeTokenStorage;
  let dbName: string;

  /** Starts the app (again): a fresh injector on the same device database. */
  async function start(online = true) {
    TestBed.resetTestingModule();
    ({ http, storage } = setup([
      { provide: LOCAL_DB, useFactory: () => new LibreteDatabase(dbName) },
    ]));
    storage.token = 'tok';
    const restore = TestBed.inject(AuthService).restore();
    await flushPromises();
    const me = http.expectOne(`${API}/api/users/me/`);
    if (online) me.flush(user);
    else me.flush('down', { status: 503, statusText: 'Unavailable' });
    await restore;
    const init = TestBed.inject(LocalDataService).init();
    // Online, start-up also asks for the sync cursor.
    for (let i = 0; i < 20 && online; i++) {
      await flushPromises();
      const cursor = http.match(`${API}/api/sync/`);
      if (cursor.length) {
        cursor.forEach((r) => r.flush({ cursor: 0, has_more: false, changes: [] }));
        break;
      }
    }
    await init;
  }

  const serverDown = async () => {
    // Any 503 marks the server unavailable.
    TestBed.inject(ConnectivityService).report(new HttpErrorResponse({ status: 503 }));
  };

  beforeEach(async () => {
    localStorage.clear();
    dbName = `device-${Math.random()}`;
    await start();
  });

  afterEach(async () => {
    await TestBed.inject(LOCAL_DB).delete();
  });

  async function loadCategories(items: Category[]) {
    const categories = TestBed.inject(CategoriesStore);
    const load = categories.load();
    http.expectOne((r) => r.url === `${API}/api/categories/`).flush(page(items));
    await load;
    await categories.whenPersisted();
  }

  it('keeps loaded data on the device and shows it after a restart with the server down', async () => {
    await loadCategories([category(1, 'Work'), category(2, 'Home')]);

    await start(false); // restart, server down
    expect(TestBed.inject(AuthService).user()?.first_name).toBe('Ana'); // cached profile
    const categories = TestBed.inject(CategoriesStore);
    expect(categories.loaded()).toBe(true);
    expect(categories.fresh()).toBe(false);
    expect(
      categories
        .items()
        .map((c) => c.name)
        .sort(),
    ).toEqual(['Home', 'Work']);
  });

  it('still refreshes from the server after starting with device data', async () => {
    await loadCategories([category(1, 'Work')]);
    await start();
    const categories = TestBed.inject(CategoriesStore);
    const load = categories.load();
    http.expectOne((r) => r.url === `${API}/api/categories/`).flush(page([category(1, 'Office')]));
    await load;
    expect(categories.items().map((c) => c.name)).toEqual(['Office']);
    expect(categories.fresh()).toBe(true);
  });

  it('writes changes through, including deletions', async () => {
    const notes = TestBed.inject(NotesStore);
    const create = notes.create({ name: 'New', category: 1, text: '' });
    http.expectOne(`${API}/api/notes/`).flush(note(5, 0, 'New'));
    await create;
    await notes.whenPersisted();
    const db = TestBed.inject(LOCAL_DB);
    expect((await db.notes.get(5))?.name).toBe('New');

    const remove = notes.remove(5);
    http.expectOne(`${API}/api/notes/5/`).flush(null);
    await remove;
    await notes.whenPersisted();
    expect(await db.notes.get(5)).toBeUndefined();
  });

  it('answers list queries from the device while the server is unreachable', async () => {
    const notes = TestBed.inject(NotesStore);
    const query = notes.query({ ordering: '-updated_at', search: 'groceries' });
    const reload = query.reload();
    http
      .expectOne((r) => r.url === `${API}/api/notes/`)
      .flush(page([note(1, -1, 'Groceries'), note(2, -2, 'Groceries list')]));
    await reload;
    expect(query.local()).toBe(false);

    await serverDown();
    await query.setParams({ search: 'list' });
    http.expectNone((r) => r.url === `${API}/api/notes/`);
    expect(query.local()).toBe(true);
    expect(query.items().map((n) => n.name)).toEqual(['Groceries list']);
  });

  it('opens items from the device after a restart, without asking the server', async () => {
    const notes = TestBed.inject(NotesStore);
    notes.cacheItems([note(7, -1, 'Stored')]);
    await notes.whenPersisted();
    await start(false); // restart with the server down

    expect((await TestBed.inject(NotesStore).get(7)).name).toBe('Stored');
    http.expectNone(`${API}/api/notes/7/`);
  });

  it('looks up items on the device when the server fails to answer', async () => {
    const db = TestBed.inject(LOCAL_DB);
    await db.notes.put(note(8, -1, 'Only on the device')); // not in memory
    const fetched = TestBed.inject(NotesStore).get(8);
    http.expectOne(`${API}/api/notes/8/`).flush('down', { status: 502, statusText: 'Bad Gateway' });
    expect((await fetched).name).toBe('Only on the device');
  });

  it('prunes events and notes to the retention window, keeping pending changes', async () => {
    const events = TestBed.inject(EventsStore);
    const notes = TestBed.inject(NotesStore);
    events.cacheItems([event(1, -40), event(2, -5), event(3, 30), event(4, 120)]);
    notes.cacheItems([note(1, -200), note(2, -10), note(3, -100)]);
    await notes.markOpened(3);
    await Promise.all([events.whenPersisted(), notes.whenPersisted()]);

    await serverDown();
    await events.update(4, { name: 'Edited offline' }); // pending: kept despite its date
    await events.whenPersisted();

    await events.prune();
    await notes.prune();
    const db = TestBed.inject(LOCAL_DB);
    expect((await db.events.toArray()).map((e) => e.id).sort()).toEqual([2, 3, 4]);
    expect((await db.notes.toArray()).map((n) => n.id).sort()).toEqual([2, 3]);
  });

  it('deletes everything on the device on sign-out', async () => {
    await loadCategories([category(1)]);
    await Preferences.get({ key: 'profile' }).then(({ value }) => expect(value).not.toBeNull());
    const logout = TestBed.inject(AuthService).logout();
    http.expectOne(`${API}/_allauth/app/v1/auth/session`).flush({});
    await logout;
    await flushPromises();
    await TestBed.inject(LocalDataService).clear();
    const db = TestBed.inject(LOCAL_DB);
    expect(await db.categories.count()).toBe(0);
    expect((await Preferences.get({ key: 'profile' })).value).toBeNull();
  });

  it("drops another account's data", async () => {
    await loadCategories([category(1)]);
    TestBed.resetTestingModule();
    ({ http, storage } = setup([
      { provide: LOCAL_DB, useFactory: () => new LibreteDatabase(dbName) },
    ]));
    storage.token = 'tok';
    const restore = TestBed.inject(AuthService).restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush({ ...user, id: 2 });
    await restore;
    const init = TestBed.inject(LocalDataService).init();
    for (let i = 0; i < 20; i++) {
      await flushPromises();
      const cursor = http.match(`${API}/api/sync/`);
      if (cursor.length) {
        cursor.forEach((r) => r.flush({ cursor: 0, has_more: false, changes: [] }));
        break;
      }
    }
    await init;
    expect(TestBed.inject(CategoriesStore).items()).toEqual([]);
    expect(await TestBed.inject(LOCAL_DB).categories.count()).toBe(0);
  });
});
