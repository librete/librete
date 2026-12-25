import { HttpErrorResponse } from '@angular/common/http';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { AuthService } from '../../core/auth.service';
import { ConnectivityService } from '../../core/connectivity.service';
import { CalendarEvent, Category, Task } from '../../core/models';
import { OutboxService } from '../../core/outbox.service';
import { EventsStore } from '../../core/stores';
import { API, flushPromises, setup } from '../../testing';
import {
  RANGE_PAGE_SIZE,
  defaultView,
  eventEntry,
  loadRange,
  overlapsRange,
  prefilledDates,
  rangeParams,
  rescheduleEvent,
  rescheduled,
  slotStart,
  taskEntry,
  viewName,
} from './calendar-data';

const event = (id: number, start: string, end: string, name = `Event ${id}`): CalendarEvent => ({
  id,
  name,
  category: 1,
  start_date: start,
  end_date: end,
  location: '',
  description: '',
  reminders: [],
  version: 1,
  created_at: '2030-01-01T00:00:00Z',
  updated_at: '2030-01-01T00:00:00Z',
});
const category = (color: string | null): Category => ({
  id: 1,
  name: 'Work',
  description: '',
  color,
  events_count: 0,
  notes_count: 0,
  tasks_count: 0,
  created_at: '2030-01-01T00:00:00Z',
  updated_at: '2030-01-01T00:00:00Z',
});
const task = (changes: Partial<Task>): Task => ({
  id: 3,
  name: 'Report',
  category: 1,
  parent: null,
  start_date: null,
  end_date: null,
  description: '',
  priority: '',
  status: 'active',
  created_at: '2030-01-01T00:00:00Z',
  updated_at: '2030-01-01T00:00:00Z',
  ...changes,
});
const page = (results: CalendarEvent[], next: string | null = null) => ({
  count: results.length,
  next,
  previous: null,
  results,
});
const isEventsList = (r: { url: string; method: string }) =>
  r.method === 'GET' && r.url === `${API}/api/events/`;

const start = new Date('2030-05-01T00:00:00Z');
const end = new Date('2030-06-01T00:00:00Z');

describe('calendar range → query', () => {
  it('asks for events overlapping the range, soonest first', () => {
    expect(rangeParams(start, end)).toEqual({
      start_date__lte: '2030-06-01T00:00:00.000Z',
      end_date__gte: '2030-05-01T00:00:00.000Z',
      ordering: 'start_date',
    });
  });

  it('matches overlapping items on the client too', () => {
    const inside = event(1, '2030-05-10T10:00:00Z', '2030-05-10T11:00:00Z');
    const across = event(2, '2030-04-30T22:00:00Z', '2030-05-01T02:00:00Z');
    const before = event(3, '2030-04-01T10:00:00Z', '2030-04-01T11:00:00Z');
    const after = event(4, '2030-06-02T10:00:00Z', '2030-06-02T11:00:00Z');
    expect([inside, across, before, after].map((e) => overlapsRange(e, start, end))).toEqual([
      true,
      true,
      false,
      false,
    ]);
    // Tasks: a due date alone counts; no dates at all never matches.
    expect(overlapsRange({ start_date: null, end_date: '2030-05-03T09:00:00Z' }, start, end)).toBe(
      true,
    );
    expect(overlapsRange({ start_date: null, end_date: null }, start, end)).toBe(false);
  });

  it('picks month on wide screens and the agenda on phones', () => {
    expect(defaultView(1280)).toBe('dayGridMonth');
    expect(defaultView(390)).toBe('listWeek');
    expect(viewName('timeGridWeek')).toBe('week');
    expect(viewName('bogus')).toBeUndefined();
  });

  describe('loading', () => {
    let http: HttpTestingController;
    let store: EventsStore;

    beforeEach(async () => {
      let storage;
      ({ http, storage } = setup());
      store = TestBed.inject(EventsStore);
      storage.token = 'tok';
      const restore = TestBed.inject(AuthService).restore();
      await flushPromises();
      http.expectOne(`${API}/api/users/me/`).flush({ id: 1 });
      await restore;
    });

    it('loads every page of the range from the server', async () => {
      const query = store.query({}, RANGE_PAGE_SIZE);
      const loading = loadRange(query, start, end);
      await flushPromises();
      const first = http.expectOne(isEventsList);
      expect(first.request.params.get('start_date__lte')).toBe('2030-06-01T00:00:00.000Z');
      expect(first.request.params.get('end_date__gte')).toBe('2030-05-01T00:00:00.000Z');
      expect(first.request.params.get('ordering')).toBe('start_date');
      expect(first.request.params.get('page_size')).toBe('100');
      first.flush(page([event(1, '2030-05-02T10:00:00Z', '2030-05-02T11:00:00Z')], 'next'));
      await flushPromises();
      const second = http.expectOne(isEventsList);
      expect(second.request.params.get('page')).toBe('2');
      second.flush(page([event(2, '2030-05-20T10:00:00Z', '2030-05-20T11:00:00Z')]));
      await loading;
      expect(query.items().map((e) => e.id)).toEqual([1, 2]);
      expect(query.local()).toBe(false);
    });

    it('falls back to the events stored on the device when the server is down', async () => {
      // Stored on the device by an earlier visit.
      const query = store.query({}, RANGE_PAGE_SIZE);
      const first = loadRange(query, start, end);
      await flushPromises();
      http
        .expectOne(isEventsList)
        .flush(
          page([
            event(1, '2030-05-02T10:00:00Z', '2030-05-02T11:00:00Z'),
            event(2, '2030-07-02T10:00:00Z', '2030-07-02T11:00:00Z'),
          ]),
        );
      await first;
      await store.whenPersisted();

      const second = loadRange(query, start, end);
      await flushPromises();
      http.expectOne(isEventsList).flush('down', { status: 503, statusText: 'Unavailable' });
      await second;
      expect(query.local()).toBe(true);
      expect(query.items().map((e) => e.id)).toEqual([1]);
    });
  });
});

