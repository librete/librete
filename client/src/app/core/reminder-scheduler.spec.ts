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
} from './local-notifications';
import { CalendarEvent, Page } from './models';
import {
  MAX_REMINDERS,
  ReminderScheduler,
  computeReminders,
  reminderId,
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
const text = { body: (e: CalendarEvent) => `body ${e.id}` };

describe('computeReminders', () => {
  it('schedules each future reminder of events in the window, earliest first', () => {
    const reminders = computeReminders(
      [
        event(1, 120, [60, 15]),
        event(2, 30, [15]),
        event(3, 10, [15]),
        event(4, 31 * 24 * 60, [15]),
      ],
      NOW,
      text,
    );
    expect(reminders.map((r) => [r.eventId, (r.at - NOW) / MINUTE])).toEqual([
      [2, 15],
      [1, 60],
      [1, 105],
    ]);
    // Event 3's reminder is in the past; event 4 starts after the 30-day window.
    expect(reminders[0]).toMatchObject({ title: 'Event 2', body: 'body 2', id: reminderId(2, 15) });
  });

  it('caps the number of scheduled reminders', () => {
    const events = Array.from({ length: 150 }, (_, i) => event(i + 1, 60 + i, [0]));
    expect(computeReminders(events, NOW, text)).toHaveLength(MAX_REMINDERS);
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
  openHandler?: (eventId: number) => void;
  resumeHandler?: () => void;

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
  pending = async () => [...this.scheduled.values()];
  schedule = async (reminders: DeviceReminder[]) => {
    for (const reminder of reminders) this.scheduled.set(reminder.id, reminder);
  };
  cancel = async (ids: number[]) => {
    this.cancelled.push(...ids);
    for (const id of ids) this.scheduled.delete(id);
  };
  onOpen = (handler: (eventId: number) => void) => (this.openHandler = handler);
  onResume = (handler: () => void) => (this.resumeHandler = handler);
}

describe('ReminderScheduler', () => {
  let http: HttpTestingController;
  let storage: FakeTokenStorage;
  let device: FakeDevice;
  let scheduler: ReminderScheduler;

  const page = (results: CalendarEvent[]): Page<CalendarEvent> => ({
    count: results.length,
    next: null,
    previous: null,
    results,
  });
  const isWindowQuery = (r: { url: string; params: { has(k: string): boolean } }) =>
    r.url === `${API}/api/events/` && r.params.has('start_date__lte');

  /** Answers the next request for the events in the reminder window. */
  async function answer(events: CalendarEvent[]) {
    for (let i = 0; i < 20; i++) {
      await flushPromises();
      const requests = http.match(isWindowQuery);
      if (requests.length) {
        requests.forEach((request) => request.flush(page(events)));
        return;
      }
    }
    throw new Error('no events request');
  }

  /** Runs a sync, answering the events request with `events`. */
  async function sync(events: CalendarEvent[]) {
    const done = scheduler.sync();
    await answer(events);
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
    expect([...device.scheduled.values()].map((r) => r.eventId).sort()).toEqual([1, 1, 2]);

    // Event 1 moved by an hour, event 2 deleted, event 3 added.
    device.cancelled = [];
    await sync([event(1, 180, [60, 15]), event(3, 600, [0])]);
    const scheduled = [...device.scheduled.values()];
    expect(scheduled.map((r) => [r.eventId, (r.at - NOW) / MINUTE]).sort()).toEqual([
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

  it('opens the event when a reminder is tapped', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const init = scheduler.init();
    await answer([]);
    await init;
    device.openHandler!(42);
    expect(navigate).toHaveBeenCalledWith(['/events', 42]);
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
