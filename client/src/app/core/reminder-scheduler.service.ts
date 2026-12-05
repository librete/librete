import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { debounceTime, merge } from 'rxjs';

import { AuthService } from './auth.service';
import { LanguageService } from './language.service';
import { DeviceReminder, LOCAL_NOTIFICATIONS, PermissionState } from './local-notifications';
import { CalendarEvent } from './models';
import { ConnectivityService } from './connectivity.service';
import { OutboxService } from './outbox.service';
import { EventsStore } from './stores';

/** Reminders are scheduled for events starting within this many days. */
export const WINDOW_DAYS = 30;
/** Upper bound of reminders scheduled on the device at any time. */
export const MAX_REMINDERS = 100;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Stable, positive 31-bit notification id for an event's reminder (FNV-1a). */
export function reminderId(eventId: number, minutesBefore: number): number {
  let hash = 0x811c9dc5;
  for (const char of `${eventId}:${minutesBefore}`) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 1 || 1;
}

export interface ReminderText {
  /** Notification text for an event, e.g. "Starts at 18:00 · NDK". */
  body(event: CalendarEvent): string;
}

/** The reminders that should be scheduled now, earliest first. */
export function computeReminders(
  events: readonly CalendarEvent[],
  now: number,
  text: ReminderText,
): DeviceReminder[] {
  const until = now + WINDOW_DAYS * DAY;
  const reminders: DeviceReminder[] = [];
  for (const event of events) {
    const start = new Date(event.start_date).getTime();
    if (Number.isNaN(start) || start > until) continue;
    for (const minutes of event.reminders ?? []) {
      const at = start - minutes * MINUTE;
      if (at <= now) continue;
      reminders.push({
        id: reminderId(event.id, minutes),
        at,
        title: event.name,
        body: text.body(event),
        eventId: event.id,
      });
    }
  }
  return reminders.sort((a, b) => a.at - b.at).slice(0, MAX_REMINDERS);
}

function sameReminder(a: DeviceReminder, b: DeviceReminder): boolean {
  return a.at === b.at && a.title === b.title && a.body === b.body && a.eventId === b.eventId;
}

/**
 * Keeps the event reminders scheduled on the device (Android app) in line with the user's
 * events. Browsers get reminders by server push instead.
 */
@Injectable({ providedIn: 'root' })
export class ReminderScheduler {
  private readonly api = inject(LOCAL_NOTIFICATIONS);
  private readonly events = inject(EventsStore);
  private readonly auth = inject(AuthService);
  private readonly outbox = inject(OutboxService);
  private readonly connectivity = inject(ConnectivityService);
  private readonly translate = inject(TranslateService);
  private readonly language = inject(LanguageService);
  private readonly router = inject(Router);

  private running: Promise<void> | null = null;
  private rerun = false;
  private readonly _permission = signal<PermissionState | 'unavailable'>('unavailable');
  private readonly _exactAlarms = signal<PermissionState>('granted');

  /** Notification permission, for the settings page. */
  readonly permission = this._permission.asReadonly();
  readonly exactAlarms = this._exactAlarms.asReadonly();

  get available(): boolean {
    return this.api.isAvailable();
  }

  /** Call once at start-up. */
  async init(): Promise<void> {
    if (!this.available) return;
    await this.refreshPermissions();
    await this.api
      .createChannel(
        this.translate.instant('reminders.channel.name'),
        this.translate.instant('reminders.channel.description'),
      )
      .catch(() => undefined);
    this.api.onOpen((eventId) => void this.router.navigate(['/events', eventId]));
    this.api.onResume(() => {
      void this.refreshPermissions();
      void this.sync();
    });
    merge(this.events.changed, this.outbox.results)
      .pipe(debounceTime(1000))
      .subscribe(() => void this.sync());
    this.auth.signedOut.subscribe(() => void this.cancelAll());
    await this.sync();
  }

  /**
   * Asks for the notification permission if it has not been decided yet (called when the user
   * saves an event with reminders, not on first launch).
   */
  async requestPermission(): Promise<void> {
    if (!this.available) return;
    let state = await this.api.permission();
    if (state === 'prompt') {
      state = await this.api.requestPermission();
    }
    this._permission.set(state);
    if (state === 'granted') {
      await this.sync();
    }
  }

  async openExactAlarmSettings(): Promise<void> {
    await this.api.openExactAlarmSettings();
    await this.refreshPermissions();
  }

  /** Reconciles the scheduled reminders with the events (serialised; reruns if needed). */
  async sync(): Promise<void> {
    if (!this.available) return;
    if (this.running) {
      this.rerun = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.rerun = false;
        await this.reconcile().catch(() => undefined);
      } while (this.rerun);
    })().finally(() => (this.running = null));
    return this.running;
  }

  async cancelAll(): Promise<void> {
    if (!this.available) return;
    const pending = await this.api.pending().catch(() => []);
    await this.api.cancel(pending.map((reminder) => reminder.id)).catch(() => undefined);
  }

  private async reconcile(): Promise<void> {
    if (!this.auth.isAuthenticated()) {
      await this.cancelAll();
      return;
    }
    if ((await this.api.permission()) !== 'granted') return;

    const now = Date.now();
    const desired = computeReminders(await this.upcomingEvents(now), now, {
      body: (event) => this.body(event),
    });
    const pending = await this.api.pending();
    const wanted = new Map(desired.map((reminder) => [reminder.id, reminder]));
    const existing = new Map(pending.map((reminder) => [reminder.id, reminder]));

    const cancel = pending
      .filter((reminder) => {
        const target = wanted.get(reminder.id);
        return !target || !sameReminder(target, reminder);
      })
      .map((reminder) => reminder.id);
    const schedule = desired.filter((reminder) => {
      const current = existing.get(reminder.id);
      return !current || !sameReminder(current, reminder);
    });

    await this.api.cancel(cancel);
    await this.api.schedule(schedule);
  }

  /** Events starting in the reminder window; offline, the cached ones. */
  private async upcomingEvents(now: number): Promise<CalendarEvent[]> {
    const params = {
      end_date__gte: new Date(now).toISOString(),
      start_date__lte: new Date(now + WINDOW_DAYS * DAY).toISOString(),
      ordering: 'start_date',
    };
    if (this.connectivity.reachable()) {
      try {
        return await this.events.fetchMatching(params);
      } catch {
        // Fall back to the cache below.
      }
    }
    return this.events.items();
  }

  private body(event: CalendarEvent): string {
    const start = new Date(event.start_date);
    const locale = this.language.current() === 'bg' ? 'bg-BG' : 'en-GB';
    const today = new Date().toDateString() === start.toDateString();
    const time = new Intl.DateTimeFormat(
      locale,
      today
        ? { hour: '2-digit', minute: '2-digit' }
        : { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' },
    ).format(start);
    const text = this.translate.instant('reminders.notification', { time });
    return event.location ? `${text} · ${event.location}` : text;
  }

  private async refreshPermissions(): Promise<void> {
    this._permission.set(await this.api.permission().catch(() => 'prompt' as const));
    this._exactAlarms.set(await this.api.exactAlarms().catch(() => 'granted' as const));
  }
}
