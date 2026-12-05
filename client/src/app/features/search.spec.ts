import { describe, expect, it } from 'vitest';

import { matchesSearch } from './search';

describe('matchesSearch', () => {
  it('matches case-insensitively in any text', () => {
    expect(matchesSearch('MILK', 'Shopping', 'milk, eggs')).toBe(true);
    expect(matchesSearch('bread', 'Shopping', 'milk, eggs')).toBe(false);
    expect(matchesSearch('  ', 'anything')).toBe(true);
    expect(matchesSearch('x', null, undefined)).toBe(false);
    expect(matchesSearch('ябъл', 'Ябълки')).toBe(true);
  });
});
