import { describe, expect, it } from 'vitest';

import { excerpt } from './excerpt.pipe';

describe('excerpt', () => {
  it('shows checklists and headings without their marks', () => {
    expect(excerpt('## Market\n- [x] tomatoes\n- [ ] bread\n\n> Bring a bag')).toBe(
      'Market ☑ tomatoes ☐ bread Bring a bag',
    );
  });

  it('keeps the text of links, emphasis and code', () => {
    expect(excerpt('Check **the pantry**, *then* [the recipe](https://example.com) `now`')).toBe(
      'Check the pantry, then the recipe now',
    );
  });

  it('leaves ordinary text alone', () => {
    expect(excerpt('2 * 3 * 4 = 24, snake_case_name, 5 > 3')).toBe(
      '2 * 3 * 4 = 24, snake_case_name, 5 > 3',
    );
    expect(excerpt('')).toBe('');
  });

  it('cuts long texts', () => {
    expect(excerpt('word '.repeat(100), 14)).toBe('word word word…');
  });
});
