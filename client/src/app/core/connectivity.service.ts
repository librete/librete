import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { NetworkService } from './network.service';

export type ConnectionState = 'online' | 'offline' | 'unavailable';

/** Statuses meaning "the API cannot be reached" (no answer, or the proxy has no backend). */
const UNAVAILABLE_STATUSES = new Set([0, 502, 503, 504]);

/** A request failed because the API could not be reached (not because it said no). */
export function isUnavailableError(error: unknown): boolean {
  return error instanceof HttpErrorResponse && UNAVAILABLE_STATUSES.has(error.status);
}

export const FIRST_RETRY_MS = 5_000;
export const MAX_RETRY_MS = 5 * 60_000;

/**
 * Whether the API can be reached: the device may be offline, or online while the server is
 * down. Request outcomes are reported by the HTTP interceptor; while the server is
 * unavailable, `/api/health/` is probed with exponential backoff.
 */
@Injectable({ providedIn: 'root' })
export class ConnectivityService {
  private readonly network = inject(NetworkService);
  private readonly injector = inject(Injector);

  private readonly _serverDown = signal(false);
  private readonly _nextRetryAt = signal<number | null>(null);
  private delay = FIRST_RETRY_MS;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private probing = false;

  readonly state = computed<ConnectionState>(() =>
    !this.network.online() ? 'offline' : this._serverDown() ? 'unavailable' : 'online',
  );
  /** True when requests to the API are expected to succeed. */
  readonly reachable = computed(() => this.state() === 'online');
  /** When the next automatic check happens (ms since the epoch), while unavailable. */
  readonly nextRetryAt = this._nextRetryAt.asReadonly();

  constructor() {
    // The device came back online: check the server right away.
    let wasOnline = this.network.online();
    effect(() => {
      const online = this.network.online();
      if (online && !wasOnline && untracked(this._serverDown)) {
        untracked(() => this.checkNow());
      }
      wasOnline = online;
    });
  }

  /** Called by the interceptor for every API response, error or not. */
  report(error?: unknown): void {
    if (error !== undefined && isUnavailableError(error)) {
      if (this.network.online()) this.markDown();
      return;
    }
    // Any answer from the API (even 400/401/404) means it is up.
    this.markUp();
  }

  /** Checks the server now (device back online, app resumed, "Retry" button). */
  checkNow(): void {
    if (!this._serverDown()) return;
    this.clearTimer();
    void this.probe();
  }

  private markDown(): void {
    if (this._serverDown()) return;
    this._serverDown.set(true);
    this.delay = FIRST_RETRY_MS;
    this.schedule();
  }

  private markUp(): void {
    if (!this._serverDown()) return;
    this._serverDown.set(false);
    this.clearTimer();
    this.delay = FIRST_RETRY_MS;
  }

  private schedule(): void {
    this.clearTimer();
    // ±20 % jitter, so that many devices do not retry in lockstep after an outage.
    const wait = Math.round(this.delay * (0.8 + Math.random() * 0.4));
    this._nextRetryAt.set(Date.now() + wait);
    this.timer = setTimeout(() => void this.probe(), wait);
  }

  private async probe(): Promise<void> {
    if (this.probing) return;
    this.probing = true;
    this._nextRetryAt.set(null);
    try {
      // The interceptor reports the outcome (which marks the server up on success).
      await firstValueFrom(this.injector.get(HttpClient).get('/api/health/'));
    } catch {
      // Still down (reported by the interceptor).
    } finally {
      this.probing = false;
    }
    if (this._serverDown()) {
      this.delay = Math.min(this.delay * 2, MAX_RETRY_MS);
      this.schedule();
    }
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this._nextRetryAt.set(null);
  }
}
