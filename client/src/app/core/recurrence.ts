import { RRule } from 'rrule';

/**
 * Expansion of repeating events and tasks on the device, matching the API
 * (root AGENTS.md, `contracts/rrule_vectors.json`):
 * - DTSTART is the item's start in the author's time zone; occurrences keep that local
 *   wall-clock time across DST changes;
 * - a local time that does not exist (spring forward) uses the offset from before the
 *   change, an ambiguous one (fall back) the first of the two;
 * - DTSTART counts only if it matches the rule; UNTIL is an instant and inclusive.
 *
 * rrule runs on "floating" times: local wall-clock times stored as if they were UTC, so its
 * arithmetic never sees a DST change. They are converted to real instants afterwards.
 */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let result = formatters.get(timeZone);
  if (!result) {
    result = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, result);
  }
  return result;
}

/** The local wall-clock time of `instant` in `timeZone`, as a floating time (ms). */
export function toFloating(instant: number, timeZone: string): number {
  const parts: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(new Date(instant))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return Date.UTC(
    parts['year'],
    parts['month'] - 1,
    parts['day'],
    parts['hour'],
    parts['minute'],
    parts['second'],
  );
}

/** The time zone's offset from UTC at `instant` (ms, east positive). */
function offsetAt(instant: number, timeZone: string): number {
  const whole = Math.floor(instant / 1000) * 1000;
  return toFloating(whole, timeZone) - whole;
}

/** The instant of a floating (local wall-clock) time in `timeZone`. */
export function fromFloating(floating: number, timeZone: string): number {
  const before = offsetAt(floating - DAY / 2, timeZone);
  const after = offsetAt(floating + DAY / 2, timeZone);
  const valid = [floating - before, floating - after].filter(
    (instant) => toFloating(instant, timeZone) === floating,
  );
  if (valid.length) return Math.min(...valid);
  // Skipped by a change to summer time: use the offset from before the change.
  return floating - before;
}

interface ParsedRule {
  rule: RRule;
  /** UNTIL as an instant (ms), applied after conversion. */
  until: number | null;
}

const UNTIL = /(^|;)UNTIL=(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z(?=;|$)/i;

function parse(rule: string, start: string, timeZone: string): ParsedRule | null {
  let body = rule.trim().replace(/^RRULE:/i, '');
  let until: number | null = null;
  const match = UNTIL.exec(body);
  if (match) {
    const [, , y, mo, d, h, mi, s] = match.map(Number);
    until = Date.UTC(y, mo - 1, d, h, mi, s);
    body = body.replace(UNTIL, '').replace(/^;|;$/g, '');
  }
  try {
    const options = RRule.parseString(body);
    options.dtstart = new Date(toFloating(Date.parse(start), timeZone));
    options.tzid = null;
    return { rule: new RRule(options), until };
  } catch {
    return null;
  }
}

/** Whether the text is a rule the app can expand. */
export function isValidRule(rule: string): boolean {
  return parse(rule, '2030-01-01T00:00:00Z', 'UTC') !== null;
}

/**
 * Starts (ISO, UTC, whole seconds) of occurrences of a rule with DTSTART `start` that begin
 * within [from, to] (instants, inclusive).
 */
export function startsBetween(
  rule: string,
  start: string,
  timeZone: string,
  from: number,
  to: number,
): string[] {
  const parsed = parse(rule, start, timeZone);
  if (!parsed) return [];
  const last = parsed.until === null ? to : Math.min(to, parsed.until);
  if (last < from) return [];
  // A floating time differs from its instant by at most ~14 hours.
  const floatingFrom = new Date(from - DAY);
  const floatingTo = new Date(last + DAY);
  const result: string[] = [];
  for (const date of parsed.rule.between(floatingFrom, floatingTo, true)) {
    const instant = fromFloating(date.getTime(), timeZone);
    if (instant >= from && instant <= last) result.push(isoSeconds(instant));
  }
  return result;
}

/** The first occurrence start strictly after `after`, or null when the rule has ended. */
export function nextStart(
  rule: string,
  start: string,
  timeZone: string,
  after: string,
): string | null {
  const parsed = parse(rule, start, timeZone);
  if (!parsed) return null;
  const afterInstant = Date.parse(after);
  let floating = new Date(toFloating(afterInstant, timeZone) - DAY);
  // Step past starts that are not later than `after` (at most a day's worth).
  for (let i = 0; i < 1000; i++) {
    const next = parsed.rule.after(floating, false);
    if (!next) return null;
    const instant = fromFloating(next.getTime(), timeZone);
    if (parsed.until !== null && instant > parsed.until) return null;
    if (instant > afterInstant) return isoSeconds(instant);
    floating = next;
  }
  return null;
}

/** `YYYY-MM-DDTHH:MM:SSZ`, the API's format for occurrence starts and exdates. */
export function isoSeconds(instant: number | string): string {
  const ms = typeof instant === 'string' ? Date.parse(instant) : instant;
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z');
}

export interface Occurrence {
  /** Original start of the occurrence (ISO, whole seconds). */
  originalStart: string;
  start: string;
  end: string;
}

/**
 * Occurrences of a series overlapping [from, to]: starting at or before `to` and ending at
 * or after `from`. Starts in `exdates` or `skip` (overridden occurrences) are left out.
 */
export function occurrences(
  series: { recurrence: string; start_date: string; end_date: string; exdates?: string[] },
  timeZone: string,
  from: number,
  to: number,
  skip: Iterable<string> = [],
): Occurrence[] {
  const duration = Date.parse(series.end_date) - Date.parse(series.start_date);
  const skipped = new Set([...(series.exdates ?? []), ...skip].map((value) => isoSeconds(value)));
  return startsBetween(series.recurrence, series.start_date, timeZone, from - duration, to)
    .filter((start) => !skipped.has(start))
    .map((start) => ({
      originalStart: start,
      start,
      end: isoSeconds(Date.parse(start) + duration),
    }));
}
