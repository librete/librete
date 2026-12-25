import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { API, FakeTokenStorage, flushPromises, setup } from '../testing';
import { AuthService } from './auth.service';
import { LOCAL_DB } from './local-db';
import { CalendarEvent } from './models';
import { CategoriesStore, EventsStore, isRepeating, occurrenceKey } from './stores';

const event = (id: number, fields: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id,
  name: `Event ${id}`,
  category: 1,
  start_date: '2030-05-06T07:00:00Z',
  end_date: '2030-05-06T08:00:00Z',
  location: '',
  description: '',
  reminders: [],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  ...fields,
});
const page = <T>(results: T[]) => ({ count: results.length, next: null, previous: null, results });

describe('EventsStore: repeating events', () => {
  let http: HttpTestingController;
  let storage: FakeTokenStorage;
  let events: EventsStore;

  beforeEach(async () => {
    ({ http, storage } = setup());
    events = TestBed.inject(EventsStore);
    storage.token = 'tok';
    const restore = TestBed.inject(AuthService).restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush({ id: 1, time_zone: 'Europe/Sofia' });
    await restore;
  });

  async function loadSeries(items: CalendarEvent[]) {
    const load = events.loadRepeating();
    const request = http.expectOne((r) => r.url === `${API}/api/events/`);
    expect(request.request.params.get('repeating')).toBe('1');
    request.flush(page(items));
    await load;
  }

  it('expands series of a shared category in its owner’s time zone', async () => {
    const load = TestBed.inject(CategoriesStore).load();
    http
      .expectOne((r) => r.url === `${API}/api/categories/`)
      .flush(
        page([{ id: 1, name: 'Club', owner: { name: 'Ann', time_zone: 'America/New_York' } }]),
      );
    await load;
    // 10:00 in New York before and after its clocks change on 10 March (Sofia: 31 March).
    await loadSeries([
      event(1, {
        start_date: '2030-03-09T15:00:00Z',
        end_date: '2030-03-09T16:00:00Z',
        recurrence: 'FREQ=DAILY;COUNT=2',
      }),
    ]);
    const result = events.occurrencesIn(
      new Date('2030-03-01T00:00:00Z'),
      new Date('2030-04-01T00:00:00Z'),
    );
    expect(result.map((o) => o.start_date)).toEqual([
      '2030-03-09T15:00:00Z',
      '2030-03-10T14:00:00Z',
    ]);
  });

  it('loads series and overrides once and expands them in the user’s time zone', async () => {
    // Every Monday 10:00 Sofia time; the second occurrence is moved, the third skipped.
    const series = event(1, {
      recurrence: 'FREQ=WEEKLY;BYDAY=MO',
      exdates: ['2030-05-20T07:00:00Z'],
    });
    const override = event(2, {
      recurrence_parent: 1,
      original_start: '2030-05-13T07:00:00Z',
      start_date: '2030-05-14T07:00:00Z',
      end_date: '2030-05-14T08:00:00Z',
    });
    await loadSeries([series, override]);
    await events.loadRepeating();
    http.expectNone((r) => r.url === `${API}/api/events/`);

    const result = events.occurrencesIn(
      new Date('2030-05-01T00:00:00Z'),
      new Date('2030-06-01T00:00:00Z'),
    );
    expect(result.map((o) => o.start_date)).toEqual([
      '2030-05-06T07:00:00Z',
      '2030-05-27T07:00:00Z',
    ]);
    expect(result[1]).toMatchObject({
      id: 1,
      is_occurrence: true,
      occurrence_start: '2030-05-27T07:00:00Z',
      end_date: '2030-05-27T08:00:00Z',
    });
    expect(occurrenceKey(result[1])).toBe('1@2030-05-27T07:00:00Z');
    expect(occurrenceKey(override)).toBe('2');
  });

  it('follows local edits of a series', async () => {
    await loadSeries([event(1, { recurrence: 'FREQ=DAILY;COUNT=2' })]);
    const range = [new Date('2030-05-01T00:00:00Z'), new Date('2030-06-01T00:00:00Z')] as const;
    expect(events.occurrencesIn(...range)).toHaveLength(2);

    const update = events.update(1, { recurrence: 'FREQ=DAILY;COUNT=3' });
    http.expectOne(`${API}/api/events/1/`).flush(event(1, { recurrence: 'FREQ=DAILY;COUNT=3' }));
    await update;
    expect(events.occurrencesIn(...range)).toHaveLength(3);
  });

  it('keeps series and overrides on the device whatever their dates', async () => {
    const old = { start_date: '2020-01-06T07:00:00Z', end_date: '2020-01-06T08:00:00Z' };
    await loadSeries([
      event(1, { ...old, recurrence: 'FREQ=WEEKLY' }),
      event(2, { ...old, recurrence_parent: 1, original_start: old.start_date }),
    ]);
    events.cacheItems([event(3, old)]);
    await events.whenPersisted();
    await events.prune(Date.parse('2030-01-01T00:00:00Z'));
    const stored = await TestBed.inject(LOCAL_DB).table_<CalendarEvent>('events').toArray();
    expect(stored.map((e) => e.id).sort()).toEqual([1, 2]);
    expect(isRepeating(event(5, old))).toBe(false);
    expect(events.wanted(event(6, { ...old, recurrence: 'FREQ=DAILY' }))).toBe(true);
  });
});
