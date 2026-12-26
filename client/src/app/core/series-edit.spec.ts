import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { API, FakeTokenStorage, flushPromises, setup } from '../testing';
import { AuthService } from './auth.service';
import { CalendarEvent } from './models';
import { splitSeries } from './series-edit';
import { CategoriesStore, EventsStore } from './stores';

describe('splitSeries', () => {
  const series = {
    recurrence: 'FREQ=WEEKLY;BYDAY=MO',
    start_date: '2030-05-06T07:00:00Z',
    exdates: ['2030-05-13T07:00:00Z', '2030-05-27T07:00:00Z'],
  };

  it('ends the series just before the split and keeps the rule for the rest', () => {
    expect(splitSeries(series, '2030-05-20T07:00:00Z', 'Europe/Sofia')).toEqual({
      before: {
        recurrence: 'FREQ=WEEKLY;BYDAY=MO;UNTIL=20300520T065959Z',
        exdates: ['2030-05-13T07:00:00Z'],
      },
      after: { recurrence: 'FREQ=WEEKLY;BYDAY=MO', exdates: ['2030-05-27T07:00:00Z'] },
    });
  });

  it('shares out a COUNT and keeps an UNTIL for the rest', () => {
    expect(
      splitSeries({ ...series, recurrence: 'FREQ=WEEKLY;COUNT=5' }, '2030-05-20T07:00:00Z', 'UTC'),
    ).toMatchObject({
      before: { recurrence: 'FREQ=WEEKLY;COUNT=2' },
      after: { recurrence: 'FREQ=WEEKLY;COUNT=3' },
    });
    expect(
      splitSeries(
        { ...series, recurrence: 'FREQ=WEEKLY;UNTIL=20300701T000000Z' },
        '2030-05-20T07:00:00Z',
        'UTC',
      ).after.recurrence,
    ).toBe('FREQ=WEEKLY;UNTIL=20300701T000000Z');
  });

  it('has nothing before the first occurrence', () => {
    expect(splitSeries(series, '2030-05-06T07:00:00Z', 'UTC').before).toBeNull();
  });
});

const event = (id: number, fields: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id,
  name: 'Yoga',
  category: 1,
  start_date: '2030-05-06T07:00:00Z',
  end_date: '2030-05-06T08:00:00Z',
  location: '',
  description: '',
  reminders: [],
  version: 1,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  ...fields,
});
const input = (fields: Partial<CalendarEvent> = {}) => {
  const { name, category, start_date, end_date, location, description, reminders, recurrence } =
    event(0, { recurrence: 'FREQ=WEEKLY', ...fields });
  return { name, category, start_date, end_date, location, description, reminders, recurrence };
};

describe('EventsStore: editing occurrences', () => {
  let http: HttpTestingController;
  let storage: FakeTokenStorage;
  let events: EventsStore;
  const series = event(1, { recurrence: 'FREQ=WEEKLY', exdates: [] });

  beforeEach(async () => {
    ({ http, storage } = setup());
    events = TestBed.inject(EventsStore);
    storage.token = 'tok';
    const restore = TestBed.inject(AuthService).restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush({ id: 1, time_zone: 'UTC' });
    await restore;
    events.cacheItems([
      series,
      event(2, { recurrence_parent: 1, original_start: '2030-05-27T07:00:00Z' }),
    ]);
  });

  const respond = async (method: string, url: string, body: object | null) => {
    await flushPromises();
    const request = http.expectOne((r) => r.method === method && r.url === `${API}${url}`);
    const sent = request.request.body;
    request.flush(body);
    return sent;
  };

  it('this event: creates an override for the occurrence', async () => {
    const save = events.saveOccurrence(
      series,
      '2030-05-13T07:00:00.000Z',
      'this',
      input({ name: 'Yoga outside', start_date: '2030-05-13T15:00:00Z' }),
    );
    const sent = await respond('POST', '/api/events/', event(3));
    await save;
    expect(sent).toMatchObject({
      name: 'Yoga outside',
      recurrence: null,
      recurrence_parent: 1,
      original_start: '2030-05-13T07:00:00Z',
    });
  });

  it('this and following: ends the series and starts a new one, dropping later overrides', async () => {
    const save = events.saveOccurrence(
      series,
      '2030-05-20T07:00:00Z',
      'following',
      input({ start_date: '2030-05-20T16:00:00Z', end_date: '2030-05-20T17:00:00Z' }),
    );
    await respond('DELETE', '/api/events/2/', null);
    const patch = await respond(
      'PATCH',
      '/api/events/1/',
      event(1, { recurrence: 'FREQ=WEEKLY;UNTIL=20300520T065959Z' }),
    );
    // Only changed fields are sent (exdates stay empty).
    expect(patch).toEqual({ recurrence: 'FREQ=WEEKLY;UNTIL=20300520T065959Z' });
    const post = await respond('POST', '/api/events/', event(4));
    expect(post).toMatchObject({ recurrence: 'FREQ=WEEKLY', start_date: '2030-05-20T16:00:00Z' });
    await save;
    expect(events.find(2)).toBeUndefined();
  });

  it('splits a series of a shared category in its owner’s time zone', async () => {
    const load = TestBed.inject(CategoriesStore).load();
    http
      .expectOne((r) => r.url === `${API}/api/categories/`)
      .flush({
        count: 1,
        next: null,
        previous: null,
        results: [{ id: 1, name: 'Club', owner: { name: 'Ann', time_zone: 'America/New_York' } }],
      });
    await load;
    // 10:00 in New York, where the clocks change on 10 March.
    const shared = event(9, {
      start_date: '2030-03-03T15:00:00Z',
      end_date: '2030-03-03T16:00:00Z',
      recurrence: 'FREQ=WEEKLY;COUNT=5',
      exdates: [],
    });
    events.cacheItems([shared]);
    const save = events.saveOccurrence(
      shared,
      '2030-03-17T14:00:00Z',
      'following',
      input({
        recurrence: 'FREQ=WEEKLY;COUNT=5',
        start_date: '2030-03-17T18:00:00Z',
        end_date: '2030-03-17T19:00:00Z',
      }),
    );
    const patch = await respond('PATCH', '/api/events/9/', shared);
    const post = await respond('POST', '/api/events/', event(10));
    await save;
    expect(patch).toEqual({ recurrence: expect.stringMatching(/COUNT=2|UNTIL=20300317T1359/) });
    expect(post).toMatchObject({ recurrence: 'FREQ=WEEKLY;COUNT=3' });
  });

  it('deletes one occurrence with an exdate, or the whole series with its overrides', async () => {
    const remove = events.removeOccurrence(series, '2030-05-13T07:00:00Z', 'this');
    const patch = await respond(
      'PATCH',
      '/api/events/1/',
      event(1, { recurrence: 'FREQ=WEEKLY', exdates: ['2030-05-13T07:00:00Z'], version: 2 }),
    );
    expect(patch).toEqual({ exdates: ['2030-05-13T07:00:00Z'] });
    await remove;

    const all = events.removeOccurrence(events.find(1)!, '2030-05-20T07:00:00Z', 'all');
    await respond('DELETE', '/api/events/1/', null);
    await all;
    expect(events.find(1)).toBeUndefined();
    expect(events.find(2)).toBeUndefined();
  });
});
