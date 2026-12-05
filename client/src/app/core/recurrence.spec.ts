import { describe, expect, it } from 'vitest';

import { fromFloating, isValidRule, nextStart, occurrences, toFloating } from './recurrence';
import vectors from '../../../../contracts/rrule_vectors.json';

interface Vector {
  name: string;
  time_zone: string;
  start: string;
  end: string;
  recurrence: string;
  exdates: string[];
  range_start: string;
  range_end: string;
  expected_starts: string[];
}

describe('recurrence expansion (shared vectors with the API)', () => {
  for (const vector of vectors as Vector[]) {
    it(vector.name, () => {
      const result = occurrences(
        {
          recurrence: vector.recurrence,
          start_date: vector.start,
          end_date: vector.end,
          exdates: vector.exdates,
        },
        vector.time_zone,
        Date.parse(vector.range_start),
        Date.parse(vector.range_end),
      );
      expect(result.map((o) => o.start)).toEqual(vector.expected_starts);
    });
  }
});

describe('recurrence helpers', () => {
  it('converts between instants and local wall-clock times', () => {
    const instant = Date.parse('2030-07-01T09:00:00Z');
    expect(new Date(toFloating(instant, 'Europe/Sofia')).toISOString()).toBe(
      '2030-07-01T12:00:00.000Z',
    );
    expect(fromFloating(toFloating(instant, 'Europe/Sofia'), 'Europe/Sofia')).toBe(instant);
  });

  it('leaves out overridden occurrences and keeps the duration', () => {
    const result = occurrences(
      {
        recurrence: 'FREQ=DAILY;COUNT=3',
        start_date: '2030-05-01T09:00:00Z',
        end_date: '2030-05-01T10:30:00Z',
      },
      'UTC',
      Date.parse('2030-05-01T00:00:00Z'),
      Date.parse('2030-05-31T00:00:00Z'),
      ['2030-05-02T09:00:00.000Z'],
    );
    expect(result).toEqual([
      {
        originalStart: '2030-05-01T09:00:00Z',
        start: '2030-05-01T09:00:00Z',
        end: '2030-05-01T10:30:00Z',
      },
      {
        originalStart: '2030-05-03T09:00:00Z',
        start: '2030-05-03T09:00:00Z',
        end: '2030-05-03T10:30:00Z',
      },
    ]);
  });

  it('finds the next start strictly after a time', () => {
    const start = '2030-01-31T16:00:00Z';
    expect(nextStart('FREQ=MONTHLY', start, 'Europe/Sofia', start)).toBe('2030-03-31T15:00:00Z');
    expect(nextStart('FREQ=DAILY;COUNT=2', start, 'UTC', '2030-02-01T16:00:00Z')).toBeNull();
    expect(nextStart('FREQ=DAILY;UNTIL=20300201T160000Z', start, 'UTC', start)).toBe(
      '2030-02-01T16:00:00Z',
    );
  });

  it('rejects text that is not a rule', () => {
    expect(isValidRule('FREQ=WEEKLY;BYDAY=MO')).toBe(true);
    expect(isValidRule('every monday')).toBe(false);
  });
});
