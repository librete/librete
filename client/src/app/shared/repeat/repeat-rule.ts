import { fromFloating } from '../../core/recurrence';

/** RFC 5545 day codes, index = JavaScript day (0 = Sunday). */
export const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;
export type DayCode = (typeof DAY_CODES)[number];
export type Freq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
export const FREQS: Freq[] = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];

/** The parts of a rule the repeat editor understands. */
export interface RepeatSpec {
  freq: Freq;
  interval: number;
  /** Weekly: the days (Monday first). */
  weekdays: DayCode[];
  /** Monthly on the Nth weekday: position 1–4 or -1 (last) and the day; else null. */
  monthlyWeekday: { position: number; day: DayCode } | null;
  /** End: never, after `count` occurrences, or on the local date `until` (YYYY-MM-DD). */
  end: 'never' | 'count' | 'until';
  count: number;
  until: string;
}

const KNOWN = new Set(['FREQ', 'INTERVAL', 'BYDAY', 'BYSETPOS', 'COUNT', 'UNTIL']);

function partsOf(rule: string): Record<string, string> {
  return Object.fromEntries(
    rule
      .toUpperCase()
      .split(';')
      .filter(Boolean)
      .map((part) => part.split('=') as [string, string]),
  );
}

const mondayFirst = (a: DayCode, b: DayCode) =>
  ((DAY_CODES.indexOf(a) + 6) % 7) - ((DAY_CODES.indexOf(b) + 6) % 7);

/**
 * The rule as a RepeatSpec, or null when it uses parts the editor does not offer (it is then
 * kept unchanged and described as a custom rule). `timeZone` turns UNTIL into a local date.
 */
export function parseRule(rule: string, timeZone: string): RepeatSpec | null {
  const parts = partsOf(rule);
  const freq = parts['FREQ'] as Freq;
  if (!FREQS.includes(freq) || Object.keys(parts).some((key) => !KNOWN.has(key))) return null;
  const interval = Number(parts['INTERVAL'] ?? 1);
  if (!Number.isInteger(interval) || interval < 1) return null;
  const spec: RepeatSpec = {
    freq,
    interval,
    weekdays: [],
    monthlyWeekday: null,
    end: 'never',
    count: 10,
    until: '',
  };
  const days = parts['BYDAY']?.split(',') ?? [];
  if (freq === 'WEEKLY' && days.length) {
    if (parts['BYSETPOS'] || !days.every((d) => DAY_CODES.includes(d as DayCode))) return null;
    spec.weekdays = (days as DayCode[]).sort(mondayFirst);
  } else if (freq === 'MONTHLY' && days.length) {
    // BYDAY=FR;BYSETPOS=-1 or BYDAY=-1FR
    const match = /^([+-]?\d)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(days.length === 1 ? days[0] : '');
    const position = Number(match?.[1] ?? parts['BYSETPOS'] ?? NaN);
    if (!match || (match[1] && parts['BYSETPOS'])) return null;
    if (![1, 2, 3, 4, -1].includes(position)) return null;
    spec.monthlyWeekday = { position, day: match[2] as DayCode };
  } else if (days.length || parts['BYSETPOS']) {
    return null;
  }
  if (parts['COUNT']) {
    spec.end = 'count';
    spec.count = Number(parts['COUNT']);
  } else if (parts['UNTIL']) {
    const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(parts['UNTIL']);
    if (!match) return null;
    const [, y, mo, d, h, mi, s] = match.map(Number);
    spec.end = 'until';
    spec.until = localDate(Date.UTC(y, mo - 1, d, h, mi, s), timeZone);
  }
  return spec;
}

function localDate(instant: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(instant));
}

/** UNTIL for the end of a local date: 23:59:59 there, as `YYYYMMDDTHHMMSSZ`. */
export function untilOf(date: string, timeZone: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const instant = fromFloating(Date.UTC(y, m - 1, d, 23, 59, 59), timeZone);
  return new Date(instant).toISOString().replace(/[-:]/g, '').replace('.000', '');
}

