import { Priority } from '../../core/models';

export type QuickKind = 'event' | 'task' | 'note';

/** A text span [from, to) of the input. */
export type Span = [number, number];

/** A date (and maybe time) understood in the input. */
export interface DateMatch {
  /** The parts of the input that were understood as the date. */
  spans: Span[];
  start: Date;
  /** End of a range ("15:00-17:00", "от 15 до 17"). */
  end: Date | null;
  /** A time of day was given (else only a day, and `start` is at midnight). */
  hasTime: boolean;
  /** A day was given (else only a time: today, or tomorrow once it has passed). */
  hasDay: boolean;
  /** Introduced by "by"/"until"/"до": a task's due date. */
  due: boolean;
}

/** A repetition ("every Monday", "всеки ден") as an RFC 5545 RRULE. */
export interface RecurrenceMatch {
  spans: Span[];
  /** E.g. `FREQ=WEEKLY;BYDAY=MO` (without the `RRULE:` prefix). */
  rrule: string;
  /** Days of the week (0 = Sunday) the rule falls on, to place the first occurrence. */
  weekdays: number[];
  /** Whether the rule falls on a day, for rules on a day of the month or of the year. */
  on?: (day: Date) => boolean;
  /** Introduced by "by"/"до" ("by the 5th of every month"): a task's due date. */
  due?: boolean;
}

/** The language-specific part of the quick add parser. */
export interface Grammar {
  /** Finds the date/time in `text` (other parts of the input are blanked out). */
  /** `yearly`: the input repeats every year, so "25.12" is a date rather than a number. */
  dates(text: string, now: Date, yearly?: boolean): DateMatch | null;
  recurrence(text: string): RecurrenceMatch | null;
}

/** What the quick add parser understood. */
export interface QuickAddResult {
  kind: QuickKind;
  /** Name of the new item. */
  title: string;
  /** Body of a note (notes only). */
  text: string;
  /** Event start, or task start when the date was not a due date. */
  start: Date | null;
  /** Event end, or task due date. */
  end: Date | null;
  /** A time of day was given (else a default time is used). */
  hasTime: boolean;
  /** The text had a date, time or repetition (which the user can remove). */
  dateFound?: boolean;
  /** Matched category (`#name`), or null. */
  category: { id: number; name: string } | null;
  /** `#name` that matches no category: kept in the title, shown as a warning. */
  unknownCategory: string | null;
  location: string;
  priority: Priority;
  /** RRULE of a repetition ("every Monday"); saved only when the API supports it. */
  recurrence: string | null;
}
