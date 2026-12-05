import { Span } from './types';

/** Start and end of a word (letters and digits of any script; `\b` only knows ASCII). */
export const WORD_START = '(?<![\\p{L}\\p{N}])';
export const WORD_END = '(?![\\p{L}\\p{N}])';

/**
 * Finds patterns in a text one after another; every match is blanked out (replaced by
 * spaces of the same length), so later patterns cannot match the same words and spans keep
 * pointing into the original text.
 */
export class Scanner {
  readonly spans: Span[] = [];

  constructor(public text: string) {}

  /**
   * The first match of `pattern` (needs the `g` flag) that `accept` approves; blanks it out
   * and records its span.
   */
  take(pattern: RegExp, accept: (match: RegExpExecArray) => boolean = () => true) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(this.text))) {
      if (!match[0]) {
        pattern.lastIndex++;
        continue;
      }
      if (accept(match)) {
        const span: Span = [match.index, match.index + match[0].length];
        this.text =
          this.text.slice(0, span[0]) + ' '.repeat(match[0].length) + this.text.slice(span[1]);
        this.spans.push(span);
        return match;
      }
    }
    return null;
  }
}

/** A local date at midnight, `days` days after `date`'s day (DST-safe). */
export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** `months` months after `date`'s day, clamped to the end of a shorter month (31 Jan → 28 Feb). */
export function addMonths(date: Date, months: number): Date {
  const last = new Date(date.getFullYear(), date.getMonth() + months + 1, 0).getDate();
  return new Date(date.getFullYear(), date.getMonth() + months, Math.min(date.getDate(), last));
}

/** Midnight of `date`'s day. */
export function startOfDay(date: Date): Date {
  return addDays(date, 0);
}

/** The first day on or after `from` that falls on `weekday` (0 = Sunday). */
export function nextWeekday(from: Date, weekday: number): Date {
  return addDays(from, (weekday - from.getDay() + 7) % 7);
}

/** A valid local date (no 31 February), or null. */
export function validDate(year: number, month: number, day: number): Date | null {
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? date
    : null;
}

/** `day` at `hour:minute` local time; hour 24 is midnight at the end of the day. */
export function atTime(day: Date, hour: number, minute = 0): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute);
}
