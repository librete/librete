import { HttpErrorResponse } from '@angular/common/http';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Preferences } from '@capacitor/preferences';
import { beforeEach, describe, expect, it } from 'vitest';

import { API, FakeTokenStorage, flushPromises, setup } from '../testing';
import { AuthService } from './auth.service';
import { ConnectivityService } from './connectivity.service';
import { LOCAL_DB } from './local-db';
import { LocalDataService } from './local-data.service';
import { Note } from './models';
import { OutboxService } from './outbox.service';
import { NotesStore } from './stores';
import { TAB_CHANNEL, TAB_LOCK, TabChannel } from './tabs';

class FakeChannel implements TabChannel {
  posted: string[] = [];
  handler?: (message: string) => void;
  post = (message: string) => this.posted.push(message);
  listen = (handler: (message: string) => void) => (this.handler = handler);
}

const note = (id: number, name = `Note ${id}`): Note => ({
  id,
  name,
  category: 1,
  text: '',
  version: 1,
  created_at: '2030-01-01T00:00:00Z',
  updated_at: '2030-01-01T00:00:00Z',
});

describe('several tabs', () => {
  let http: HttpTestingController;
  let storage: FakeTokenStorage;
  let channel: FakeChannel;
  let locks: string[];

  beforeEach(async () => {
    localStorage.clear();
    channel = new FakeChannel();
    locks = [];
    ({ http, storage } = setup([
      { provide: TAB_CHANNEL, useValue: channel },
      {
        provide: TAB_LOCK,
        useValue: <T>(name: string, task: () => Promise<T>) => {
          locks.push(name);
          return task();
        },
      },
    ]));
    TestBed.inject(LocalDataService); // listens to other tabs
    await flushPromises();
    storage.token = 'tok';
    const restore = TestBed.inject(AuthService).restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush({ id: 1 });
    await restore;
  });

  const serverDown = () =>
    TestBed.inject(ConnectivityService).report(new HttpErrorResponse({ status: 503 }));
  const serverUp = () => TestBed.inject(ConnectivityService).report();

  it('sends queued changes only while holding the shared lock', async () => {
    await TestBed.inject(OutboxService).flush();
    expect(locks).toEqual(['librete-sync']);
  });

  it('does not resend changes another tab already sent', async () => {
    const notes = TestBed.inject(NotesStore);
    const outbox = TestBed.inject(OutboxService);
    serverDown();
    await notes.create({ name: 'Queued here', category: 1, text: '' });
    expect(outbox.count()).toBe(1);
    expect(channel.posted).toContain('outbox');

    // Another tab sent it and cleared the stored queue.
    await flushPromises();
    await Preferences.remove({ key: 'outbox' });
    serverUp();
    await outbox.flush();
    http.expectNone(`${API}/api/notes/`);
    expect(outbox.count()).toBe(0);
  });

  it('refreshes from the device when another tab changed data', async () => {
    const notes = TestBed.inject(NotesStore);
    notes.cacheItems([note(1, 'Old')]);
    await notes.whenPersisted();

    // Another tab saved a change to the shared database and announced it.
    await TestBed.inject(LOCAL_DB).notes.put(note(1, 'Changed in another tab'));
    channel.handler!('data');
    for (let i = 0; i < 5; i++) await flushPromises();
    expect(notes.find(1)?.name).toBe('Changed in another tab');
  });

  it('announces local changes to other tabs', async () => {
    const notes = TestBed.inject(NotesStore);
    const create = notes.create({ name: 'New', category: 1, text: '' });
    http.expectOne(`${API}/api/notes/`).flush(note(5, 'New'));
    await create;
    await new Promise((resolve) => setTimeout(resolve, 300)); // debounced
    expect(channel.posted).toContain('data');
  });
});
