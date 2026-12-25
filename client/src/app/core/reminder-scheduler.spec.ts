import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { API, FakeTokenStorage, flushPromises, setup } from '../testing';
import { AuthService } from './auth.service';
import {
  DeviceReminder,
  LOCAL_NOTIFICATIONS,
  LocalNotificationsApi,
  PermissionState,
  ReminderAction,
} from './local-notifications';
import { CalendarEvent, Category, Page, Task } from './models';
import {
  MAX_REMINDERS,
  ReminderScheduler,
  computeReminders,
  reminderId,
  snoozeId,
} from './reminder-scheduler.service';

const MINUTE = 60_000;
const NOW = Date.UTC(2030, 4, 1, 12, 0);

const event = (id: number, startsIn: number, reminders: number[], extra = {}): CalendarEvent => ({
  id,
  name: `Event ${id}`,
  category: 1,
  start_date: new Date(NOW + startsIn * MINUTE).toISOString(),
  end_date: new Date(NOW + (startsIn + 60) * MINUTE).toISOString(),
  location: '',
  description: '',
  reminders,
  created_at: '2030-01-01T00:00:00Z',
  updated_at: '2030-01-01T00:00:00Z',
  ...extra,
});
const task = (id: number, dueIn: number | null, reminders: number[], extra = {}): Task => ({
  id,
  name: `Task ${id}`,
  category: 1,
  parent: null,
  start_date: null,
  end_date: dueIn === null ? null : new Date(NOW + dueIn * MINUTE).toISOString(),
  description: '',
  priority: '',
  status: 'active',
  reminders,
  created_at: '2030-01-01T00:00:00Z',
  updated_at: '2030-01-01T00:00:00Z',
  ...extra,
});
const text = { event: (e: CalendarEvent) => `body ${e.id}`, task: (t: Task) => `due ${t.id}` };

describe('computeReminders', () => {
  it('schedules each future reminder of events in the window, earliest first', () => {
    const reminders = computeReminders(
      [
        event(1, 120, [60, 15]),
        event(2, 30, [15]),
        event(3, 10, [15]),
        event(4, 31 * 24 * 60, [15]),
      ],
      [],
      NOW,
      text,
    );
    expect(reminders.map((r) => [r.itemId, (r.at - NOW) / MINUTE])).toEqual([
      [2, 15],
      [1, 60],
      [1, 105],
    ]);
    // Event 3's reminder is in the past; event 4 starts after the 30-day window.
    expect(reminders[0]).toMatchObject({ title: 'Event 2', body: 'body 2', id: reminderId(2, 15) });
  });

  it('caps the number of scheduled reminders', () => {
    const events = Array.from({ length: 150 }, (_, i) => event(i + 1, 60 + i, [0]));
    expect(computeReminders(events, [], NOW, text)).toHaveLength(MAX_REMINDERS);
  });

  it('schedules occurrences of a series separately, opening that occurrence', () => {
    const occurrence = (startsIn: number) =>
      event(7, startsIn, [15], {
        is_occurrence: true,
        occurrence_start: new Date(NOW + startsIn * MINUTE).toISOString(),
      });
    const reminders = computeReminders([occurrence(60), occurrence(60 + 1440)], [], NOW, text);
    expect(reminders.map((r) => [r.kind, r.itemId, r.occurrence])).toEqual([
      ['event', 7, new Date(NOW + 60 * MINUTE).toISOString()],
      ['event', 7, new Date(NOW + 1500 * MINUTE).toISOString()],
    ]);
    expect(new Set(reminders.map((r) => r.id)).size).toBe(2);
  });

  it('schedules reminders before the due date of unfinished tasks', () => {
    const reminders = computeReminders(
      [],
      [
        task(1, 120, [60, 0]),
        task(2, null, [15], { start_date: new Date(NOW + 30 * MINUTE).toISOString() }),
        task(3, 120, [15], { status: 'finished' }),
        task(4, null, [15]),
      ],
      NOW,
      text,
    );
    expect(reminders.map((r) => [r.kind, r.itemId, (r.at - NOW) / MINUTE])).toEqual([
      ['task', 2, 15],
      ['task', 1, 60],
      ['task', 1, 120],
    ]);
    expect(reminders[0]).toMatchObject({ title: 'Task 2', body: 'due 2', occurrence: null });
    // A task's ids differ from those of an event with the same id.
    expect(reminders[1].id).not.toBe(reminderId(1, 60));
  });

  it('uses stable, distinct, positive 31-bit ids', () => {
    const ids = new Set<number>();
    for (let id = -50; id < 500; id++) {
      for (const minutes of [0, 15, 60, 1440]) {
        const value = reminderId(id, minutes);
        expect(value).toBeGreaterThan(0);
        expect(value).toBeLessThan(2 ** 31);
        ids.add(value);
      }
    }
    expect(ids.size).toBe(550 * 4);
    expect(reminderId(7, 15)).toBe(reminderId(7, 15));
  });
});

