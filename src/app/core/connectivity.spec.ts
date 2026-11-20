import { HttpClient } from '@angular/common/http';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { API, FakeTokenStorage, flushPromises, setup } from '../testing';
import { REQUEST_TIMEOUT } from './auth.interceptor';
import { AuthService } from './auth.service';
import { ConnectivityService, FIRST_RETRY_MS, MAX_RETRY_MS } from './connectivity.service';
import { OutboxService, isTemporaryId } from './outbox.service';
import { parseServerErrors } from './server-errors';
import { NotesStore } from './stores';

function setDeviceOnline(online: boolean) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });
  window.dispatchEvent(new Event(online ? 'online' : 'offline'));
}

describe('ConnectivityService', () => {
  let http: HttpTestingController;
  let storage: FakeTokenStorage;
  let connectivity: ConnectivityService;
  let client: HttpClient;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // no jitter: exact delays
    setDeviceOnline(true);
    ({ http, storage } = setup());
    connectivity = TestBed.inject(ConnectivityService);
    client = TestBed.inject(HttpClient);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    setDeviceOnline(true);
  });

  /** Sends a GET and answers it with `status`. */
  async function request(status: number) {
    const done = firstValueFrom(client.get('/api/notes/')).catch(() => undefined);
    const req = http.expectOne(`${API}/api/notes/`);
    if (status === 0) req.error(new ProgressEvent('error'));
    else req.flush(status < 400 ? {} : 'x', { status, statusText: 'x' });
    await done;
  }

  const healthChecks = () => http.match(`${API}/api/health/`);

  it.each([0, 502, 503, 504])('marks the server unavailable on status %i', async (status) => {
    await request(status);
    expect(connectivity.state()).toBe('unavailable');
    expect(connectivity.reachable()).toBe(false);
    expect(connectivity.nextRetryAt()).toBe(Date.now() + FIRST_RETRY_MS);
  });

  it('treats any other answer as reachable', async () => {
    await request(503);
    await request(404);
    expect(connectivity.state()).toBe('online');
    expect(connectivity.nextRetryAt()).toBeNull();
  });

  it('probes the health endpoint with exponential backoff until it answers', async () => {
    await request(503);
    expect(healthChecks()).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(FIRST_RETRY_MS);
    healthChecks()[0].flush('down', { status: 503, statusText: 'x' });
    await vi.advanceTimersByTimeAsync(0);
    expect(connectivity.nextRetryAt()).toBe(Date.now() + 2 * FIRST_RETRY_MS);

    await vi.advanceTimersByTimeAsync(2 * FIRST_RETRY_MS - 1);
    expect(healthChecks()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    healthChecks()[0].flush({ status: 'ok' });
    await vi.advanceTimersByTimeAsync(0);
    expect(connectivity.state()).toBe('online');
    expect(connectivity.nextRetryAt()).toBeNull();
  });

  it('never waits longer than the maximum delay', async () => {
    await request(503);
    for (let i = 0; i < 12; i++) {
      await vi.advanceTimersByTimeAsync(connectivity.nextRetryAt()! - Date.now());
      healthChecks()[0].flush('down', { status: 503, statusText: 'x' });
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(connectivity.nextRetryAt()! - Date.now()).toBe(MAX_RETRY_MS);
  });

  it('checks immediately on "Retry"', async () => {
    await request(503);
    connectivity.checkNow();
    healthChecks()[0].flush({ status: 'ok' });
    await vi.advanceTimersByTimeAsync(0);
    expect(connectivity.state()).toBe('online');
  });

  it('reports "offline" when the device has no network, whatever the server state', async () => {
    setDeviceOnline(false);
    expect(connectivity.state()).toBe('offline');
    await request(0); // failures while offline say nothing about the server
    setDeviceOnline(true);
    expect(connectivity.state()).toBe('online');
  });

  it('times out hanging requests as unavailable', async () => {
    // zone.js keeps RxJS on real timers, so use a short timeout instead of fake time.
    vi.useRealTimers();
    TestBed.resetTestingModule();
    ({ http } = setup([{ provide: REQUEST_TIMEOUT, useValue: 50 }]));
    const service = TestBed.inject(ConnectivityService);
    const failed = await firstValueFrom(TestBed.inject(HttpClient).get('/api/notes/')).catch(
      (error) => error,
    );
    expect(failed).toMatchObject({ status: 0, statusText: 'Timeout' });
    expect(service.state()).toBe('unavailable');
    http.match(() => true); // the abandoned request
  });

  it('queues changes while the server is down instead of failing', async () => {
    vi.useRealTimers();
    storage.token = 'tok';
    const restore = TestBed.inject(AuthService).restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush({ id: 1 });
    await restore;
    const notes = TestBed.inject(NotesStore);
    const outbox = TestBed.inject(OutboxService);
    await flushPromises();

    const first = notes.create({ name: 'A', category: 1, text: '' });
    http
      .expectOne(`${API}/api/notes/`)
      .flush('<html>Bad gateway</html>', { status: 502, statusText: 'Bad Gateway' });
    expect(isTemporaryId((await first).id)).toBe(true);
    expect(outbox.count()).toBe(1);

    // While the server is known to be down, changes are queued without trying.
    await notes.create({ name: 'B', category: 1, text: '' });
    http.expectNone(`${API}/api/notes/`);
    expect(outbox.count()).toBe(2);
  });
});