describe('calendar entries', () => {
  it('shows events in their category colour with readable text', () => {
    const entry = eventEntry(
      event(5, '2030-05-02T10:00:00Z', '2030-05-02T11:00:00Z'),
      category('#F9A825'),
      'pending',
    );
    expect(entry).toMatchObject({
      id: 'events:5',
      title: 'Event 5',
      start: '2030-05-02T10:00:00Z',
      end: '2030-05-02T11:00:00Z',
      color: '#f9a825',
      contrastColor: '#000000',
      extendedProps: { kind: 'events', id: 5 },
    });
    expect(entry['className']).toContain('entry-pending');
  });

  it('uses the theme colour for categories without one', () => {
    const entry = eventEntry(
      event(5, '2030-05-02T10:00:00Z', '2030-05-02T11:00:00Z'),
      category(null),
    );
    expect(entry['color']).toBeUndefined();
    expect(entry['className']).toBe('entry-event');
  });

  it('cannot be moved in a category that is view only', () => {
    const stored = event(5, '2030-05-02T10:00:00Z', '2030-05-02T11:00:00Z');
    expect(eventEntry(stored, { ...category(null), role: 'viewer' })['editable']).toBe(false);
    expect(eventEntry(stored, { ...category(null), role: 'editor' })['editable']).toBeUndefined();
  });

  it('gives each occurrence of a series its own entry, opened with its start', () => {
    const entry = eventEntry(
      {
        ...event(5, '2030-05-09T10:00:00Z', '2030-05-09T11:00:00Z'),
        recurrence: 'FREQ=WEEKLY',
        is_occurrence: true,
        occurrence_start: '2030-05-09T10:00:00Z',
      },
      category(null),
    );
    expect(entry).toMatchObject({
      id: 'events:5@2030-05-09T10:00:00Z',
      editable: false,
      extendedProps: { kind: 'events', id: 5, occurrence: '2030-05-09T10:00:00Z' },
    });
    expect(entry['className']).toBe('entry-event entry-occurrence');
  });

  it('shows dated tasks (not draggable) and skips undated ones', () => {
    expect(taskEntry(task({}), undefined)).toBeNull();
    expect(taskEntry(task({ end_date: '2030-05-03T09:00:00Z' }), undefined)).toMatchObject({
      id: 'tasks:3',
      start: '2030-05-03T09:00:00Z',
      editable: false,
      extendedProps: { kind: 'tasks', id: 3 },
    });
    const finished = taskEntry(
      task({
        start_date: '2030-05-03T09:00:00Z',
        end_date: '2030-05-04T09:00:00Z',
        status: 'finished',
      }),
      category('#1976d2'),
    )!;
    expect(finished['end']).toBe('2030-05-04T09:00:00Z');
    expect(finished['className']).toContain('entry-finished');
    expect(finished['color']).toBe('#1976d2');
  });
});

