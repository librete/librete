import { HttpTestingController, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { API, FakeTokenStorage, flushPromises, setup } from '../testing';
import { AuthService } from './auth.service';
import { ConflictsService } from './conflicts.service';
import { LOCAL_DB } from './local-db';
import { Note, Page } from './models';
import { OutboxService } from './outbox.service';
import { CategoriesStore, NotesStore } from './stores';

const note = (id: number, changes: Partial<Note> = {}): Note => ({
  id,
  name: 'Shopping',
  category: 1,
  text: 'milk',
  version: 1,
  created_at: '2030-01-01T00:00:00Z',
  updated_at: '2030-01-01T00:00:00Z',
  ...changes,
});
const page = <T>(results: T[]): Page<T> => ({
  count: results.length,
  next: null,
  previous: null,
  results,
});
const conflict = (current: Note) => ({
  body: { detail: 'This item was changed elsewhere.', current },
  opts: { status: 409, statusText: 'Conflict' },
});

describe('conflicts', () => {
  let http: HttpTestingController;
  let storage: FakeTokenStorage;
  let notes: NotesStore;
  let outbox: OutboxService;
  let conflicts: ConflictsService;

  beforeEach(async () => {
    ({ http, storage } = setup());
    notes = TestBed.inject(NotesStore);
    outbox = TestBed.inject(OutboxService);
    conflicts = TestBed.inject(ConflictsService);
    await flushPromises();
    storage.token = 'tok';
    const restore = TestBed.inject(AuthService).restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush({ id: 1 });
    await restore;
    const load = notes.load();
    http.expectOne((r) => r.url === `${API}/api/notes/`).flush(page([note(1)]));
    await load;
  });

  /** Waits for the next request to `url` (the outbox sends asynchronously). */
  async function next(url: string, method?: string): Promise<TestRequest> {
    for (let i = 0; i < 20; i++) {
      await flushPromises();
      const found = http.match((r) => r.url === url && (!method || r.method === method));
      if (found.length) return found[0];
    }
    throw new Error(`no request to ${url}`);
  }

  it('sends the version the edit was based on', async () => {
    const update = notes.update(1, { text: 'eggs' });
    const patch = http.expectOne(`${API}/api/notes/1/`);
    expect(patch.request.headers.get('If-Match')).toBe('1');
    patch.flush(note(1, { text: 'eggs', version: 2 }));
    await update;
    expect(notes.find(1)?.version).toBe(2);
  });

  it('sends only the fields that changed', async () => {
    const update = notes.update(1, { name: 'Shopping', text: 'eggs', category: 1 });
    const patch = http.expectOne(`${API}/api/notes/1/`);
    expect(patch.request.body).toEqual({ text: 'eggs' });
    patch.flush(note(1, { text: 'eggs', version: 2 }));
    await update;

    // Nothing changed: no request at all.
    await notes.update(1, { name: 'Shopping', text: 'eggs' });
    http.expectNone(`${API}/api/notes/1/`);
  });

  it('merges edits of different fields automatically', async () => {
    const update = notes.update(1, { text: 'eggs' });
    // Someone renamed the note meanwhile.
    const first = http.expectOne(`${API}/api/notes/1/`);
    const { body, opts } = conflict(note(1, { name: 'Groceries', version: 2 }));
    first.flush(body, opts);
    await update;

    // My change is re-sent alone, based on their version (no wasted round trip).
    const retry = await next(`${API}/api/notes/1/`, 'PATCH');
    expect(retry.request.headers.get('If-Match')).toBe('2');
    expect(retry.request.body).toEqual({ text: 'eggs' });
    retry.flush(note(1, { name: 'Groceries', text: 'eggs', version: 3 }));
    await flushPromises();

    expect(notes.find(1)).toMatchObject({ name: 'Groceries', text: 'eggs', version: 3 });
    expect(conflicts.count()).toBe(0);
  });

  it('asks the user when the same field was changed on both sides', async () => {
    const update = notes.update(1, { text: 'eggs', name: 'Mine' });
    const theirs = note(1, { text: 'bread', version: 2 });
    http.expectOne(`${API}/api/notes/1/`).flush(conflict(theirs).body, conflict(theirs).opts);
    await update;
    await flushPromises();

    expect(conflicts.conflicts()).toEqual([
      expect.objectContaining({ kind: 'fields', id: 1, fields: ['text'] }),
    ]);
    expect(conflicts.has('notes', 1)).toBe(true);
    expect(notes.find(1)?.text).toBe('eggs'); // my version stays on the device meanwhile
    expect(outbox.count()).toBe(0);
    expect(await TestBed.inject(LOCAL_DB).conflicts.count()).toBe(1); // survives restarts

    // Keep their text; my other change (the name) still applies.
    const resolve = conflicts.resolveFields(conflicts.conflicts()[0], { text: 'theirs' });
    const patch = await next(`${API}/api/notes/1/`, 'PATCH');
    expect(patch.request.body).toEqual({ name: 'Mine' });
    expect(patch.request.headers.get('If-Match')).toBe('2');
    patch.flush(note(1, { name: 'Mine', text: 'bread', version: 3 }));
    await resolve;
    expect(notes.find(1)).toMatchObject({ name: 'Mine', text: 'bread' });
    expect(conflicts.count()).toBe(0);
  });

  it('can keep both versions of a text as a copy', async () => {
    const update = notes.update(1, { text: 'eggs' });
    const theirs = note(1, { text: 'bread', version: 2 });
    http.expectOne(`${API}/api/notes/1/`).flush(conflict(theirs).body, conflict(theirs).opts);
    await update;
    await flushPromises();

    const resolve = conflicts.resolveFields(conflicts.conflicts()[0], {}, true);
    const create = await next(`${API}/api/notes/`, 'POST');
    expect(create.request.body).toMatchObject({ name: 'Shopping (2)', text: 'eggs' });
    create.flush(note(2, { name: 'Shopping (2)', text: 'eggs' }));
    await resolve;
    expect(notes.find(1)?.text).toBe('bread');
    expect(notes.find(2)?.text).toBe('eggs');
  });

  it('asks before deleting an item edited elsewhere', async () => {
    const remove = notes.remove(1);
    const del = http.expectOne(`${API}/api/notes/1/`);
    expect(del.request.headers.get('If-Match')).toBe('1');
    const theirs = note(1, { text: 'bread', version: 2 });
    del.flush(conflict(theirs).body, conflict(theirs).opts);
    await remove;
    await flushPromises();
    expect(conflicts.conflicts()[0]).toMatchObject({ kind: 'editedElsewhere', id: 1 });

    // Keep their version: the note comes back.
    await conflicts.resolveEditedElsewhere(conflicts.conflicts()[0], false);
    expect(notes.find(1)?.text).toBe('bread');
    expect(conflicts.count()).toBe(0);
  });

  it('can restore an item that was deleted elsewhere, with my edits', async () => {
    const update = notes.update(1, { text: 'eggs' });
    http.expectOne(`${API}/api/notes/1/`).flush(null, { status: 404, statusText: 'Not Found' });
    await update;
    await flushPromises();
    expect(conflicts.conflicts()[0]).toMatchObject({ kind: 'deletedElsewhere' });

    const resolve = conflicts.resolveDeletedElsewhere(conflicts.conflicts()[0], true);
    const create = await next(`${API}/api/notes/`, 'POST');
    expect(create.request.body).toMatchObject({ name: 'Shopping', text: 'eggs', category: 1 });
    expect(create.request.body.client_id).toBeTruthy();
    create.flush(note(5, { text: 'eggs' }));
    await resolve;
    expect(notes.find(1)).toBeUndefined();
    expect(notes.find(5)?.text).toBe('eggs');
  });

  it('can restore it after the sync removed it from this device', async () => {
    const update = notes.update(1, { text: 'eggs' });
    http.expectOne(`${API}/api/notes/1/`).flush(null, { status: 404, statusText: 'Not Found' });
    await update;
    await flushPromises();
    notes.removeRemote(1);

    const resolve = conflicts.resolveDeletedElsewhere(conflicts.conflicts()[0], true);
    const create = await next(`${API}/api/notes/`, 'POST');
    expect(create.request.body).toMatchObject({ name: 'Shopping', text: 'eggs', category: 1 });
    create.flush(note(5, { text: 'eggs' }));
    await resolve;
    expect(notes.find(5)?.text).toBe('eggs');
    expect(conflicts.count()).toBe(0);
  });

  it('restores an item in an own category when its own is no longer shared with me', async () => {
    const update = notes.update(1, { text: 'eggs' });
    http.expectOne(`${API}/api/notes/1/`).flush(null, { status: 404, statusText: 'Not Found' });
    await update;
    await flushPromises();
    notes.removeRemote(1);
    const load = TestBed.inject(CategoriesStore).load();
    http
      .expectOne((r) => r.url === `${API}/api/categories/`)
      .flush(
        page([
          { id: 7, name: 'Shared', role: 'editor' },
          { id: 8, name: 'Mine', role: 'owner' },
        ]),
      );
    await load;

    const resolve = conflicts.resolveDeletedElsewhere(conflicts.conflicts()[0], true);
    const create = await next(`${API}/api/notes/`, 'POST');
    expect(create.request.body).toMatchObject({ text: 'eggs', category: 8 });
    create.flush(note(5, { text: 'eggs', category: 8 }));
    await resolve;
    expect(conflicts.count()).toBe(0);
  });
});
