import { GB, ParsedResult } from 'chrono-node/en';

import { recurrenceEn } from './recurrence';
import { DateMatch, Grammar, Span } from './types';

/** Words that make a date a due date ("by Friday"). */
const DUE_BEFORE = /(?:^|\s)(by|until|till|due(?:\s+(?:on|by))?|before)\s+$/i;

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

function hasDay(result: ParsedResult): boolean {
  return (
    result.start.isCertain('day') ||
    result.start.isCertain('weekday') ||
    result.start.isCertain('month')
  );
}

/** English dates and times through chrono-node (British day/month order). */
export function datesEn(text: string, now: Date): DateMatch | null {
  // "Movie night tomorrow": chrono would read "night tomorrow" as tonight.
  const results = GB.parse(
    text.replace(NOUN_NIGHT, (word) => ' '.repeat(word.length)),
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
  const before = DUE_BEFORE.exec(text.slice(0, spans[0][0]));
  if (before) spans[0] = [spans[0][0] - before[0].trimStart().length, spans[0][1]];
  const end = first.end && first.start.isCertain('hour') ? first.end.date() : null;
  return { spans, start, end, hasTime: time, hasDay: day, due: Boolean(before) };
}

export const ENGLISH: Grammar = { dates: datesEn, recurrence: recurrenceEn };
