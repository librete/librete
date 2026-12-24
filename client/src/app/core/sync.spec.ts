import { HttpErrorResponse } from '@angular/common/http';
import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { API, FakeTokenStorage, flushPromises, setup } from '../testing';
import { AuthService } from './auth.service';
import { ConnectivityService } from './connectivity.service';
import { LOCAL_DB } from './local-db';
import { CalendarEvent, Category, Note, Page } from './models';
import { CategoriesStore, EventsStore, NotesStore } from './stores';
import { SyncService } from './sync.service';

const DAY = 24 * 60 * 60 * 1000;
const iso = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const category = (id: number, notes = 0): Category => ({
  id,
  name: `Category ${id}`,
  description: '',
  events_count: 0,
  notes_count: notes,
  tasks_count: 0,
  created_at: iso(-1),
  updated_at: iso(-1),
});
const note = (id: number, name = `Note ${id}`, categoryId = 1): Note => ({
  id,
  name,
  category: categoryId,
  text: '',
  version: 1,
  created_at: iso(-1),
  updated_at: iso(-1),
});
const event = (id: number, startDays: number): CalendarEvent => ({
  id,
  name: `Event ${id}`,
  category: 1,
  start_date: iso(startDays),
  end_date: iso(startDays + 0.1),
  location: '',
  description: '',
  reminders: [],
  created_at: iso(-1),
  updated_at: iso(-1),
});
const page = <T>(results: T[]): Page<T> => ({
  count: results.length,
  next: null,
  previous: null,
  results,
});

describe('SyncService', () => {
  let http: HttpTestingController;
  let storage: FakeTokenStorage;
  let sync: SyncService;

  beforeEach(async () => {
    ({ http, storage } = setup());
    sync = TestBed.inject(SyncService);
    storage.token = 'tok';
    const restore = TestBed.inject(AuthService).restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush({ id: 1 });
    await restore;
  });

  async function next(match: (r: TestRequest['request']) => boolean): Promise<TestRequest> {
    for (let i = 0; i < 20; i++) {
      await flushPromises();
      const found = http.match(match);
      if (found.length) return found[0];
    }
    throw new Error('no request');
  }
  const syncRequest = (since?: number) => (r: TestRequest['request']) =>
    r.url === `${API}/api/sync/` &&
    (since === undefined ? !r.params.has('since') : r.params.get('since') === String(since));

  async function initAt(cursor: number) {
    const init = sync.init();
    (await next(syncRequest())).flush({ cursor, has_more: false, changes: [] });
    await init;
  }

  it('remembers the change log position at start-up, then fetches changes since', async () => {
    await initAt(40);
    const run = sync.sync();
    const req = await next(syncRequest(40));
    expect(req.request.params.get('limit')).toBe('500');
    req.flush({ cursor: 40, has_more: false, changes: [] });
    await run;
    expect(sync.lastSyncAt()).not.toBeNull();
  });

  it('applies creates, edits and deletions made on other devices', async () => {
    const categories = TestBed.inject(CategoriesStore);
    const notes = TestBed.inject(NotesStore);
    const load = categories.load();
    http.expectOne((r) => r.url === `${API}/api/categories/`).flush(page([category(1, 1)]));
    await load;
    notes.cacheItems([note(1), note(2)]);
    await initAt(10);

    const run = sync.sync();
    (await next(syncRequest(10))).flush({
      cursor: 13,
      has_more: false,
      changes: [
        { seq: 11, type: 'notes', id: 3, op: 'upsert', data: note(3, 'From the phone') },
        { seq: 12, type: 'notes', id: 1, op: 'upsert', data: note(1, 'Renamed elsewhere') },
        { seq: 13, type: 'notes', id: 2, op: 'delete', data: null },
      ],
    });
    await run;
    expect(notes.find(3)?.name).toBe('From the phone');
    expect(notes.find(1)?.name).toBe('Renamed elsewhere');
    expect(notes.find(2)).toBeUndefined();
    expect(categories.find(1)?.notes_count).toBe(1); // +1 created, -1 deleted

    await notes.whenPersisted();
    const db = TestBed.inject(LOCAL_DB);
    expect((await db.notes.toArray()).map((n) => n.id).sort()).toEqual([1, 3]);
    expect((await db.meta.get('sync-cursor'))?.value).toBe(13);
  });

  it('moves the saved position only once the changes are stored on the device', async () => {
    await initAt(40);
    const db = TestBed.inject(LOCAL_DB);
    let store!: () => void;
    const stored = new Promise<void>((resolve) => (store = resolve));
    const table = db.table_<Note>('notes');
    const bulkPut = table.bulkPut.bind(table);
    const write = vi
      .spyOn(table, 'bulkPut')
      .mockImplementation(((items: Note[]) =>
        stored.then(() => bulkPut(items))) as unknown as typeof table.bulkPut);

    const run = sync.sync();
    (await next(syncRequest(40))).flush({
      cursor: 41,
      has_more: false,
      changes: [{ seq: 41, type: 'notes', id: 1, op: 'upsert', data: note(1) }],
    });
    for (let i = 0; i < 20; i++) await flushPromises();
    expect(write).toHaveBeenCalled();
    // Closing the app now must not lose the note: the next sync has to bring it again.
    expect((await db.meta.get('sync-cursor'))?.value).toBe(40);

    store();
    await run;
    expect((await db.meta.get('sync-cursor'))?.value).toBe(41);
    expect(await db.notes.get(1)).toMatchObject({ name: 'Note 1' });
  });

  it('leaves items with queued local changes alone', async () => {
    const notes = TestBed.inject(NotesStore);
    notes.cacheItems([note(1)]);
    await initAt(1);
    TestBed.inject(ConnectivityService).report(new HttpErrorResponse({ status: 503 }));
    await notes.update(1, { name: 'Mine, not synced yet' });
    TestBed.inject(ConnectivityService).report(); // the server is back

    const run = sync.sync();
    (await next(syncRequest(1))).flush({
      cursor: 2,
      has_more: false,
      changes: [{ seq: 2, type: 'notes', id: 1, op: 'upsert', data: note(1, 'Theirs') }],
    });
    http.match(() => true); // the outbox's own attempt to send my change
    await run;
    expect(notes.find(1)?.name).toBe('Mine, not synced yet');
  });

  it('only keeps new events inside the retention window', async () => {
    const events = TestBed.inject(EventsStore);
    await initAt(0);
    const run = sync.sync();
    (await next(syncRequest(0))).flush({
      cursor: 2,
      has_more: false,
      changes: [
        { seq: 1, type: 'events', id: 1, op: 'upsert', data: event(1, 10) },
        { seq: 2, type: 'events', id: 2, op: 'upsert', data: event(2, 400) },
      ],
    });
    await run;
    expect(events.find(1)).toBeTruthy();
    expect(events.find(2)).toBeUndefined();
  });

  it('pages through long change lists and resumes from the saved position', async () => {
    await initAt(0);
    const run = sync.sync();
    (await next(syncRequest(0))).flush({
      cursor: 500,
      has_more: true,
      changes: [{ seq: 500, type: 'notes', id: 1, op: 'upsert', data: note(1) }],
    });
    (await next(syncRequest(500))).flush({ cursor: 501, has_more: false, changes: [] });
    await run;

    const again = sync.sync();
    (await next(syncRequest(501))).flush({ cursor: 501, has_more: false, changes: [] });
    await again;
  });
});
