import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';

import { Highlight, excerpt, highlight } from './highlight';

const marked = (text: string, query: string) =>
  highlight(text, query)
    .map((part) => (part.match ? `[${part.text}]` : part.text))
    .join('');

describe('highlight', () => {
  it('marks matches case-insensitively, keeping the original text', () => {
    expect(marked('Milk and MILK', 'milk')).toBe('[Milk] and [MILK]');
    expect(marked('Купи мляко', 'МЛЯ')).toBe('Купи [мля]ко');
  });

  it('marks the words of the query too', () => {
    expect(marked('eggs, milk and bread', 'milk eggs')).toBe('[eggs], [milk] and bread');
    // Single letters are not worth marking.
    expect(marked('a cold milk', 'a milk')).toBe('a cold [milk]');
  });

  it('treats the query as text, not as a pattern', () => {
    expect(marked('Costs $5.00 (approx.)', '$5.00 (')).toBe('Costs [$5.00 (]approx.)');
    expect(marked('a.b axb', 'a.b')).toBe('[a.b] axb');
    expect(marked('[x]', '[x]')).toBe('[[x]]');
  });

  it('handles empty values and no matches', () => {
    expect(highlight('', 'milk')).toEqual([]);
    expect(highlight(null, 'milk')).toEqual([]);
    expect(highlight('bread', 'milk')).toEqual([{ text: 'bread', match: false }]);
    expect(highlight('bread', ' ')).toEqual([{ text: 'bread', match: false }]);
  });

  it('cuts long texts around the first match', () => {
    const text = `${'x '.repeat(100)}the milk is here${' y'.repeat(100)}`;
    const cut = excerpt(text, 'milk', 20);
    expect(cut.startsWith('…')).toBe(true);
    expect(cut.endsWith('…')).toBe(true);
    expect(cut).toContain('the milk is here');
    expect(excerpt('Short\n\ntext', 'milk')).toBe('Short text');
    expect(excerpt('a'.repeat(200), 'milk', 10)).toBe(`${'a'.repeat(20)}…`);
  });
});

@Component({
  imports: [Highlight],
  template: `<p><app-highlight [text]="text()" [query]="query()" /></p>`,
})
class Host {
  text = signal('');
  query = signal('');
}

describe('Highlight component', () => {
  function render(text: string, query: string) {
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.text.set(text);
    fixture.componentInstance.query.set(query);
    fixture.detectChanges();
    return fixture.nativeElement.querySelector('p') as HTMLElement;
  }

  it('wraps matches in <mark> without adding whitespace', () => {
    const element = render('Buy milk today', 'milk');
    expect(element.textContent).toBe('Buy milk today');
    expect([...element.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['milk']);
  });

  it('never renders item content as HTML', () => {
    const element = render('<img src=x onerror="alert(1)"> <b>milk</b>', 'milk');
    expect(element.querySelector('img')).toBeNull();
    expect(element.querySelector('b')).toBeNull();
    expect(element.textContent).toBe('<img src=x onerror="alert(1)"> <b>milk</b>');
    expect(element.querySelector('mark')?.textContent).toBe('milk');
  });
});
