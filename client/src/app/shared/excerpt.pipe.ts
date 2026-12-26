import { Pipe, PipeTransform } from '@angular/core';

const MAX_LENGTH = 140;

/**
 * A Markdown text as one line of plain text. Only the common marks are removed (the real
 * renderer stays out of the lists' bundle), so the result must be shown with interpolation,
 * never as HTML.
 */
export function plainText(text: string): string {
  return text
    .replace(/^\s*(?:#{1,6}\s+|>\s?|```.*$)/gm, '')
    .replace(/^\s*[-*+]\s+(?:\[([ xX])\]\s+)?/gm, (_, box?: string) =>
      box === undefined ? '• ' : box === ' ' ? '☐ ' : '☑ ',
    )
    .replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, '$1')
    .replace(/(\*\*|__|~~)(\S(?:.*?\S)?)\1/g, '$2')
    .replace(/\*(\S(?:.*?\S)?)\*/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The beginning of a Markdown text as one line of plain text, for list rows. */
export function excerpt(text: string, max = MAX_LENGTH): string {
  const plain = plainText(text.slice(0, max * 4));
  return plain.length > max ? `${plain.slice(0, max).trimEnd()}…` : plain;
}

@Pipe({ name: 'excerpt' })
export class ExcerptPipe implements PipeTransform {
  transform(text: string | null | undefined): string {
    return excerpt(text ?? '');
  }
}
