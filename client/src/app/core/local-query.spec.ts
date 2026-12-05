import { describe, expect, it } from 'vitest';

import { runLocalQuery } from './local-query';

interface Row {
  id: number;
  name: string;
  text: string;
  category: number;
  parent: number | null;
  start_date: string | null;
}

const rows: Row[] = [
  {
    id: 1,
    name: 'Banana',
    text: 'yellow',
    category: 1,
    parent: null,
    start_date: '2030-01-03T10:00:00Z',
  },
  { id: 2, name: 'apple', text: 'red fruit', category: 2, parent: 1, start_date: null },
  {
    id: 3,
    name: 'Cherry',
    text: 'red',
    category: 1,
    parent: null,
    start_date: '2030-01-01T10:00:00Z',
  },
];
const ids = (params: Record<string, string | number | null>, page = 1, size = 10) =>
  runLocalQuery(rows, params, page, size, ['name', 'text']).results.map((r) => r.id);

describe('runLocalQuery', () => {
  it('searches case-insensitively in the search fields', () => {
    expect(ids({ search: 'RED' })).toEqual([2, 3]);
    expect(ids({ search: 'ban' })).toEqual([1]);
  });

  it('filters by exact values, ranges and null checks', () => {
    expect(ids({ category: 1 })).toEqual([1, 3]);
    expect(ids({ start_date__gte: '2030-01-02T00:00:00Z' })).toEqual([1]);
    expect(ids({ start_date__lte: '2030-01-02T00:00:00Z' })).toEqual([3]);
    expect(ids({ parent__isnull: 'true' })).toEqual([1, 3]);
    expect(ids({ parent: 1 })).toEqual([2]);
    expect(ids({ category: null, search: '' })).toEqual([1, 2, 3]); // empty = no filter
  });

  it('orders like the API, empty values last (first when descending)', () => {
    expect(ids({ ordering: 'start_date' })).toEqual([3, 1, 2]);
    expect(ids({ ordering: '-start_date' })).toEqual([2, 1, 3]);
    expect(ids({ ordering: 'name' })).toEqual([2, 1, 3]);
  });

  it('pages the results', () => {
    const first = runLocalQuery(rows, { ordering: 'id' }, 1, 2, ['name']);
    expect(first.results.map((r) => r.id)).toEqual([1, 2]);
    expect(first.count).toBe(3);
    expect(first.next).not.toBeNull();
    const second = runLocalQuery(rows, { ordering: 'id' }, 2, 2, ['name']);
    expect(second.results.map((r) => r.id)).toEqual([3]);
    expect(second.next).toBeNull();
  });
});
