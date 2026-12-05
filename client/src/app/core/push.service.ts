import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { SwPush } from '@angular/service-worker';
import { Preferences } from '@capacitor/preferences';
import { firstValueFrom } from 'rxjs';

import { AuthService } from './auth.service';
import { LOCAL_NOTIFICATIONS } from './local-notifications';

export type PushState = 'unsupported' | 'off' | 'on' | 'denied';

const KEY = 'push-subscription-id';

/**
 * Event reminders in the browser (PWA) by Web Push: the server sends them, so they arrive
 * even when Librete is closed. Not used in the Android app, which schedules reminders on the
 * device (ReminderScheduler).
 */
@Injectable({ providedIn: 'root' })
export class PushService {
  private readonly swPush = inject(SwPush);
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly device = inject(LOCAL_NOTIFICATIONS);

  private readonly _state = signal<PushState>('unsupported');
  readonly state = this._state.asReadonly();

  constructor() {
    // The server forgets subscriptions that stop working; unsubscribing is enough.
    this.auth.signedOut.subscribe(() => void this.forget());
  }

  get supported(): boolean {
    return (
      !this.device.isAvailable() && this.swPush.isEnabled && typeof Notification !== 'undefined'
    );
  }

  async init(): Promise<void> {
    if (!this.supported) {
      this._state.set('unsupported');
      return;
    }
    const subscription = await firstValueFrom(this.swPush.subscription);
    if (subscription) {
      this._state.set('on');
    } else {
      this._state.set(Notification.permission === 'denied' ? 'denied' : 'off');
    }
  }

  /** Asks for permission, subscribes this browser and registers it with the API. */
  async enable(): Promise<void> {
    if (!this.supported) return;
    const { public_key: serverPublicKey } = await firstValueFrom(
      this.http.get<{ public_key: string | null }>('/api/push/vapid-key/'),
    );
    if (!serverPublicKey) {
      throw new Error('push.notConfigured');
    }
    let subscription: PushSubscription;
    try {
      subscription = await this.swPush.requestSubscription({ serverPublicKey });
    } catch (error) {
      if (Notification.permission === 'denied') {
        this._state.set('denied');
        return;
      }
      throw error;
    }
    const saved = await firstValueFrom(
      this.http.post<{ id: number }>('/api/push/subscriptions/', subscription.toJSON()),
    );
    await Preferences.set({ key: KEY, value: String(saved.id) });
    this._state.set('on');
  }

  /** Stops reminders in this browser. */
  async disable(): Promise<void> {
    if (!this.supported) return;
    const { value } = await Preferences.get({ key: KEY });
    if (value) {
      await firstValueFrom(this.http.delete(`/api/push/subscriptions/${value}/`)).catch(
        () => undefined,
      );
    }
    await this.forget();
    this._state.set(Notification.permission === 'denied' ? 'denied' : 'off');
  }

  private async forget(): Promise<void> {
    await Preferences.remove({ key: KEY }).catch(() => undefined);
    if (this.swPush.isEnabled) {
      await this.swPush.unsubscribe().catch(() => undefined);
    }
    if (this._state() === 'on') {
      this._state.set('off');
    }
  }
}
