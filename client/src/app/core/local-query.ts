import { Page } from './models';
import { QueryParams } from './paged-query';

type Row = Record<string, unknown>;

function compare(a: unknown, b: unknown): number {
  // Empty values last, like the API's ordering of nulls.
  if (a === null || a === undefined || a === '')
    return b === null || b === undefined || b === '' ? 0 : 1;
  if (b === null || b === undefined || b === '') return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b));
}

function matchesFilter(row: Row, key: string, value: unknown): boolean {
  const [field, lookup] = key.split('__');
  const actual = row[field];
  switch (lookup) {
    case undefined:
    case 'exact':
      return String(actual ?? '') === String(value);
    case 'isnull':
      return (actual === null || actual === undefined) === (String(value) === 'true');
    case 'gte':
    case 'lte': {
      if (actual === null || actual === undefined) return false;
      const a = new Date(String(actual)).getTime();
      const b = new Date(String(value)).getTime();
      return lookup === 'gte' ? a >= b : a <= b;
    }
    default:
      return true; // Unknown lookups are not applied locally.
  }
}

/**
 * Runs an API list query (`ordering`, `search` and field filters such as `category`,
 * `status`, `start_date__gte`, `parent__isnull`) against rows stored on the device, so lists
 * keep working while the server is unreachable. Mirrors the API's semantics.
 */
export function runLocalQuery<T extends object>(
  items: readonly T[],
  params: QueryParams,
  page: number,
  pageSize: number,
  searchFields: readonly (keyof T)[],
): Page<T> {
  let rows = items as unknown as Row[];
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue;
    if (key === 'ordering') continue;
    if (key === 'search') {
      const needle = String(value).toLocaleLowerCase();
      rows = rows.filter((row) =>
        searchFields.some((field) =>
          String(row[field as string] ?? '')
            .toLocaleLowerCase()
            .includes(needle),
        ),
      );
      continue;
    }
    rows = rows.filter((row) => matchesFilter(row, key, value));
  }
  const ordering = params['ordering'] ? String(params['ordering']) : '';
  if (ordering) {
    const descending = ordering.startsWith('-');
    const field = descending ? ordering.slice(1) : ordering;
    rows = [...rows].sort((a, b) => {
      const result = compare(a[field], b[field]);
      return descending ? -result : result;
    });
  }
  const start = (page - 1) * pageSize;
  const results = rows.slice(start, start + pageSize) as unknown as T[];
  return {
    count: rows.length,
    next: start + pageSize < rows.length ? `local:${page + 1}` : null,
    previous: page > 1 ? `local:${page - 1}` : null,
    results,
  };
}
