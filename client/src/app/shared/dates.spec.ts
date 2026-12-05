import { describe, expect, it } from 'vitest';

import { fromLocalInput, isSameDay, toLocalInput } from './dates';

describe('dates', () => {
  it('round-trips between API timestamps and datetime-local values', () => {
    const local = '2030-05-01T18:30';
    const iso = fromLocalInput(local)!;
    expect(iso).toMatch(/Z$/);
    expect(toLocalInput(iso)).toBe(local);
  });

  it('treats empty and invalid values as empty', () => {
    expect(toLocalInput(null)).toBe('');
    expect(toLocalInput('nonsense')).toBe('');
    expect(fromLocalInput('')).toBeNull();
    expect(fromLocalInput('nonsense')).toBeNull();
  });

  it('compares calendar days', () => {
    const reference = new Date(2030, 4, 1, 12);
    expect(isSameDay(new Date(2030, 4, 1, 23, 59).toISOString(), reference)).toBe(true);
    expect(isSameDay(new Date(2030, 4, 2, 0, 1).toISOString(), reference)).toBe(false);
  });
});
