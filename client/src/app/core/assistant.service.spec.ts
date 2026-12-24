import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { API, flushPromises, setup } from '../testing';
import {
  AssistantMessage,
  AssistantService,
  AssistantSettings,
  POLL_MS,
  Proposal,
  Review,
  Run,
} from './assistant.service';
import { AuthService } from './auth.service';
import { Task } from './models';

const url = `${API}/api/assistant/`;
const run = (status: Run['status'], id = 1): Run => ({
  id,
  kind: 'chat',
  status,
  error: '',
  created_at: '2030-01-01T00:00:00Z',
  finished_at: null,
});
const proposal: Proposal = {
  id: 5,
  action: 'create_task',
  payload: { name: 'Buy a filter', category: 1 },
  reason: '',
  target_id: null,
  target_version: null,
  client_id: '11111111-1111-4111-8111-111111111111',
  status: 'pending',
};
const message = (
  role: 'user' | 'assistant',
  status: Run['status'],
  proposals: Proposal[] = [],
): AssistantMessage => ({
  id: role === 'user' ? 1 : 2,
  role,
  text: 'Hi',
  created_at: '2030-01-01T00:00:00Z',
  run: run(status),
  proposals,
  facts: [],
});

describe('AssistantService', () => {
  let http: HttpTestingController;
  let assistant: AssistantService;

  beforeEach(async () => {
    let storage;
    ({ http, storage } = setup());
    assistant = TestBed.inject(AssistantService);
    storage.token = 'tok';
    const restore = TestBed.inject(AuthService).restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush({ id: 1, default_task_reminders: [60] });
    await restore;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => vi.useRealTimers());

  async function load(...messages: AssistantMessage[]) {
    const done = assistant.loadMessages();
    http.expectOne((r) => r.url === `${url}messages/`).flush(messages);
    await done;
  }

  const runRequests = () => http.match((r) => r.url === `${url}runs/1/`);

  it('asks for the run until it is answered, past the service worker', async () => {
    await load(message('user', 'queued'));
    expect(assistant.thinking()).toBe(true);
    expect(runRequests()).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(POLL_MS);
    const [first] = runRequests();
    expect(first.request.params.has('ngsw-bypass')).toBe(true);
    first.flush(run('running'));
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    runRequests()[0].flush(run('done'));
    await vi.advanceTimersByTimeAsync(0);
    http
      .expectOne((r) => r.url === `${url}messages/`)
      .flush([message('user', 'done'), message('assistant', 'done')]);
    await vi.advanceTimersByTimeAsync(POLL_MS * 10);
    expect(assistant.thinking()).toBe(false);
    expect(assistant.messages()).toHaveLength(2);
    expect(runRequests()).toHaveLength(0);
  });

  it('keeps asking when the server is away for a moment', async () => {
    await load(message('user', 'running'));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    runRequests()[0].flush(null, { status: 503, statusText: 'Unavailable' });
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(runRequests()).toHaveLength(1);
  });

  it('forgets everything and stops asking on sign-out', async () => {
    await load(message('user', 'running'));
    TestBed.inject(AuthService).signedOut.next();
    await vi.advanceTimersByTimeAsync(POLL_MS * 10);
    expect(assistant.messages()).toEqual([]);
    expect(runRequests()).toHaveLength(0);
  });

  it('creates a suggested task with the client id of the suggestion', async () => {
    await load(message('user', 'done'), message('assistant', 'done', [proposal]));
    vi.useRealTimers();
    const done = assistant.accept(proposal);
    await flushPromises();
    const create = http.expectOne(`${API}/api/tasks/`);
    expect(create.request.body).toMatchObject({
      name: 'Buy a filter',
      client_id: proposal.client_id,
      reminders: [60],
    });
    create.flush({ ...proposal.payload, id: 9, client_id: proposal.client_id } as Task);
    await flushPromises();
    const status = http.expectOne(`${url}proposals/5/`);
    expect(status.request.body).toEqual({ status: 'accepted' });
    status.flush({ ...proposal, status: 'accepted' });
    await done;
    expect(assistant.messages()[1].proposals[0].status).toBe('accepted');

    // Already created: only the status is sent again.
    const again = assistant.accept(proposal);
    await flushPromises();
    http.expectNone(`${API}/api/tasks/`);
    http.expectOne(`${url}proposals/5/`).flush({ ...proposal, status: 'accepted' });
    await again;
  });

  describe('daily review', () => {
    const review = (status: Run['status']): Review => ({
      ...run(status),
      kind: 'review',
      result: status === 'done' ? { summary: 'Calm', items: [] } : null,
      proposals: [],
    });
    const starts = () => http.match({ method: 'POST', url: `${url}runs/` });

    async function open(daily_review: boolean, existing: Review | null) {
      const settings = assistant.loadSettings();
      http.expectOne(`${url}settings/`).flush({ active: true, daily_review } as AssistantSettings);
      await settings;
      const done = assistant.dailyReview();
      http.expectOne((r) => r.url === `${url}review/`).flush({ review: existing });
      await vi.advanceTimersByTimeAsync(0);
      return done;
    }

    it('starts one when there is none today, and looks only once a day', async () => {
      const done = open(true, null);
      await vi.advanceTimersByTimeAsync(0);
      starts()[0].flush(review('queued'));
      await done;
      expect(assistant.reviewing()).toBe(true);
      await assistant.dailyReview();
      http.expectNone((r) => r.url === `${url}review/`);

      await vi.advanceTimersByTimeAsync(POLL_MS);
      runRequests()[0].flush(review('done'));
      await vi.advanceTimersByTimeAsync(0);
      expect(assistant.reviewing()).toBe(false);
      expect(assistant.review()?.result?.summary).toBe('Calm');
    });

    it('shows the one of today without starting another', async () => {
      await open(true, review('done'));
      expect(starts()).toHaveLength(0);
      expect(assistant.review()?.result?.summary).toBe('Calm');
    });

    it('starts none when the user turned it off', async () => {
      await open(false, null);
      expect(starts()).toHaveLength(0);
      expect(assistant.review()).toBeNull();
    });

    it('keeps the earlier review when a new one fails', async () => {
      await open(true, review('done'));
      const again = assistant.startReview();
      starts()[0].flush({ ...review('failed'), id: 2, error: 'quota' });
      await again;
      expect(assistant.reviewError()).toBe('quota');
      expect(assistant.review()?.id).toBe(1);
    });
  });
});
