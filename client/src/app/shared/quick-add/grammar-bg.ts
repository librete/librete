import { recurrenceBg } from './recurrence';
import {
  WORD_END as E,
  WORD_START as S,
  Scanner,
  addDays,
  addMonths,
  atTime,
  nextWeekday,
  startOfDay,
  validDate,
} from './scanner';
import { DateMatch, Grammar } from './types';

/**
 * Bulgarian dates and times for quick add (chrono-node has no Bulgarian): днес/утре/
 * вдругиден, weekdays ("в понеделник", "следващия петък"), "на 5 май", "5.05", "в 15",
 * "в 15:30", "в 3 следобед", "след 2 часа", "след 3 дни", "от 15 до 17", "до петък" (due).
 */

export const NUMBER_WORDS: Record<string, number> = {
  един: 1,
  една: 1,
  едно: 1,
  два: 2,
  две: 2,
  три: 3,
  четири: 4,
  пет: 5,
  шест: 6,
  седем: 7,
  осем: 8,
  девет: 9,
  десет: 10,
  половин: 0.5,
};
const NUMBER = `\\d+|${Object.keys(NUMBER_WORDS).join('|')}`;

/** Weekday names, index = JavaScript day (0 = Sunday). */
export const WEEKDAYS_BG = [
  'неделя',
  'понеделник',
  'вторник',
  'сряда',
  'четвъртък',
  'петък',
  'събота',
];
const WEEKDAY = WEEKDAYS_BG.join('|');

const MONTHS: [string, number][] = [
  ['януари', 1],
  ['февруари', 2],
  ['март', 3],
  ['април', 4],
  ['май', 5],
  ['юни', 6],
  ['юли', 7],
  ['август', 8],
  ['септември', 9],
  ['октомври', 10],
  ['ноември', 11],
  ['декември', 12],
  ['десември', 12], // a common misspelling
  ['яну', 1],
  ['фев', 2],
  ['мар', 3],
  ['апр', 4],
  ['авг', 8],
  ['сеп', 9],
  ['окт', 10],
  ['ное', 11],
  ['дек', 12],
];
const MONTH = MONTHS.map(([name]) => name).join('|');

/** Parts of the day that qualify an hour ("в 3 следобед") or stand for one ("сутринта"). */
const PARTS =
  'сутринта|заранта|на обяд|по обяд|на обед|по обед|следобед|следобяд|вечерта|през нощта';
const HOURS = '(?:\\s*(?:ч\\.?|часа))?';
/** h, optional :mm or .mm */
const TIME = '(\\d{1,2})(?:[:.](\\d{2}))?';

type Part = 'morning' | 'noon' | 'afternoon' | 'evening' | 'night';

function partOf(word: string | undefined): Part | null {
  if (!word) return null;
  const w = word.toLocaleLowerCase('bg');
  if (/сутрин|заран/.test(w)) return 'morning';
  if (/об[яе]д/.test(w)) return 'noon';
  if (/следоб/.test(w)) return 'afternoon';
  if (/вечер/.test(w)) return 'evening';
  return 'night';
}

/** Default hour of a part of the day without a number ("утре сутринта"). */
const PART_HOURS: Record<Part, number> = {
  morning: 9,
  noon: 12,
  afternoon: 15,
  evening: 19,
  night: 22,
};

/** Applies "следобед"/"вечерта"/... to a 12-hour clock hour. */
function withPart(hour: number, part: Part | null): number {
  switch (part) {
    case 'morning':
    case 'night':
      return hour === 12 ? 0 : hour;
    case 'noon':
      return hour < 6 ? hour + 12 : hour;
    case 'afternoon':
    case 'evening':
      return hour < 12 ? hour + 12 : hour;
    default:
      return hour;
  }
}

function number(word: string | undefined): number {
  if (!word) return 1;
  return /^\d+$/.test(word) ? Number(word) : (NUMBER_WORDS[word.toLocaleLowerCase('bg')] ?? 1);
}

function validTime(hour: number, minute: number): boolean {
  return hour >= 0 && hour <= 24 && minute >= 0 && minute < 60 && (hour < 24 || minute === 0);
}

function monthNumber(word: string): number {
  const w = word.toLocaleLowerCase('bg').replace('.', '');
  return MONTHS.find(([name]) => name === w)?.[1] ?? 0;
}

/** A date without a year: this year, or next year once it has passed. */
function forwardDate(now: Date, month: number, day: number, year?: number): Date | null {
  if (year !== undefined) return validDate(year < 100 ? 2000 + year : year, month, day);
  const date = validDate(now.getFullYear(), month, day);
  if (date && date < startOfDay(now)) return validDate(now.getFullYear() + 1, month, day);
  return date;
}