class FakeDevice implements LocalNotificationsApi {
  available = true;
  state: PermissionState = 'granted';
  requested = 0;
  scheduled = new Map<number, DeviceReminder>();
  cancelled: number[] = [];
  actionHandler?: (action: ReminderAction, reminder: DeviceReminder) => void;
  resumeHandler?: () => void;
  actions?: object;

  isAvailable = () => this.available;
  permission = async () => this.state;
  requestPermission = async () => {
    this.requested++;
    this.state = 'granted';
    return this.state;
  };
  exactAlarms = async () => 'granted' as const;
  openExactAlarmSettings = async () => undefined;
  createChannel = async () => undefined;
  registerActions = async (titles: object) => {
    this.actions = titles;
  };
  pending = async () => [...this.scheduled.values()];
  schedule = async (reminders: DeviceReminder[]) => {
    for (const reminder of reminders) this.scheduled.set(reminder.id, reminder);
  };
  cancel = async (ids: number[]) => {
    this.cancelled.push(...ids);
    for (const id of ids) this.scheduled.delete(id);
  };
  onAction = (handler: (action: ReminderAction, reminder: DeviceReminder) => void) =>
    (this.actionHandler = handler);
  onResume = (handler: () => void) => (this.resumeHandler = handler);
}

describe('ReminderScheduler', () => {
  let http: HttpTestingController;
  let storage: FakeTokenStorage;
  let device: FakeDevice;
  let scheduler: ReminderScheduler;

  const page = <T>(results: T[]): Page<T> => ({
    count: results.length,
    next: null,
    previous: null,
    results,
  });
  const isWindowQuery = (r: { url: string; params: { has(k: string): boolean } }) =>
    r.url === `${API}/api/events/` && r.params.has('start_date__lte');

  const isRepeatingQuery = (r: { url: string; params: { has(k: string): boolean } }) =>
    r.url === `${API}/api/events/` && r.params.has('repeating');
  const isTasksQuery = (r: { url: string; method: string }) =>
    r.url === `${API}/api/tasks/` && r.method === 'GET';
  const isCategoriesQuery = (r: { url: string }) => r.url === `${API}/api/categories/`;

  /**
   * Answers the next request for the events in the reminder window, and the once-per-session
   * loads of the series, tasks and categories when they are made.
   */
  async function answer(
    events: CalendarEvent[],
    {
      series = [] as CalendarEvent[],
      tasks = [] as Task[],
      categories = [] as Partial<Category>[],
    } = {},
  ) {
    let answered = false;
    for (let i = 0; i < 40; i++) {
      await flushPromises();
      http.match(isRepeatingQuery).forEach((request) => request.flush(page(series)));
      http.match(isTasksQuery).forEach((request) => request.flush(page(tasks)));
      http.match(isCategoriesQuery).forEach((request) => request.flush(page(categories)));
      const requests = http.match(isWindowQuery);
      requests.forEach((request) => request.flush(page(events)));
      if (requests.length) answered = true;
      if (answered && i > 30) return;
    }
    if (!answered) throw new Error('no events request');
  }

  /** Runs a sync, answering the events request with `events`. */
  async function sync(events: CalendarEvent[], more: Parameters<typeof answer>[1] = {}) {
    const done = scheduler.sync();
    await answer(events, more);
    await done;
  }

  beforeEach(async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    device = new FakeDevice();
    ({ http, storage } = setup([{ provide: LOCAL_NOTIFICATIONS, useValue: device }]));
    scheduler = TestBed.inject(ReminderScheduler);
    storage.token = 'tok';
    const restore = TestBed.inject(AuthService).restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush({ id: 1 });
    await restore;
  });

  it('schedules, keeps, reschedules and cancels reminders to match the events', async () => {
    await sync([event(1, 120, [60, 15]), event(2, 300, [15])]);
    expect([...device.scheduled.values()].map((r) => r.itemId).sort()).toEqual([1, 1, 2]);

    // Event 1 moved by an hour, event 2 deleted, event 3 added.
    device.cancelled = [];
    await sync([event(1, 180, [60, 15]), event(3, 600, [0])]);
    const scheduled = [...device.scheduled.values()];
    expect(scheduled.map((r) => [r.itemId, (r.at - NOW) / MINUTE]).sort()).toEqual([
      [1, 120],
      [1, 165],
      [3, 600],
    ]);
    expect(device.cancelled).toContain(reminderId(2, 15));

    // Nothing changed: nothing cancelled or rescheduled.
    device.cancelled = [];
    const schedule = vi.spyOn(device, 'schedule');
    await sync([event(1, 180, [60, 15]), event(3, 600, [0])]);
    expect(device.cancelled).toEqual([]);
    expect(schedule).toHaveBeenCalledWith([]);
  });

  it('does nothing without the notification permission', async () => {
    device.state = 'denied';
    await scheduler.sync();
    http.expectNone(isWindowQuery);
    expect(device.scheduled.size).toBe(0);
  });

  it('asks for the permission only while undecided, then schedules', async () => {
    device.state = 'prompt';
    const request = scheduler.requestPermission();
    await answer([event(1, 120, [15])]);
    await request;
    expect(device.requested).toBe(1);
    expect(device.scheduled.size).toBe(1);
    expect(scheduler.permission()).toBe('granted');

    const again = scheduler.requestPermission();
    await answer([event(1, 120, [15])]);
    await again;
    expect(device.requested).toBe(1);
  });

  it('cancels everything on sign-out', async () => {
    const init = scheduler.init(); // also registers the sign-out handler
    await answer([event(1, 120, [15])]);
    await init;
    expect(device.scheduled.size).toBe(1);

    const logout = TestBed.inject(AuthService).logout();
    http.expectOne(`${API}/_allauth/app/v1/auth/session`).flush({});
    await logout;
    await flushPromises();
    expect(device.scheduled.size).toBe(0);
  });

  it('schedules occurrences of series and reminders of tasks', async () => {
    // Daily at NOW + 1 h, five times from two days ago: three occurrences are still ahead.
    const series = event(9, 60 - 2 * 1440, [15], { recurrence: 'FREQ=DAILY;COUNT=5', exdates: [] });
    await sync([], { series: [series], tasks: [task(5, 120, [30])] });
    const scheduled = [...device.scheduled.values()].sort((a, b) => a.at - b.at);
    expect(scheduled.map((r) => [r.kind, r.itemId, (r.at - NOW) / MINUTE])).toEqual([
      ['event', 9, 45],
      ['task', 5, 90],
      ['event', 9, 45 + 1440],
      ['event', 9, 45 + 2 * 1440],
    ]);
    expect(scheduled[0].occurrence).toBe('2030-05-01T13:00:00Z');
    expect(device.actions).toEqual({
      snoozeEvent: 'reminders.actions.snoozeEvent',
      snoozeTask: 'reminders.actions.snoozeTask',
      done: 'reminders.actions.done',
    });
  });

  it('leaves out muted categories and the done button of tasks that are view only', async () => {
    await sync([event(1, 120, [15]), event(2, 120, [15], { category: 2 })], {
      tasks: [task(5, 120, [30]), task(6, 120, [30], { category: 3 })],
      categories: [
        { id: 1, name: 'Mine', role: 'owner' },
        { id: 2, name: 'Muted', role: 'editor', muted: true },
        { id: 3, name: 'Club', role: 'viewer' },
      ],
    });
    const scheduled = [...device.scheduled.values()].sort((a, b) => a.itemId - b.itemId);
    expect(scheduled.map((r) => [r.kind, r.itemId, !!r.viewOnly])).toEqual([
      ['event', 1, false],
      ['task', 5, false],
      ['task', 6, true],
    ]);
  });

  it('opens the event, the occurrence or the task when a reminder is tapped', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const init = scheduler.init();
    await answer([]);
    await init;
    const reminder = (extra: Partial<DeviceReminder>): DeviceReminder => ({
      id: 1,
      at: NOW,
      title: '',
      body: '',
      kind: 'event',
      itemId: 42,
      occurrence: null,
      ...extra,
    });
    device.actionHandler!('open', reminder({}));
    expect(navigate).toHaveBeenLastCalledWith(['/events', 42], {});
    device.actionHandler!('open', reminder({ occurrence: '2030-05-02T10:00:00Z' }));
    expect(navigate).toHaveBeenLastCalledWith(['/events', 42], {
      queryParams: { occurrence: '2030-05-02T10:00:00Z' },
    });
    device.actionHandler!('open', reminder({ kind: 'task', itemId: 5 }));
    expect(navigate).toHaveBeenLastCalledWith(['/tasks', 5]);
  });

  it('snoozes a reminder; the snooze survives syncs', async () => {
    const init = scheduler.init();
    await answer([event(1, 120, [15])]);
    await init;
    const original = [...device.scheduled.values()][0];

    device.actionHandler!('snooze', original);
    await flushPromises();
    const snooze = device.scheduled.get(snoozeId(original))!;
    expect(snooze).toMatchObject({ snooze: true, itemId: 1, title: 'Event 1' });
    expect((snooze.at - NOW) / MINUTE).toBe(10);

    await sync([]);
    expect([...device.scheduled.keys()]).toEqual([snoozeId(original)]);
  });

  it('marks a task done from its reminder and drops its snooze', async () => {
    const init = scheduler.init();
    await answer([], { tasks: [task(5, 120, [30], { version: 1 })] });
    await init;
    const reminder = [...device.scheduled.values()][0];
    device.actionHandler!('snooze', reminder);
    await flushPromises();
    expect(device.scheduled.has(snoozeId(reminder))).toBe(true);

    device.actionHandler!('done', reminder);
    let request;
    for (let i = 0; i < 20 && !request; i++) {
      await flushPromises();
      request = http.match(`${API}/api/tasks/5/`)[0];
    }
    expect(request!.request.method).toBe('PATCH');
    expect(request!.request.body).toEqual({
      status: 'finished',
      finished_at: expect.any(String),
    });
    request!.flush(task(5, 120, [30], { status: 'finished', version: 2 }));
    for (let i = 0; i < 10; i++) await flushPromises();
    expect(device.scheduled.has(snoozeId(reminder))).toBe(false);
  });

  it('is a no-op in the browser', async () => {
    device.available = false;
    await scheduler.init();
    await scheduler.sync();
    await scheduler.requestPermission();
    http.expectNone(isWindowQuery);
    expect(device.requested).toBe(0);
  });
});
