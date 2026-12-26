import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { debounceTime, merge } from 'rxjs';

import { AuthService } from './auth.service';
import { ConnectivityService } from './connectivity.service';
import { LanguageService } from './language.service';
import {
  DeviceReminder,
  LOCAL_NOTIFICATIONS,
  PermissionState,
  ReminderAction,
} from './local-notifications';
import { CalendarEvent, Task } from './models';
import { OutboxService } from './outbox.service';
import {
  CategoriesStore,
  EventsStore,
  TasksStore,
  dueDate,
  isSeries,
  statusChange,
} from './stores';

/** Reminders are scheduled for events starting (tasks due) within this many days. */
export const WINDOW_DAYS = 30;
/** Upper bound of reminders scheduled on the device at any time. */
export const MAX_REMINDERS = 100;
/** Snooze lengths, as in the server's push notifications. */
export const SNOOZE_MINUTES = { event: 10, task: 60 } as const;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Stable, positive 31-bit notification id for a reminder (FNV-1a). */
export function reminderId(key: number | string, minutesBefore: number): number {
  let hash = 0x811c9dc5;
  for (const char of `${key}:${minutesBefore}`) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 1 || 1;
}

/**
 * What a reminder is for: an event (`<id>`, as before occurrences existed, so scheduled ids
 * stay put), one occurrence of a series (`<id>@<original start>`) or a task (`task-<id>`).
 */
function itemKey(reminder: Pick<DeviceReminder, 'kind' | 'itemId' | 'occurrence'>): string {
  if (reminder.kind === 'task') return `task-${reminder.itemId}`;
  return reminder.occurrence ? `${reminder.itemId}@${reminder.occurrence}` : `${reminder.itemId}`;
}

/** One snooze per item: snoozing again replaces it. */
export function snoozeId(reminder: Pick<DeviceReminder, 'kind' | 'itemId' | 'occurrence'>) {
  return reminderId(`snooze-${itemKey(reminder)}`, 0);
}

export interface ReminderText {
  /** Notification text for an event, e.g. "Starts at 18:00 · NDK". */
  event(event: CalendarEvent): string;
  /** Notification text for a task, e.g. "Due at 18:00 · Home". */
  task(task: Task): string;
}

/**
 * The reminders that should be scheduled now, earliest first. `events` are stored events and
 * occurrences of series (`is_occurrence`), not the series themselves.
 */
export function computeReminders(
  events: readonly CalendarEvent[],
  tasks: readonly Task[],
  now: number,
  text: ReminderText,
  canEdit: (category: number) => boolean = () => true,
): DeviceReminder[] {
  const until = now + WINDOW_DAYS * DAY;
  const reminders: DeviceReminder[] = [];
  const add = (
    item: Pick<DeviceReminder, 'kind' | 'itemId' | 'occurrence' | 'title' | 'viewOnly'>,
    start: string,
    offsets: readonly number[] | undefined,
    body: () => string,
  ) => {
    const time = new Date(start).getTime();
    if (Number.isNaN(time) || time > until) return;
    for (const minutes of offsets ?? []) {
      const at = time - minutes * MINUTE;
      if (at <= now) continue;
      reminders.push({ ...item, id: reminderId(itemKey(item), minutes), at, body: body() });
    }
  };
  for (const event of events) {
    const occurrence = event.is_occurrence ? (event.occurrence_start ?? null) : null;
    add(
      { kind: 'event', itemId: event.id, occurrence, title: event.name },
      event.start_date,
      event.reminders,
      () => text.event(event),
    );
  }
  for (const task of tasks) {
    const due = dueDate(task);
    if (task.status === 'finished' || !due) continue;
    add(
      {
        kind: 'task',
        itemId: task.id,
        occurrence: null,
        title: task.name,
        ...(canEdit(task.category) ? {} : { viewOnly: true }),
      },
      due,
      task.reminders,
      () => text.task(task),
    );
  }
  return reminders.sort((a, b) => a.at - b.at).slice(0, MAX_REMINDERS);
}

function sameReminder(a: DeviceReminder, b: DeviceReminder): boolean {
  return (
    a.at === b.at &&
    a.title === b.title &&
    a.body === b.body &&
    a.kind === b.kind &&
    a.itemId === b.itemId &&
    a.occurrence === b.occurrence &&
    !!a.viewOnly === !!b.viewOnly
  );
}

/**
 * Keeps the event and task reminders scheduled on the device (Android app) in line with the
 * user's data, and handles their buttons. Browsers get reminders by server push instead.
 */
@Injectable({ providedIn: 'root' })
export class ReminderScheduler {
  private readonly api = inject(LOCAL_NOTIFICATIONS);
  private readonly events = inject(EventsStore);
  private readonly tasks = inject(TasksStore);
  private readonly categories = inject(CategoriesStore);
  private readonly auth = inject(AuthService);
  private readonly outbox = inject(OutboxService);
  private readonly connectivity = inject(ConnectivityService);
  private readonly translate = inject(TranslateService);
  private readonly language = inject(LanguageService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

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
    this.api.onAction((action, reminder) => void this.handle(action, reminder));
    this.api.onResume(() => {
      void this.refreshPermissions();
      void this.sync();
    });
    merge(this.events.changed, this.tasks.changed, this.categories.changed, this.outbox.results)
      .pipe(debounceTime(1000), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => void this.sync());
    this.auth.signedOut.subscribe(() => void this.cancelAll());
    await this.sync();
  }

