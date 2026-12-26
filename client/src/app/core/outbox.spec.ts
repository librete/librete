import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Preferences } from '@capacitor/preferences';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { API, FakeTokenStorage, flushPromises, setup } from '../testing';
import { AuthService } from './auth.service';
import { Category, Note, Page } from './models';
import { NetworkService } from './network.service';
import { OutboxService, SyncResult, isTemporaryId } from './outbox.service';
import { CategoriesStore, NotesStore } from './stores';

function setOnline(online: boolean) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });
  window.dispatchEvent(new Event(online ? 'online' : 'offline'));
}

const category = (id: number, name = `Category ${id}`): Category => ({
  id,
  name,
  description: '',
  events_count: 0,
  notes_count: 0,
  tasks_count: 0,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});
const note = (id: number, categoryId: number, name = `Note ${id}`): Note => ({
  id,
  name,
  category: categoryId,
  text: '',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});
const page = <T>(results: T[]): Page<T> => ({
  count: results.length,
  next: null,
  previous: null,
  results,
});

describe('offline outbox', () => {
  let http: HttpTestingController;
  let storage: FakeTokenStorage;
  let outbox: OutboxService;
  let categories: CategoriesStore;
  let notes: NotesStore;
  let results: SyncResult[];

  async function signIn(userId = 1) {
    storage.token = 'tok';
    const restore = TestBed.inject(AuthService).restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush({ id: userId });
    await restore;
  }

  beforeEach(async () => {
    localStorage.clear();
    setOnline(true);
    ({ http, storage } = setup());
    TestBed.inject(NetworkService);
    outbox = TestBed.inject(OutboxService);
    categories = TestBed.inject(CategoriesStore);
    notes = TestBed.inject(NotesStore);
    await flushPromises(); // stores register with the outbox
    await signIn();
    results = [];
    outbox.results.subscribe((result) => results.push(result));
  });

  afterEach(() => setOnline(true));

  /** Lets the outbox re-read its queue (it does so before sending). */
  const settle = async () => {
    for (let i = 0; i < 5; i++) await flushPromises();
  };

  /** Creates a category and a note in it while offline. */
  async function createOffline() {
    setOnline(false);
    const newCategory = await categories.create({ name: 'Trip', description: '' });
    const newNote = await notes.create({
      name: 'Packing',
      category: newCategory.id,
      text: 'socks',
    });
    return { newCategory, newNote };
  }

  it('applies offline changes locally with temporary ids and queues them', async () => {
    const { newCategory, newNote } = await createOffline();
    expect(isTemporaryId(newCategory.id)).toBe(true);
    expect(isTemporaryId(newNote.id)).toBe(true);
    expect(categories.find(newCategory.id)?.notes_count).toBe(1);
    expect(outbox.count()).toBe(2);
    http.expectNone(() => true);
  });

  it('merges edits of unsynced items into their queued creation', async () => {
    const { newNote } = await createOffline();
    await notes.update(newNote.id, { text: 'socks, hat' });
    expect(outbox.count()).toBe(2);
    expect(outbox.changes()[1].data).toMatchObject({ name: 'Packing', text: 'socks, hat' });
    expect(notes.find(newNote.id)?.text).toBe('socks, hat');
  });

  it('forgets an unsynced item and everything created inside it when it is deleted', async () => {
    const { newCategory, newNote } = await createOffline();
    await categories.remove(newCategory.id);
    expect(outbox.count()).toBe(0);
    expect(notes.find(newNote.id)).toBeUndefined();
  });

  it('syncs in order, replacing temporary ids, also in references', async () => {
    const { newCategory, newNote } = await createOffline();
    setOnline(true);
    const flush = outbox.flush();
    await settle();

    const createCategory = http.expectOne(`${API}/api/categories/`);
    expect(createCategory.request.body).toEqual({
      name: 'Trip',
      description: '',
      client_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    createCategory.flush(category(10, 'Trip'));
    await flushPromises();
    const createNote = http.expectOne(`${API}/api/notes/`);
    expect(createNote.request.body).toMatchObject({ name: 'Packing', category: 10 });
    createNote.flush(note(20, 10, 'Packing'));
    expect(await flush).toEqual({ synced: 2, failures: [], conflicts: 0 });

    expect(outbox.count()).toBe(0);
    expect(results).toEqual([{ synced: 2, failures: [], conflicts: 0 }]);
    // Pages opened with the temporary ids still find the items.
    expect(categories.find(newCategory.id)?.id).toBe(10);
    expect(categories.find(newCategory.id)?.notes_count).toBe(1); // kept local count
    expect(notes.find(newNote.id)).toMatchObject({ id: 20, category: 10 });
    expect(notes.items().some((n) => isTemporaryId(n.id))).toBe(false);
  });

  it('puts items back when their change is refused because access was reduced', async () => {
    const load = notes.load();
    http.expectOne((r) => r.url === `${API}/api/notes/`).flush(page([note(1, 5), note(2, 5)]));
    await load;
    setOnline(false);
    await notes.update(1, { name: 'Renamed' });
    await notes.remove(2);

    setOnline(true);
    const flush = outbox.flush();
    await settle();
    const refused = { status: 403, statusText: 'Forbidden' };
    http.expectOne(`${API}/api/notes/1/`).flush({ detail: 'View only.' }, refused);
    await flushPromises();
    http.expectOne(`${API}/api/notes/2/`).flush({ detail: 'View only.' }, refused);
    expect((await flush).failures).toEqual([
      { name: 'Renamed', messages: ['View only.'] },
      { name: 'Note 2', messages: ['View only.'] },
    ]);
    expect(notes.find(1)?.name).toBe('Note 1');
    expect(notes.find(2)?.name).toBe('Note 2');
    expect(outbox.count()).toBe(0);
  });

  it('queues edits and deletes of existing items and sends them as PATCH/DELETE', async () => {
    const load = notes.load();
    http.expectOne((r) => r.url === `${API}/api/notes/`).flush(page([note(1, 5), note(2, 5)]));
    await load;

    setOnline(false);
    await notes.update(1, { name: 'Renamed' });
    await notes.remove(2);
    expect(notes.items().map((n) => n.name)).toEqual(['Renamed']);

    setOnline(true);
    const flush = outbox.flush();
    await settle();
    const patch = http.expectOne(`${API}/api/notes/1/`);
    expect(patch.request.method).toBe('PATCH');
    expect(patch.request.body).toEqual({ name: 'Renamed' });
    patch.flush(note(1, 5, 'Renamed'));
    await flushPromises();
    const remove = http.expectOne(`${API}/api/notes/2/`);
    expect(remove.request.method).toBe('DELETE');
    remove.flush(null);
    expect((await flush).synced).toBe(2);
  });

  it('stops at a connection problem and keeps the remaining changes', async () => {
    await createOffline();
    setOnline(true);
    const flush = outbox.flush();
    await settle();
    http.expectOne(`${API}/api/categories/`).error(new ProgressEvent('error'));
    expect(await flush).toEqual({ synced: 0, failures: [], conflicts: 0 });
    expect(outbox.count()).toBe(2);
    expect(results).toEqual([]);
  });

  it('drops a rejected creation, the items created inside it, and reports it', async () => {
    const { newCategory, newNote } = await createOffline();
    setOnline(true);
    const flush = outbox.flush();
    await settle();
    http
      .expectOne(`${API}/api/categories/`)
      .flush({ name: ['Too long.'] }, { status: 400, statusText: 'Bad Request' });
    const result = await flush;

    expect(result.failures).toEqual([{ name: 'Trip', messages: ['Too long.'] }]);
    expect(outbox.count()).toBe(0);
    expect(categories.find(newCategory.id)).toBeUndefined();
    expect(notes.find(newNote.id)).toBeUndefined();
    http.expectNone(`${API}/api/notes/`);
  });

  it('reports an edit of an item deleted elsewhere as a conflict', async () => {
    const load = notes.load();
    http.expectOne((r) => r.url === `${API}/api/notes/`).flush(page([note(1, 5)]));
    await load;
    setOnline(false);
    await notes.update(1, { name: 'Renamed' });
    const conflicts: unknown[] = [];
    outbox.conflicts.subscribe((c) => conflicts.push(c));

    setOnline(true);
    const flush = outbox.flush();
    await settle();
    http.expectOne(`${API}/api/notes/1/`).flush(null, { status: 404, statusText: 'Not Found' });
    expect((await flush).conflicts).toBe(1);
    expect(conflicts).toEqual([
      expect.objectContaining({ kind: 'deletedElsewhere', id: 1, mine: { name: 'Renamed' } }),
    ]);
    expect(outbox.count()).toBe(0);
    expect(notes.find(1)?.name).toBe('Renamed'); // kept until the user decides
  });

  it('keeps local changes on top of data reloaded before syncing', async () => {
    const load = notes.load();
    http.expectOne((r) => r.url === `${API}/api/notes/`).flush(page([note(1, 5), note(2, 5)]));
    await load;
    setOnline(false);
    const created = await notes.create({ name: 'Local', category: 5, text: '' });
    await notes.update(1, { name: 'Renamed' });
    await notes.remove(2);

    // e.g. pull to refresh served from the service worker cache
    const reload = notes.load(true);
    http.expectOne((r) => r.url === `${API}/api/notes/`).flush(page([note(1, 5), note(2, 5)]));
    await reload;
    expect(notes.items().map((n) => [n.id, n.name])).toEqual([
      [created.id, 'Local'],
      [1, 'Renamed'],
    ]);
  });

  it('queues new changes while older ones are waiting, to keep their order', async () => {
    await createOffline();
    setOnline(true);
    // Online again, but the backlog has not been sent yet.
    const another = notes.create({ name: 'Later', category: 99, text: '' });
    await settle();
    // The flush started by the store sends the oldest change first.
    http.expectOne(`${API}/api/categories/`).error(new ProgressEvent('error'));
    await another;
    expect(outbox.count()).toBe(3);
    expect(outbox.changes()[2].data).toMatchObject({ name: 'Later' });
  });

  it('survives an app restart for the same user only', async () => {
    await createOffline();
    await flushPromises();
    const { value } = await Preferences.get({ key: 'outbox' });
    expect(JSON.parse(value!).changes).toHaveLength(2);

    // Same user: restored.
    TestBed.resetTestingModule();
    ({ http, storage } = setup());
    await signIn(1);
    const restored = TestBed.inject(OutboxService);
    await restored.restore();
    expect(restored.count()).toBe(2);

    // Another user on this device: discarded.
    TestBed.resetTestingModule();
    ({ http, storage } = setup());
    await signIn(2);
    const other = TestBed.inject(OutboxService);
    await other.restore();
    expect(other.count()).toBe(0);
  });

  it('keeps a change made while the stored queue is being read', async () => {
    setOnline(false);
    const reading = outbox.restore();
    await createOffline();
    await reading;
    expect(outbox.count()).toBe(2);
  });

  it('is cleared when the user signs out', async () => {
    await createOffline();
    const logout = TestBed.inject(AuthService).logout();
    http.expectOne(`${API}/_allauth/app/v1/auth/session`).error(new ProgressEvent('error'));
    await logout;
    TestBed.tick();
    await flushPromises();
    expect(outbox.count()).toBe(0);
    expect((await Preferences.get({ key: 'outbox' })).value).toBeNull();
  });

  it('discards queued changes and undoes them on the device', async () => {
    const load = notes.load();
    http
      .expectOne((r) => r.url === `${API}/api/notes/`)
      .flush(page([note(1, 5, 'Original'), note(2, 5, 'Keep me')]));
    await load;
    setOnline(false);
    await notes.update(1, { name: 'Renamed' });
    await notes.remove(2);
    const { newNote } = await createOffline();
    expect(outbox.count()).toBe(4);

    for (const change of [...outbox.changes()].reverse()) {
      outbox.discard(change);
    }
    expect(outbox.count()).toBe(0);
    expect(notes.find(1)?.name).toBe('Original');
    expect(notes.find(2)?.name).toBe('Keep me');
    expect(notes.find(newNote.id)).toBeUndefined();
  });
});