/** The RRULE body for a spec. */
export function buildRule(spec: RepeatSpec, timeZone: string): string {
  const parts = [`FREQ=${spec.freq}`];
  if (spec.interval > 1) parts.push(`INTERVAL=${Math.floor(spec.interval)}`);
  if (spec.freq === 'WEEKLY' && spec.weekdays.length) {
    parts.push(`BYDAY=${[...new Set(spec.weekdays)].sort(mondayFirst).join(',')}`);
  }
  if (spec.freq === 'MONTHLY' && spec.monthlyWeekday) {
    parts.push(`BYDAY=${spec.monthlyWeekday.day}`, `BYSETPOS=${spec.monthlyWeekday.position}`);
  }
  if (spec.end === 'count' && spec.count >= 1) parts.push(`COUNT=${Math.floor(spec.count)}`);
  if (spec.end === 'until' && spec.until) parts.push(`UNTIL=${untilOf(spec.until, timeZone)}`);
  return parts.join(';');
}

/**
 * The rule as a plain interval, for tasks repeated from their completion: "every 2 weeks on
 * Monday" becomes "every 2 weeks". Null when it names days that would get lost (several
 * weekdays, or parts the editor doesn't know).
 */
export function intervalRule(rule: string, timeZone: string): string | null {
  const spec = parseRule(rule, timeZone);
  if (!spec || spec.weekdays.length > 1 || spec.monthlyWeekday) return null;
  return buildRule({ ...spec, weekdays: [] }, timeZone);
}

/** The position (1–4, or -1 for the last) of a date's weekday within its month. */
export function weekdayPosition(date: Date): number {
  const daysInMonth = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  if (date.getDate() + 7 > daysInMonth) return -1;
  return Math.ceil(date.getDate() / 7);
}

/** The ready-made rules offered for an item starting at `start` (a local date). */
export function presetRules(start: Date): string[] {
  const day = DAY_CODES[start.getDay()];
  const position = weekdayPosition(start);
  return [
    'FREQ=DAILY',
    'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
    `FREQ=WEEKLY;BYDAY=${day}`,
    'FREQ=MONTHLY',
    `FREQ=MONTHLY;BYDAY=${day};BYSETPOS=${position}`,
    'FREQ=YEARLY',
  ];
}

type Translate = (key: string, params?: object) => string;

function dayNames(codes: string[], locale: string, style: 'short' | 'long'): string {
  const format = new Intl.DateTimeFormat(locale, { weekday: style });
  // 1 January 2023 was a Sunday.
  return codes
    .map((code) => format.format(new Date(2023, 0, 1 + DAY_CODES.indexOf(code as DayCode))))
    .join(', ');
}

/**
 * A short human-readable summary ("Every 2 weeks on Mon, Wed", "Every month on the last
 * Friday, 5 times") using the `repeat.rule.*` translations.
 */
export function describeRule(
  rule: string,
  locale: string,
  translate: Translate,
  timeZone = 'UTC',
): string {
  // "The last day of the month" (from quick add) is no choice in the editor, but has a name.
  const known = rule.replace(/;BYMONTHDAY=-1(?=;|$)/i, '');
  const lastDay = known !== rule;
  const spec = parseRule(known, timeZone);
  if (!spec || (lastDay && (spec.freq !== 'MONTHLY' || spec.monthlyWeekday))) {
    return translate('repeat.rule.custom');
  }
  const key = spec.freq.toLowerCase();
  let text = translate(`repeat.rule.${key}`, { count: spec.interval });
  if (spec.weekdays.length) {
    const workdays = spec.weekdays.join(',') === 'MO,TU,WE,TH,FR';
    text =
      workdays && spec.interval === 1
        ? translate('repeat.rule.workdays')
        : translate('repeat.rule.onDays', {
            rule: text,
            days: dayNames(spec.weekdays, locale, 'short'),
          });
  }
  if (lastDay) text = translate('repeat.rule.onLastDay', { rule: text });
  if (spec.monthlyWeekday) {
    text = translate('repeat.rule.onWeekday', {
      rule: text,
      position: String(spec.monthlyWeekday.position),
      day: dayNames([spec.monthlyWeekday.day], locale, 'long'),
    });
  }
  if (spec.end === 'count') {
    text = translate('repeat.rule.times', { rule: text, count: spec.count });
  } else if (spec.end === 'until') {
    const [y, m, d] = spec.until.split('-').map(Number);
    const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
      new Date(y, m - 1, d),
    );
    text = translate('repeat.rule.until', { rule: text, date });
  }
  return text;
}