  /**
   * Asks for the notification permission if it has not been decided yet (called when the user
   * saves an item with reminders, not on first launch).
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

  /** Reconciles the scheduled reminders with the data (serialised; reruns if needed). */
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

  private async handle(action: ReminderAction, reminder: DeviceReminder): Promise<void> {
    if (action === 'snooze') {
      const minutes = SNOOZE_MINUTES[reminder.kind];
      await this.api.schedule([
        {
          ...reminder,
          id: snoozeId(reminder),
          at: Date.now() + minutes * MINUTE,
          snooze: true,
        },
      ]);
    } else if (action === 'done' && reminder.kind === 'task') {
      // Through the store, so it also works offline (outbox); a repeating task's next
      // instance is created by the server.
      await this.tasks.load().catch(() => undefined);
      await this.tasks.update(reminder.itemId, statusChange('finished')).catch(() => undefined);
      await this.api.cancel([snoozeId(reminder)]);
    } else if (reminder.kind === 'task') {
      await this.router.navigate(['/tasks', reminder.itemId]);
    } else {
      await this.router.navigate(
        ['/events', reminder.itemId],
        reminder.occurrence ? { queryParams: { occurrence: reminder.occurrence } } : {},
      );
    }
  }

  private async reconcile(): Promise<void> {
    if (!this.auth.isAuthenticated()) {
      await this.cancelAll();
      return;
    }
    if ((await this.api.permission()) !== 'granted') return;
    await this.api
      .registerActions({
        snoozeEvent: this.translate.instant('reminders.actions.snoozeEvent'),
        snoozeTask: this.translate.instant('reminders.actions.snoozeTask'),
        done: this.translate.instant('reminders.actions.done'),
      })
      .catch(() => undefined);

    const now = Date.now();
    const [events, tasks] = await Promise.all([
      this.upcomingEvents(now),
      this.loadTasks(),
      this.categories.load().catch(() => undefined),
    ]);
    const audible = (item: { category: number }) =>
      !this.categories.byId().get(item.category)?.muted;
    const desired = computeReminders(
      events.filter(audible),
      tasks.filter(audible),
      now,
      {
        event: (event) => this.eventBody(event),
        task: (task) => this.taskBody(task),
      },
      (category) => this.categories.canEdit(category),
    );
    // Snoozes stay until they fire (or the task is marked done).
    const pending = (await this.api.pending()).filter((reminder) => !reminder.snooze);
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

  /**
   * Events starting in the reminder window and the occurrences of series there; offline, from
   * the cache.
   */
  private async upcomingEvents(now: number): Promise<CalendarEvent[]> {
    const until = now + WINDOW_DAYS * DAY;
    const params = {
      end_date__gte: new Date(now).toISOString(),
      start_date__lte: new Date(until).toISOString(),
      ordering: 'start_date',
    };
    let stored = this.events.items();
    if (this.connectivity.reachable()) {
      try {
        [stored] = await Promise.all([
          this.events.fetchMatching(params),
          this.events.loadRepeating().catch(() => undefined),
        ]);
      } catch {
        // Use the cache.
      }
    }
    return [
      ...stored.filter((event) => !isSeries(event)),
      ...this.events.occurrencesIn(new Date(now), new Date(until)),
    ];
  }

  /** All tasks (a small collection, loaded once per session); offline, the cached ones. */
  private async loadTasks(): Promise<Task[]> {
    await this.tasks.load().catch(() => undefined);
    return this.tasks.items();
  }

  private eventBody(event: CalendarEvent): string {
    const text = this.translate.instant('reminders.notification', {
      time: this.formatTime(event.start_date),
    });
    return event.location ? `${text} · ${event.location}` : text;
  }

  private taskBody(task: Task): string {
    const text = this.translate.instant('reminders.taskNotification', {
      time: this.formatTime(dueDate(task)!),
    });
    const category = this.categories.find(task.category)?.name;
    return category ? `${text} · ${category}` : text;
  }

  private formatTime(iso: string): string {
    const date = new Date(iso);
    const locale = this.language.current() === 'bg' ? 'bg-BG' : 'en-GB';
    const today = new Date().toDateString() === date.toDateString();
    return new Intl.DateTimeFormat(
      locale,
      today
        ? { hour: '2-digit', minute: '2-digit' }
        : { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' },
    ).format(date);
  }

  private async refreshPermissions(): Promise<void> {
    this._permission.set(await this.api.permission().catch(() => 'prompt' as const));
    this._exactAlarms.set(await this.api.exactAlarms().catch(() => 'granted' as const));
  }
}