describe('calendar interactions', () => {
  it('turns a drop or resize into new dates', () => {
    const original = event(1, '2030-05-02T10:00:00Z', '2030-05-02T11:30:00Z');
    expect(
      rescheduled(original, new Date('2030-05-03T08:00:00Z'), new Date('2030-05-03T10:00:00Z')),
    ).toEqual({ start_date: '2030-05-03T08:00:00.000Z', end_date: '2030-05-03T10:00:00.000Z' });
    // Without an end the event keeps its duration.
    expect(rescheduled(original, new Date('2030-05-03T08:00:00Z'), null)).toEqual({
      start_date: '2030-05-03T08:00:00.000Z',
      end_date: '2030-05-03T09:30:00.000Z',
    });
  });

  it('starts new events at the tapped slot, or at 9:00 on a tapped day', () => {
    const slot = new Date(2030, 4, 2, 14, 30);
    expect(slotStart(slot, false)).toBe(slot);
    expect(slotStart(new Date(2030, 4, 2), true)).toEqual(new Date(2030, 4, 2, 9, 0));
  });

  it('prefills the event form with the start and one hour later', () => {
    expect(prefilledDates('2030-05-02T14:30:00.000Z')).toEqual({
      start: new Date('2030-05-02T14:30:00.000Z'),
      end: new Date('2030-05-02T15:30:00.000Z'),
    });
    expect(prefilledDates('not a date')).toBeNull();
    expect(prefilledDates(undefined)).toBeNull();
  });

  describe('saving a drag or resize', () => {
    let http: HttpTestingController;
    let store: EventsStore;

    beforeEach(async () => {
      let storage;
      ({ http, storage } = setup());
      store = TestBed.inject(EventsStore);
      storage.token = 'tok';
      const restore = TestBed.inject(AuthService).restore();
      await flushPromises();
      http.expectOne(`${API}/api/users/me/`).flush({ id: 1 });
      await restore;
      const query = store.query({});
      const loading = query.reload();
      http
        .expectOne(isEventsList)
        .flush(page([event(1, '2030-05-02T10:00:00Z', '2030-05-02T11:00:00Z')]));
      await loading;
    });

    it('sends only the new dates, conflict-checked', async () => {
      const saving = rescheduleEvent(
        store,
        1,
        new Date('2030-05-03T12:00:00Z'),
        new Date('2030-05-03T13:00:00Z'),
      );
      await flushPromises();
      const patch = http.expectOne(`${API}/api/events/1/`);
      expect(patch.request.method).toBe('PATCH');
      expect(patch.request.headers.get('If-Match')).toBe('1');
      expect(patch.request.body).toEqual({
        start_date: '2030-05-03T12:00:00.000Z',
        end_date: '2030-05-03T13:00:00.000Z',
      });
      patch.flush({ ...event(1, '2030-05-03T12:00:00Z', '2030-05-03T13:00:00Z'), version: 2 });
      expect((await saving).version).toBe(2);
    });

    it('is queued on the device while the server is unreachable', async () => {
      TestBed.inject(ConnectivityService).report(new HttpErrorResponse({ status: 503 }));
      const moved = await rescheduleEvent(store, 1, new Date('2030-05-04T12:00:00Z'), null);
      expect(moved.start_date).toBe('2030-05-04T12:00:00.000Z');
      expect(moved.end_date).toBe('2030-05-04T13:00:00.000Z');
      const [change] = TestBed.inject(OutboxService).pending('events');
      expect(change).toMatchObject({
        kind: 'update',
        id: 1,
        data: { start_date: '2030-05-04T12:00:00.000Z', end_date: '2030-05-04T13:00:00.000Z' },
      });
      expect(store.find(1)?.start_date).toBe('2030-05-04T12:00:00.000Z');
    });

    it('fails when the server rejects the change (the calendar reverts it)', async () => {
      const saving = rescheduleEvent(store, 1, new Date('2030-05-03T12:00:00Z'), null);
      await flushPromises();
      http
        .expectOne(`${API}/api/events/1/`)
        .flush({ start_date: ['Bad'] }, { status: 400, statusText: 'Bad Request' });
      await expect(saving).rejects.toBeTruthy();
    });
  });
});