interface Clock {
  hour: number;
  minute: number;
}

const rx = (source: string) => new RegExp(source, 'giu');

const RELATIVE = rx(
  `${S}след\\s+(?:(${NUMBER})\\s+)?(минути|минута|мин\\.?|часове|часа|час|дни|дена|ден|седмици|седмица|месеца|месец|години|година)${E}`,
);
const RANGE_FROM_TO = rx(
  `${S}от\\s+${TIME}${HOURS}\\s+до\\s+${TIME}${HOURS}(?:\\s+(${PARTS}))?${E}`,
);
const RANGE_DASH = rx(
  `${S}(?:(?:в|във)\\s+)?(\\d{1,2})[:.](\\d{2})\\s*[-–]\\s*${TIME}${HOURS}${E}|${S}(?:(?:в|във)\\s+)?(\\d{1,2})\\s*[-–]\\s*(\\d{1,2})\\s*(?:ч\\.?|часа)${E}`,
);
const DATE_MONTH = rx(
  `${S}(?:(на|до|от|в|във|за)\\s+)?(\\d{1,2})(?:-?(?:ви|ри|ти|ми))?\\s+(${MONTH})\\.?(?:\\s+(\\d{4})(?:\\s*г\\.?)?)?${E}`,
);
/** "декември 15", but not "декември 15:00" or "декември 15 ч". */
const MONTH_DATE = rx(
  `${S}(?:(на|до|от|в|във|за)\\s+)?(${MONTH})\\.?\\s+(\\d{1,2})(?:-?(?:ви|ри|ти|ми))?(?:\\s+(\\d{4})(?:\\s*г\\.?)?)?${E}(?![:.]\\d|\\s*(?:ч|часа)${E})`,
);
const TIME_PREFIXED = rx(
  `${S}(в|във|около|към|от|до)\\s+(?:около\\s+)?${TIME}${HOURS}(?:\\s+(${PARTS}))?${E}`,
);
const DATE_NUMERIC = rx(
  `${S}(?:(на|до|от|за)\\s+)?(\\d{1,2})[./](\\d{1,2})(?:[./](\\d{4}|\\d{2}))?(?:\\s*г\\.|\\.(?=\\s|$))?(?![\\p{L}\\p{N}:/])(?!\\.\\d)(?!\\s*ч)`,
);
const WEEKDAY_RX = rx(
  `${S}(?:(в|във|до|от|за)\\s+)?(?:(този|тази|това|идния|идната|следващия|следващата|следващ|следваща|другия|другата)\\s+)?(${WEEKDAY})${E}`,
);
const RELATIVE_DAY = rx(`${S}(?:(до|за)\\s+)?(днес|утре|вдругиден|други\\s+ден|довечера)${E}`);
const PERIOD = rx(
  `${S}(?:(до|за|в|през)\\s+)?(?:(?:края\\s+на\\s+(седмицата|месеца))|(?:(следващата|другата|идната)\\s+седмица)|(?:(следващия|другия|идния)\\s+месец)|(?:(?:(този|следващия|другия)\\s+)?уикенд(?:а)?))${E}`,
);
const TIME_BARE = rx(
  `${S}(?:(до|от)\\s+)?(\\d{1,2}):(\\d{2})${HOURS}(?:\\s+(${PARTS}))?${E}|${S}(?:(до|от)\\s+)?(\\d{1,2})(?:\\.(\\d{2}))?\\s*(?:ч\\.?|часа)(?:\\s+(${PARTS}))?${E}`,
);
const PART_ALONE = rx(`${S}(?:(?:в|през)\\s+)?(${PARTS}|полунощ|тази\\s+вечер)${E}`);

