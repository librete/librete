import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { SwPush } from '@angular/service-worker';
import { Preferences } from '@capacitor/preferences';
import { BehaviorSubject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { API, FakeTokenStorage, flushPromises, setup } from '../testing';
import { AuthService } from './auth.service';
import { LOCAL_NOTIFICATIONS } from './local-notifications';
import { PushService } from './push.service';

const subscriptionJson = {
  endpoint: 'https://push.example/abc',
  keys: { p256dh: 'key', auth: 'secret' },
};

class FakeSwPush {
  isEnabled = true;
  subscription = new BehaviorSubject<PushSubscription | null>(null);
  requestedWith?: { serverPublicKey: string };
  failRequest = false;
  unsubscribed = 0;

  requestSubscription = async (options: { serverPublicKey: string }) => {
    this.requestedWith = options;
    if (this.failRequest) throw new Error('permission denied');
    const subscription = { toJSON: () => subscriptionJson } as unknown as PushSubscription;
    this.subscription.next(subscription);
    return subscription;
  };
  unsubscribe = async () => {
    this.unsubscribed++;
    this.subscription.next(null);
  };
}

describe('PushService', () => {
  let http: HttpTestingController;
  let storage: FakeTokenStorage;
  let swPush: FakeSwPush;
  let native: boolean;

  beforeEach(async () => {
    localStorage.clear();
    native = false;
    swPush = new FakeSwPush();
    vi.stubGlobal('Notification', { permission: 'default' });
    ({ http, storage } = setup([
      { provide: SwPush, useValue: swPush },
      { provide: LOCAL_NOTIFICATIONS, useValue: { isAvailable: () => native } },
    ]));
    storage.token = 'tok';
    const restore = TestBed.inject(AuthService).restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush({ id: 1 });
    await restore;
  });

  afterEach(() => vi.unstubAllGlobals());

  async function enable(push: PushService) {
    const done = push.enable();
    http.expectOne(`${API}/api/push/vapid-key/`).flush({ public_key: 'BPublicKey' });
    await flushPromises();
    const post = http.expectOne(`${API}/api/push/subscriptions/`);
    expect(post.request.method).toBe('POST');
    expect(post.request.body).toEqual(subscriptionJson);
    post.flush({ id: 7, endpoint: subscriptionJson.endpoint });
    await done;
  }

  it('subscribes this browser with the server key and registers it', async () => {
    const push = TestBed.inject(PushService);
    await push.init();
    expect(push.state()).toBe('off');

    await enable(push);
    expect(swPush.requestedWith).toEqual({ serverPublicKey: 'BPublicKey' });
    expect(push.state()).toBe('on');
    expect((await Preferences.get({ key: 'push-subscription-id' })).value).toBe('7');
  });

  it('reports an existing subscription as on', async () => {
    swPush.subscription.next({} as PushSubscription);
    const push = TestBed.inject(PushService);
    await push.init();
    expect(push.state()).toBe('on');
  });

  it('fails clearly when the server has no push keys', async () => {
    const push = TestBed.inject(PushService);
    const done = push.enable();
    http.expectOne(`${API}/api/push/vapid-key/`).flush({ public_key: null });
    await expect(done).rejects.toThrow('push.notConfigured');
    expect(swPush.requestedWith).toBeUndefined();
  });

  it('shows "denied" when the user blocks notifications', async () => {
    swPush.failRequest = true;
    vi.stubGlobal('Notification', { permission: 'denied' });
    const push = TestBed.inject(PushService);
    const done = push.enable();
    http.expectOne(`${API}/api/push/vapid-key/`).flush({ public_key: 'BPublicKey' });
    await done;
    expect(push.state()).toBe('denied');
    http.expectNone(`${API}/api/push/subscriptions/`);
  });

  it('unregisters and unsubscribes when turned off', async () => {
    const push = TestBed.inject(PushService);
    await enable(push);
    const done = push.disable();
    await flushPromises();
    const remove = http.expectOne(`${API}/api/push/subscriptions/7/`);
    expect(remove.request.method).toBe('DELETE');
    remove.flush(null);
    await done;
    expect(swPush.unsubscribed).toBe(1);
    expect(push.state()).toBe('off');
  });

  it('unsubscribes on sign-out', async () => {
    const push = TestBed.inject(PushService);
    await enable(push);
    const logout = TestBed.inject(AuthService).logout();
    http.expectOne(`${API}/_allauth/app/v1/auth/session`).flush({});
    await logout;
    await flushPromises();
    expect(swPush.unsubscribed).toBe(1);
  });

  it('is not used in the Android app or without a service worker', async () => {
    native = true;
    expect(TestBed.inject(PushService).supported).toBe(false);
    native = false;
    swPush.isEnabled = false;
    const push = TestBed.inject(PushService);
    await push.init();
    expect(push.state()).toBe('unsupported');
  });
});
