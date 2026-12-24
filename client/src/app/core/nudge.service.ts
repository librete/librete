import { HttpClient } from '@angular/common/http';
import { Injectable, InjectionToken, Injector, effect, inject, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { BackgroundRunner } from '@capacitor/background-runner';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Preferences } from '@capacitor/preferences';
import { TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';

import { API_URL } from './api';
import { AssistantService } from './assistant.service';
import { AuthService } from './auth.service';

/** As in `capacitor.config.ts`. */
const LABEL = 'eu.librete.app.nudges';
const KEY = 'nudges';

/** The device APIs the service uses (replaceable in tests). */
export interface NudgeRunner {
  /** True in the Android app; browsers get nudges by Web Push. */
  isAvailable(): boolean;
  /** Runs a handler of `public/runners/nudges.js`. */
  dispatch(event: 'start' | 'stop', details: Record<string, string>): Promise<void>;
  createChannel(name: string): Promise<void>;
  /** The user tapped a nudge. */
  onOpen(handler: () => void): void;
}

export const NUDGE_RUNNER = new InjectionToken<NudgeRunner>('NUDGE_RUNNER', {
  providedIn: 'root',
  factory: (): NudgeRunner => ({
    isAvailable: () => Capacitor.getPlatform() === 'android',
    dispatch: async (event, details) => {
      await BackgroundRunner.dispatchEvent({ label: LABEL, event, details });
    },
    createChannel: (name) =>
      LocalNotifications.createChannel({ id: 'assistant', name, importance: 3 }),
    onOpen: (handler) => {
      void BackgroundRunner.addListener('backgroundRunnerNotificationReceived', handler);
    },
  }),
});

/**
 * Nudges in the Android app while it is closed: gives the background runner a token that can
 * only read them. The session token stays in the secure storage, which the runner can't read
 * and whose own storage isn't encrypted.
 */
@Injectable({ providedIn: 'root' })
export class NudgeService {
  private readonly runner = inject(NUDGE_RUNNER);
  private readonly assistant = inject(AssistantService);
  private readonly auth = inject(AuthService);
  private readonly http = inject(HttpClient);
  private readonly apiUrl = inject(API_URL);
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);
  private readonly injector = inject(Injector);

  /** One change at a time. */
  private queue: Promise<void> = Promise.resolve();

  /** Call once at start-up. */
  init(): void {
    if (!this.runner.isAvailable()) return;
    this.runner.onOpen(() => void this.router.navigateByUrl('/home'));
    this.auth.signedOut.subscribe(() => this.enqueue(false));
    effect(
      () => {
        const settings = this.assistant.settings();
        if (settings) {
          untracked(() => this.enqueue(settings.active && settings.review_hour !== null));
        }
      },
      { injector: this.injector },
    );
  }

  private enqueue(on: boolean) {
    // Tried again at the next start when it fails (offline).
    this.queue = this.queue.then(() => this.apply(on)).catch(() => undefined);
  }

  private async apply(on: boolean): Promise<void> {
    const started = (await Preferences.get({ key: KEY })).value === 'on';
    if (on === started) return;
    if (on) {
      await this.runner.createChannel(this.translate.instant('assistant.title'));
      const { token } = await firstValueFrom(
        this.http.post<{ token: string }>('/api/assistant/nudge-tokens/', {}),
      );
      await this.runner.dispatch('start', { url: `${this.apiUrl}/api/assistant/nudge/`, token });
      await Preferences.set({ key: KEY, value: 'on' });
    } else {
      await this.runner.dispatch('stop', {});
      await Preferences.remove({ key: KEY });
    }
  }
}