export function datesBg(text: string, now: Date, yearly = false): DateMatch | null {
  const scan = new Scanner(text);
  const today = startOfDay(now);

  // "след 2 часа" (an instant) / "след 3 дни" (a day).
  let day: Date | null = null;
  let due = false;
  const relative = scan.take(RELATIVE);
  if (relative) {
    const count = number(relative[1]);
    const unit = relative[2].toLocaleLowerCase('bg');
    if (unit.startsWith('мин') || unit.startsWith('час')) {
      const minutes = unit.startsWith('мин') ? count : count * 60;
      return {
        spans: scan.spans,
        start: new Date(now.getTime() + minutes * 60_000),
        end: null,
        hasTime: true,
        hasDay: true,
        due: false,
      };
    }
    if (unit.startsWith('д')) day = addDays(today, count);
    else if (unit.startsWith('седм')) day = addDays(today, count * 7);
    else if (unit.startsWith('мес')) day = addMonths(today, count);
    else day = addMonths(today, count * 12);
  }

  // Ranges: "от 15 до 17", "15:00-17:00", "15-17ч".
  let start: Clock | null = null;
  let end: Clock | null = null;
  let part: Part | null = null;
  const range =
    scan.take(RANGE_FROM_TO, (m) =>
      validRange(Number(m[1]), Number(m[2] ?? 0), Number(m[3]), Number(m[4] ?? 0)),
    ) ?? null;
  if (range) {
    part = partOf(range[5]);
    start = { hour: withPart(Number(range[1]), part), minute: Number(range[2] ?? 0) };
    end = { hour: withPart(Number(range[3]), part), minute: Number(range[4] ?? 0) };
  } else {
    const dash = scan.take(RANGE_DASH, (m) =>
      m[1] !== undefined
        ? validRange(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 0))
        : validRange(Number(m[5]), 0, Number(m[6]), 0),
    );
    if (dash) {
      start =
        dash[1] !== undefined
          ? { hour: Number(dash[1]), minute: Number(dash[2]) }
          : { hour: Number(dash[5]), minute: 0 };
      end =
        dash[1] !== undefined
          ? { hour: Number(dash[3]), minute: Number(dash[4] ?? 0) }
          : { hour: Number(dash[6]), minute: 0 };
    }
  }

  // Days: "на 5 май", "в 15" (before "5.05", so that "в 10.30" is a time), "5.05", weekdays,
  // "утре", "следващата седмица".
  if (!day) {
    const date = scan.take(DATE_MONTH, (m) =>
      Boolean(forwardDate(now, monthNumber(m[3]), Number(m[2]), m[4] ? Number(m[4]) : undefined)),
    );
    if (date) {
      day = forwardDate(
        now,
        monthNumber(date[3]),
        Number(date[2]),
        date[4] ? Number(date[4]) : undefined,
      );
      due = isDue(date[1]);
    }
  }
  if (!day) {
    const resolve = (m: RegExpExecArray) =>
      forwardDate(now, monthNumber(m[2]), Number(m[3]), m[4] ? Number(m[4]) : undefined);
    // "май" also means "maybe" ("май 5 души"), so it needs a repetition.
    const date = scan.take(
      MONTH_DATE,
      (m) => (yearly || monthNumber(m[2]) !== 5) && Boolean(resolve(m)),
    );
    if (date) {
      day = resolve(date);
      due = isDue(date[1]);
    }
  }

  const prefixed: { clock: Clock; until: boolean }[] = [];
  let sameDayAsToday = false;
  if (!start) {
    let match: RegExpExecArray | null;
    while (
      (match = scan.take(
        TIME_PREFIXED,
        (m) => validTime(Number(m[2]), Number(m[3] ?? 0)) && prefixedTime(m, scan.text),
      ))
    ) {
      const matchPart = partOf(match[4]);
      part ??= matchPart;
      prefixed.push({
        clock: { hour: withPart(Number(match[2]), matchPart), minute: Number(match[3] ?? 0) },
        until: /^до$/i.test(match[1]),
      });
    }
  }

  if (!day) {
    const date = scan.take(DATE_NUMERIC, (m) =>
      Boolean(forwardDate(now, Number(m[3]), Number(m[2]), m[4] ? Number(m[4]) : undefined)),
    );
    if (date) {
      day = forwardDate(
        now,
        Number(date[3]),
        Number(date[2]),
        date[4] ? Number(date[4]) : undefined,
      );
      due = isDue(date[1]);
    }
  }

  if (!day) {
    const weekday = scan.take(WEEKDAY_RX);
    if (weekday) {
      const index = WEEKDAYS_BG.indexOf(weekday[3].toLocaleLowerCase('bg'));
      day = nextWeekday(today, index);
      const modifier = weekday[2]?.toLocaleLowerCase('bg') ?? '';
      // Today's weekday without "този" means next week, unless a later time today is given.
      sameDayAsToday = !modifier && day.getTime() === today.getTime();
      if (/^(следващ|друг)/.test(modifier)) {
        // The day in the next calendar week (weeks start on Monday).
        const mondayNextWeek = addDays(today, 7 - ((today.getDay() + 6) % 7));
        day = nextWeekday(mondayNextWeek, index);
      }
      due = isDue(weekday[1]);
    }
  }

  if (!day) {
    const relativeDay = scan.take(RELATIVE_DAY);
    if (relativeDay) {
      const word = relativeDay[2].toLocaleLowerCase('bg');
      day =
        word === 'днес' || word === 'довечера' ? today : addDays(today, word === 'утре' ? 1 : 2);
      if (word === 'довечера') part ??= 'evening';
      due = isDue(relativeDay[1]);
    }
  }

  if (!day) {
    const period = scan.take(PERIOD);
    if (period) {
      due = isDue(period[1]);
      if (period[2]) {
        day = /седм/.test(period[2])
          ? nextWeekday(today, 0)
          : new Date(today.getFullYear(), today.getMonth() + 1, 0);
      } else if (period[3]) {
        day = addDays(today, 7 - ((today.getDay() + 6) % 7));
      } else if (period[4]) {
        day = new Date(today.getFullYear(), today.getMonth() + 1, 1);
      } else {
        day = nextWeekday(today, 6);
        if (/^(следващ|друг)/i.test(period[5] ?? '')) {
          day = addDays(day, 7);
        }
      }
    }
  }

  // Times without "в": "15:30", "15ч", "до 17:00".
  if (!start) {
    let match: RegExpExecArray | null;
    while (
      (match = scan.take(TIME_BARE, (m) =>
        m[2] !== undefined
          ? validTime(Number(m[2]), Number(m[3]))
          : validTime(Number(m[6]), Number(m[7] ?? 0)),
      ))
    ) {
      const colon = match[2] !== undefined;
      const matchPart = partOf(colon ? match[4] : match[8]);
      part ??= matchPart;
      prefixed.push({
        clock: {
          hour: withPart(Number(colon ? match[2] : match[6]), matchPart),
          minute: Number((colon ? match[3] : match[7]) ?? 0),
        },
        until: /^до$/i.test((colon ? match[1] : match[5]) ?? ''),
      });
    }
  }

  let midnight = false;
  const alone = scan.take(PART_ALONE);
  if (alone) {
    const word = alone[1].toLocaleLowerCase('bg');
    if (word === 'полунощ') midnight = true;
    else part ??= partOf(word);
  }

  if (!start) {
    const from = prefixed.find((time) => !time.until);
    const until = prefixed.find((time) => time.until);
    if (from) {
      start = from.clock;
      end = until?.clock ?? null;
    } else if (until) {
      start = until.clock;
      due = true;
    }
  }
  if (!start && midnight) start = { hour: 24, minute: 0 };
  if (!start && part) start = { hour: PART_HOURS[part], minute: 0 };

  if (!day && !start) return null;
  let base = day ?? today;
  if (sameDayAsToday && (!start || atTime(base, start.hour, start.minute) <= now)) {
    base = addDays(base, 7);
  }
  const startDate = start ? atTime(base, start.hour, start.minute) : base;
  let endDate = end ? atTime(base, end.hour, end.minute) : null;
  if (endDate && endDate <= startDate) endDate = addHoursKeepingDay(endDate, startDate);
  return {
    spans: scan.spans,
    start: startDate,
    end: endDate,
    hasTime: start !== null,
    hasDay: day !== null,
    due,
  };
}

/** An end time before the start ("22:00-01:00") ends on the next day. */
function addHoursKeepingDay(end: Date, start: Date): Date {
  let result = end;
  while (result <= start) result = atTime(addDays(result, 1), end.getHours(), end.getMinutes());
  return result;
}

/**
 * "в 10.30" is a time, but "до 5.05" is a date and "до 2 души" or "от 5 лева" are not
 * times: after "от"/"до" a time needs a colon, "ч"/"часа" or a part of the day.
 */
function prefixedTime(match: RegExpExecArray, text: string): boolean {
  if (!/^(от|до)$/i.test(match[1])) return true;
  const hours = /ч/i.test(match[0].replace(match[1], ''));
  if (match[3] !== undefined) return /:/.test(match[0]) || hours;
  return (
    hours || Boolean(match[4]) || !/^\s*\p{L}/u.test(text.slice(match.index + match[0].length))
  );
}

function validRange(h1: number, m1: number, h2: number, m2: number): boolean {
  return validTime(h1, m1) && validTime(h2, m2);
}

function isDue(preposition: string | undefined): boolean {
  return preposition?.toLocaleLowerCase('bg') === 'до';
}

export const BULGARIAN: Grammar = { dates: datesBg, recurrence: recurrenceBg };
