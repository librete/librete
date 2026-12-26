import { describe, expect, it } from 'vitest';

import { fromShared } from './shared-text';

describe('fromShared', () => {
  it('takes a page with its title and link', () => {
    const page = { title: 'Banitsa recipe', url: 'https://example.com/banitsa' };
    const expected = { name: 'Banitsa recipe', text: 'https://example.com/banitsa' };
    expect(fromShared(page)).toEqual(expected);
    // Chrome on Android puts the link in the text; others send it twice.
    expect(fromShared({ title: page.title, text: page.url })).toEqual(expected);
    expect(fromShared({ ...page, text: page.url })).toEqual(expected);
  });

  it('names a bare link after its address', () => {
    expect(fromShared({ text: 'https://www.example.com/a/b/?utm=1' })).toEqual({
      name: 'example.com/a/b',
      text: 'https://www.example.com/a/b/?utm=1',
    });
  });

  it('names plain text after its first line, without repeating it', () => {
    expect(fromShared({ text: 'Call the plumber' })).toEqual({
      name: 'Call the plumber',
      text: '',
    });
    expect(fromShared({ text: 'Shopping\r\nmilk\r\neggs' })).toEqual({
      name: 'Shopping',
      text: 'milk\neggs',
    });
  });

  it('keeps all of a first line too long for a name', () => {
    const text = 'word '.repeat(100).trim();
    const shared = fromShared({ text });
    expect(shared.name.length).toBeLessThanOrEqual(254);
    expect(shared.name).toMatch(/…$/);
    expect(shared.text).toBe(text);
  });

  it('copes with nothing at all', () => {
    expect(fromShared({})).toEqual({ name: '', text: '' });
  });
});
