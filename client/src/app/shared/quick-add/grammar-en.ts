import { GB, ParsedResult } from 'chrono-node/en';

import { EN_MONTH, recurrenceEn } from './recurrence';
import { DAY_MONTH, WORD_END, WORD_START } from './scanner';
import { DateMatch, Grammar, Span } from './types';

/** Words that make a date a due date ("by Friday"). */
const DUE_BEFORE = /(?:^|\s)(by|until|till|due(?:\s+(?:on|by))?|before)\s+$/i;
/** Words before a date that belong to it ("on the 15th of December"). */
const ON_THE = /(?<=^|\s)(?:on\s+the|on|the)\s+$/i;

/** Parts of the day without an hour. */
const PARTS: [RegExp, number][] = [
  [/\bmorning\b/i, 9],
  [/\bafternoon\b/i, 15],
  [/\b(?:evening|tonight)\b/i, 19],
  [/\bnight\b/i, 21],
];

/** "night" that is not a time ("Movie night", but not "tomorrow night", "at night"). */
const NOUN_NIGHT =
  /(?<!\b(?:at|tomorrow|this|next|last|on|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s+)\bnight\b/gi;

/** "December 15", "Dec 25th", "December 15-17", but not "December 15:00" or "1 December 10am". */
const MONTH_DAY = new RegExp(
  `(?<!\\d(?:st|nd|rd|th)?\\s+(?:of\\s+)?)${WORD_START}((?:${EN_MONTH})\\.?)(\\s+)` +
    `((?:0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?(?:\\s*[-–]\\s*\\d{1,2}(?:st|nd|rd|th)?)?)` +
    `${WORD_END}(?![:.]\\d|\\s*[-–]\\s*\\d|\\s*[ap]\\.?m\\b)`,
  'giu',
);
/** A blanked-out part after a month: chrono would drop the day before it ("25 Dec      "). */
const MONTH_GAP = new RegExp(`${WORD_START}((?:${EN_MONTH})\\.?)(\\s{3,})`, 'giu');
/** "on 25.12", "by 25.12": a date also without a repetition. */
const DOTTED_AFTER_WORD = new RegExp(
  `(?<=${WORD_START}(?:on|by|until|till|due|before)\\s+)${DAY_MONTH}`,
  'giu',
);
const DOTTED = new RegExp(`(?<!\\bat\\s+)${DAY_MONTH}`, 'giu');

/**
 * Rewrites dates chrono misreads, keeping the length so that positions still fit:
 * "December 15" (for chrono December 2015) as "15 December" and, after "on" or "by" and in
 * yearly repetitions, "25.12" as "25/12".
 */
function readable(text: string, yearly: boolean): string {
  const swapped = text
    .replace(MONTH_DAY, (_, month: string, space: string, day: string) => day + space + month)
    .replace(MONTH_GAP, (_, month: string, gap: string) => `${month} |${gap.slice(2)}`);
  return swapped.replace(
    yearly ? DOTTED : DOTTED_AFTER_WORD,
    (_, day: string, _separator: string, month: string) => `${day}/${month}`,
  );
}

function hasDay(result: ParsedResult): boolean {
  return (
    result.start.isCertain('day') ||
    result.start.isCertain('weekday') ||
    result.start.isCertain('month')
  );
}

/** English dates and times through chrono-node (British day/month order). */
export function datesEn(text: string, now: Date, yearly = false): DateMatch | null {
  // "Movie night tomorrow": chrono would read "night tomorrow" as tonight.
  const results = GB.parse(
    readable(text, yearly).replace(NOUN_NIGHT, (word) => ' '.repeat(word.length)),
    now,
    {
      forwardDate: true,
    },
  );
  if (!results.length) return null;
  // The most specific result ("Night shift tomorrow 02:30": not "Night").
  const certainty = (result: ParsedResult) =>
    (result.start.isCertain('hour') ? 2 : 0) + (hasDay(result) ? 1 : 0);
  const first = results.reduce((best, result) =>
    certainty(result) > certainty(best) ? result : best,
  );
  const used = [first];
  let start = first.start.date();
  let time = first.start.isCertain('hour');
  let day = hasDay(first);

  // "tomorrow lunch at 1pm": a day and a time in separate places.
  const other =
    time !== day
      ? results.find(
          (result) =>
            result !== first &&
            (time
              ? hasDay(result) && !result.start.isCertain('hour')
              : result.start.isCertain('hour') && !hasDay(result)),
        )
      : undefined;
  if (other) {
    used.push(other);
    const dayOf = time ? other.start.date() : start;
    const timeOf = time ? start : other.start.date();
    start = new Date(
      dayOf.getFullYear(),
      dayOf.getMonth(),
      dayOf.getDate(),
      timeOf.getHours(),
      timeOf.getMinutes(),
    );
    time = true;
    day = true;
  }
  const part = PARTS.find(([pattern]) => used.some((result) => pattern.test(result.text)));
  if (!time && part) {
    // "tomorrow morning", "tonight": the same hours as in Bulgarian.
    start = new Date(start.getFullYear(), start.getMonth(), start.getDate(), part[1]);
    time = true;
  } else if (!time) {
    start = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  }

  const spans: Span[] = used.map((result) => [result.index, result.index + result.text.length]);
  used.forEach((result, i) => {
    if (!hasDay(result)) return;
    const [from, to] = spans[i];
    const words = ON_THE.exec(text.slice(0, from));
    // "25.12.": the last dot belongs to the date.
    const dot = /\d\.\d+$/.test(text.slice(from, to)) && /^\.(?=\s|$)/.test(text.slice(to));
    spans[i] = [from - (words?.[0].length ?? 0), to + (dot ? 1 : 0)];
  });
  const before = DUE_BEFORE.exec(text.slice(0, spans[0][0]));
  if (before) spans[0] = [spans[0][0] - before[0].trimStart().length, spans[0][1]];
  // The end of a range, on the day of the start even when the day was somewhere else.
  const range = used.find((result) => result.end && result.start.isCertain('hour'));
  const end = range
    ? new Date(start.getTime() + range.end!.date().getTime() - range.start.date().getTime())
    : null;
  return { spans, start, end, hasTime: time, hasDay: day, due: Boolean(before) };
}

export const ENGLISH: Grammar = { dates: datesEn, recurrence: recurrenceEn };
