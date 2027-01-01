import { describe, expect, it } from 'vitest';

import { mergeLines, newClientId, sameValue, threeWayMerge } from './merge';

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

  it('keeps my order when a task was moved on two devices', () => {
    const at = (position: number) => ({ parent: 1, position });
    expect(threeWayMerge(at(1), at(2), at(3))).toEqual({
      changes: { position: 2 },
      conflicts: [],
    });
    expect(threeWayMerge(at(1), at(2), { ...at(3), parent: 7 })).toEqual({
      changes: { position: 2 },
      conflicts: [],
    });
  });

  it('keeps the server’s completion time when a task was finished on two devices', () => {
    const active = { status: 'active', finished_at: null };
    const finished = (time: string) => ({ status: 'finished', finished_at: time });
    const [mine, theirs] = ['2030-05-01T18:00:00Z', '2030-05-01T18:05:00Z'].map(finished);
    expect(threeWayMerge(active, mine, theirs)).toEqual({ changes: {}, conflicts: [] });
    expect(threeWayMerge(active, mine, active)).toEqual({ changes: mine, conflicts: [] });
  });

  it('treats every difference as a conflict without a base', () => {
    expect(threeWayMerge(undefined, { name: 'A' }, { name: 'B' })).toEqual({
      changes: {},
      conflicts: ['name'],
    });
  });
});

describe('mergeLines', () => {
  it.each([
    [
      'different lines',
      'milk\neggs\nbread',
      'milk\neggs\nbutter',
      'oat milk\neggs\nbread',
      'oat milk\neggs\nbutter',
    ],
    ['the same line changed differently', 'milk\neggs', 'milk\nten eggs', 'milk\nsix eggs', null],
    [
      'the same change on both sides plus others',
      'a\nb\nc\nd\ne',
      'A\nb\nC\nd\ne',
      'a\nb\nC\nd\nE',
      'A\nb\nC\nd\nE',
    ],
    [
      'insertions at different places',
      'a\nb\nc\nd',
      'a\nmine\nb\nc\nd',
      'a\nb\nc\nd\ntheirs',
      'a\nmine\nb\nc\nd\ntheirs',
    ],
    ['overlapping changes', 'a\nb\nc\nd', 'a\nB\nC\nd', 'a\nb\nX\nY', null],
    ['adjacent lines', 'a\nb', 'A\nb', 'a\nB', null],
    ['insertions at the same place', 'a\nb', 'a\nmine\nb', 'a\ntheirs\nb', null],
    ['a deleted line and an edited one', 'a\nb\nc\nd', 'a\nc\nd', 'a\nb\nc\nD', 'a\nc\nD'],
    ['a line deleted on one side, edited on the other', 'a\nb\nc', 'a\nc', 'a\nB\nc', null],
    ['CRLF on my side, LF on theirs', 'a\r\nb\r\nc', 'A\r\nb\r\nc', 'a\nb\nC', 'A\r\nb\r\nC'],
    [
      'CRLF on both sides',
      'a\r\nb\r\nc\r\n',
      'a\r\nB\r\nc\r\n',
      'a\r\nb\r\nc\r\nd',
      'a\r\nB\r\nc\r\nd',
    ],
    ['an empty base (both wrote something)', '', 'mine', 'theirs', null],
    ['an empty base, same text', '', 'same', 'same', 'same'],
    ['a trailing newline added on one side', 'a\nb', 'a\nb\n', 'A\nb', 'A\nb\n'],
    [
      'checklist ticks of different items',
      '- [ ] a\n- [ ] b\n- [ ] c',
      '- [x] a\n- [ ] b\n- [ ] c',
      '- [ ] a\n- [ ] b\n- [x] c',
      '- [x] a\n- [ ] b\n- [x] c',
    ],
  ])('%s', (_name, base, mine, theirs, merged) => {
    expect(mergeLines(base, mine, theirs)).toBe(merged);
  });
});

describe('threeWayMerge of long texts', () => {
  const note = { name: 'Shopping', text: 'milk\neggs\nbread' };

  it('sends the line-merged text when both sides edited different lines', () => {
    expect(
      threeWayMerge(
        note,
        { text: 'milk\neggs\nbutter' },
        { ...note, text: 'oat milk\neggs\nbread' },
      ),
    ).toEqual({ changes: { text: 'oat milk\neggs\nbutter' }, conflicts: [] });
  });

  it('merges descriptions too', () => {
    const task = { description: 'a\nb\nc' };
    expect(threeWayMerge(task, { description: 'A\nb\nc' }, { description: 'a\nb\nC' })).toEqual({
      changes: { description: 'A\nb\nC' },
      conflicts: [],
    });
  });

  it('keeps a conflict when the same line changed differently', () => {
    expect(
      threeWayMerge(
        note,
        { text: 'milk\nten eggs\nbread' },
        { ...note, text: 'milk\nsix eggs\nbread' },
      ),
    ).toEqual({ changes: {}, conflicts: ['text'] });
  });

  it('does not line-merge other fields', () => {
    const event = { location: 'a\nb' };
    expect(threeWayMerge(event, { location: 'A\nb' }, { location: 'a\nB' }).conflicts).toEqual([
      'location',
    ]);
  });

  it('needs a base to merge lines', () => {
    expect(threeWayMerge(undefined, { text: 'a\nB' }, { text: 'A\nb' }).conflicts).toEqual([
      'text',
    ]);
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
