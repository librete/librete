import { Component, computed, input } from '@angular/core';

export interface TextPart {
  text: string;
  match: boolean;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The words of a query worth highlighting (2+ characters), longest first. */
function terms(query: string): string[] {
  const words = query
    .trim()
    .split(/\s+/)
    .filter((word) => word.length >= 2);
  return [...new Set([query.trim(), ...words])]
    .filter((term) => term.length >= 2)
    .sort((a, b) => b.length - a.length);
}

function pattern(query: string): RegExp | null {
  const list = terms(query);
  return list.length ? new RegExp(list.map(escapeRegExp).join('|'), 'giu') : null;
}

/**
 * Splits `text` into matching and non-matching parts for `query` (case-insensitive; the whole
 * query and each of its words). Plain text only: templates render the parts with
 * interpolation, never as HTML, so item content cannot inject markup.
 */
export function highlight(text: string | null | undefined, query: string): TextPart[] {
  const value = text ?? '';
  const regexp = pattern(query);
  if (!value || !regexp) return value ? [{ text: value, match: false }] : [];
  const parts: TextPart[] = [];
  let last = 0;
  for (const found of value.matchAll(regexp)) {
    const index = found.index ?? 0;
    if (index > last) parts.push({ text: value.slice(last, index), match: false });
    parts.push({ text: found[0], match: true });
    last = index + found[0].length;
  }
  if (last < value.length) parts.push({ text: value.slice(last), match: false });
  return parts;
}

/**
 * A one-line excerpt of a long text around the first match (whitespace collapsed), with "…"
 * where it was cut. The start of the text when nothing matches.
 */
export function excerpt(text: string | null | undefined, query: string, radius = 60): string {
  const value = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!value) return '';
  const regexp = pattern(query);
  const index = regexp ? value.search(regexp) : -1;
  if (index < 0) {
    return value.length > radius * 2 ? `${value.slice(0, radius * 2).trimEnd()}…` : value;
  }
  const start = Math.max(0, index - radius);
  const end = Math.min(value.length, index + radius);
  return `${start > 0 ? '…' : ''}${value.slice(start, end).trim()}${end < value.length ? '…' : ''}`;
}

/** Text with the matches of `query` marked (`<mark>`), rendered safely as text. */
@Component({
  selector: 'app-highlight',
  // Elements with `textContent` bindings: no whitespace is added between the parts, and the
  // text is never parsed as HTML.
  template: `
    @for (part of parts(); track $index) {
      @if (part.match) {
        <mark [textContent]="part.text"></mark>
      } @else {
        <span [textContent]="part.text"></span>
      }
    }
  `,
  styles: `
    mark {
      background: rgba(var(--ion-color-warning-rgb), 0.45);
      color: inherit;
      border-radius: 2px;
    }
  `,
})
export class Highlight {
  readonly text = input<string | null | undefined>('');
  readonly query = input('');
  protected readonly parts = computed(() => highlight(this.text(), this.query()));
}
