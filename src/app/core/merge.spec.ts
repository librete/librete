import { describe, expect, it } from 'vitest';

import { newClientId, sameValue, threeWayMerge } from './merge';

describe('threeWayMerge', () => {
  const base = {
    name: 'Dentist',
    location: 'Sofia',
    start_date: '2030-05-01T18:00:00Z',
    reminders: [15],
  };

  it.each([
    ['only I changed a field', { location: 'Plovdiv' }, base, { location: 'Plovdiv' }, []],
    [
      'they changed another field',
      { location: 'Plovdiv' },
      { ...base, name: 'Dr. P' },
      { location: 'Plovdiv' },
      [],
    ],
    [
      'both made the same change',
      { location: 'Plovdiv' },
      { ...base, location: 'Plovdiv' },
      {},
      [],
    ],
    [
      'both changed the same field differently',
      { location: 'Plovdiv' },
      { ...base, location: 'Varna' },
      {},
      ['location'],
    ],
    [
      'mixed: one merges, one conflicts',
      { location: 'Plovdiv', name: 'Mine' },
      { ...base, name: 'Theirs' },
      { location: 'Plovdiv' },
      ['name'],
    ],
    [
      'dates compared by instant',
      { start_date: '2030-05-01T19:00:00.000Z' },
      { ...base, start_date: '2030-05-01T18:00:00.000Z' },
      { start_date: '2030-05-01T19:00:00.000Z' },
      [],
    ],
    [
      'arrays compared by value',
      { reminders: [60] },
      { ...base, reminders: [15] },
      { reminders: [60] },
      [],
    ],
    [
      'array changed on both sides',
      { reminders: [60] },
      { ...base, reminders: [5] },
      {},
      ['reminders'],
    ],
  ])('%s', (_name, mine, theirs, changes, conflicts) => {
    expect(threeWayMerge(base, mine, theirs)).toEqual({ changes, conflicts });
  });

  it('ignores fields I did not change (forms send every field)', () => {
    expect(
      threeWayMerge(base, { name: 'Dentist', location: 'Plovdiv' }, { ...base, name: 'Dr. P' }),
    ).toEqual({ changes: { location: 'Plovdiv' }, conflicts: [] });
  });

  it('treats every difference as a conflict without a base', () => {
    expect(threeWayMerge(undefined, { name: 'A' }, { name: 'B' })).toEqual({
      changes: {},
      conflicts: ['name'],
    });
  });
});

describe('sameValue', () => {
  it('compares like the API', () => {
    expect(sameValue(null, undefined)).toBe(true);
    expect(sameValue('2030-01-01T00:00:00Z', '2030-01-01T00:00:00.000Z')).toBe(true);
    expect(sameValue('a', 'b')).toBe(false);
    expect(sameValue([1, 2], [1, 2])).toBe(true);
  });
});

describe('newClientId', () => {
  it('makes distinct v4 UUIDs', () => {
    const ids = new Set(Array.from({ length: 100 }, newClientId));
    expect(ids.size).toBe(100);
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  });
});
