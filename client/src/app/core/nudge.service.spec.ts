import { signal } from '@angular/core';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Preferences } from '@capacitor/preferences';
import { beforeEach, describe, expect, it } from 'vitest';

import { API, flushPromises, setup } from '../testing';
import { AssistantService, AssistantSettings } from './assistant.service';
import { AuthService } from './auth.service';
import { NUDGE_RUNNER, NudgeRunner, NudgeService } from './nudge.service';

const TOKENS = `${API}/api/assistant/nudge-tokens/`;

describe('NudgeService', () => {
  const settings = signal<Partial<AssistantSettings> | null>(null);
  let http: HttpTestingController;
  let calls: unknown[];
  let available: boolean;

  beforeEach(async () => {
    await Preferences.clear();
    settings.set(null);
    calls = [];
    available = true;
    const runner: NudgeRunner = {
      isAvailable: () => available,
      dispatch: async (event, details) => void calls.push([event, details]),
      createChannel: async () => undefined,
      onOpen: () => undefined,
    };
    ({ http } = setup([
      { provide: NUDGE_RUNNER, useValue: runner },
      { provide: AssistantService, useValue: { settings } },
    ]));
  });

  async function change(value: Partial<AssistantSettings>) {
    settings.set(value);
    TestBed.tick();
    for (let i = 0; i < 5; i++) await flushPromises();
  }

  async function start() {
    TestBed.inject(NudgeService).init();
    await change({ active: true, review_hour: 8 });
    http.expectOne(TOKENS).flush({ token: 'secret' });
    for (let i = 0; i < 5; i++) await flushPromises();
  }

  it('gives the runner its own token once an hour is chosen', async () => {
    await start();
    expect(calls).toEqual([['start', { url: `${API}/api/assistant/nudge/`, token: 'secret' }]]);
    await change({ active: true, review_hour: 9 });
    http.expectNone(TOKENS);
    expect(calls).toHaveLength(1);
  });

  it('stops when the hour is removed, and on sign-out', async () => {
    await start();
    await change({ active: true, review_hour: null });
    expect(calls.at(-1)).toEqual(['stop', {}]);

    await change({ active: true, review_hour: 8 });
    http.expectOne(TOKENS).flush({ token: 'other' });
    for (let i = 0; i < 5; i++) await flushPromises();
    TestBed.inject(AuthService).signedOut.next();
    for (let i = 0; i < 5; i++) await flushPromises();
    expect(calls.at(-1)).toEqual(['stop', {}]);
    expect(calls).toHaveLength(4);
  });

  it('does nothing in browsers', async () => {
    available = false;
    TestBed.inject(NudgeService).init();
    await change({ active: true, review_hour: 8 });
    http.expectNone(TOKENS);
  });
});
