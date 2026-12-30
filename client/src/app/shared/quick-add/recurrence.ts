import { DAY_MONTH, WORD_END as E, WORD_START as S, Scanner, addDays } from './scanner';
import { RecurrenceMatch } from './types';

/** RFC 5545 day codes, index = JavaScript day (0 = Sunday). */
const CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const WORKDAYS = [1, 2, 3, 4, 5];
const WEEKEND = [6, 0];

type Freq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

/** Builds an RRULE; weekly rules list their days Monday first. */
export function rrule(freq: Freq, interval = 1, weekdays: number[] = []): string {
  const parts = [`FREQ=${freq}`];
  if (interval > 1) parts.push(`INTERVAL=${interval}`);
  if (weekdays.length) {
    const sorted = [...new Set(weekdays)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    parts.push(`BYDAY=${sorted.map((day) => CODES[day]).join(',')}`);
  }
  return parts.join(';');
}

function result(scan: Scanner, freq: Freq, interval = 1, weekdays: number[] = []) {
  return { spans: scan.spans, rrule: rrule(freq, interval, weekdays), weekdays };
}

/** A monthly rule on a day of the month; -1 is the last day. */
function onMonthday(scan: Scanner, interval: number, monthday: number, due: boolean) {
  return {
    ...result(scan, 'MONTHLY', interval),
    // The day itself comes from the first date; only "the last day" has to be in the rule.
    rrule: rrule('MONTHLY', interval) + (monthday === -1 ? ';BYMONTHDAY=-1' : ''),
    on: (day: Date) => (monthday === -1 ? isLastDay(day) : day.getDate() === monthday),
    due,
  };
}

/** A monthly rule on the first–fourth or last (-1) `weekday` of the month. */
function onNthWeekday(
  scan: Scanner,
  interval: number,
  position: number,
  weekday: number,
  due: boolean,
) {
  return {
    ...result(scan, 'MONTHLY', interval),
    rrule: `${rrule('MONTHLY', interval)};BYDAY=${CODES[weekday]};BYSETPOS=${position}`,
    on: (day: Date) =>
      day.getDay() === weekday &&
      (position === -1
        ? addDays(day, 7).getMonth() !== day.getMonth()
        : Math.ceil(day.getDate() / 7) === position),
    due,
  };
}

/** A yearly rule; the date grammars know the date, except for these two. */
function yearly(scan: Scanner, interval: number, leapDay: RegExp, month?: number): RecurrenceMatch {
  const match = result(scan, 'YEARLY', interval);
  // 29 February is no date in most years, so the first one has to be looked for.
  if (scan.take(leapDay)) {
    return { ...match, on: (day) => day.getMonth() === 1 && day.getDate() === 29 };
  }
  // "every December": its first day.
  if (month !== undefined) {
    return { ...match, on: (day) => day.getMonth() === month && day.getDate() === 1 };
  }
  return match;
}

const isLastDay = (day: Date) => addDays(day, 1).getDate() === 1;
const isMonthday = (text: string) => Number(text) >= 1 && Number(text) <= 31;
/** Next to a part that was taken out ("on the 15th of [every month]"). */
const GAP = '(?=\\s{4}|\\s*$)';

const EN_DAYS: [RegExp, number][] = [
  [/^sun/i, 0],
  [/^mon/i, 1],
  [/^tue/i, 2],
  [/^wed/i, 3],
  [/^thu/i, 4],
  [/^fri/i, 5],
  [/^sat/i, 6],
];
const EN_DAY =
  'monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues?|wed|thu(?:rs?)?|fri|sat|sun';
const EN_NUMBERS: Record<string, number> = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  second: 2,
  third: 3,
  fourth: 4,
};

function enDays(text: string): number[] {
  return [...text.matchAll(new RegExp(`${S}(${EN_DAY})${E}`, 'giu'))].map(
    ([word]) => EN_DAYS.find(([pattern]) => pattern.test(word))![1],
  );
}

const EN_EVERY = new RegExp(
  `${S}(?:once\\s+every|every|each|once\\s+an?)\\s+(?:(other)\\s+|(\\d+|two|three|four|five|six|second|third|fourth)(?:st|nd|rd|th)?\\s+)?(days?|weeks?|months?|quarters?|years?|weekdays?|workdays?|weekends?|(?:${EN_DAY})(?:\\s*(?:,|and|&)\\s*(?:${EN_DAY}))*)${E}`,
  'giu',
);
const EN_ADVERB = new RegExp(
  `${S}(daily|weekly|fortnightly|biweekly|monthly|quarterly|yearly|annually)${E}`,
  'giu',
);

export const EN_MONTH =
  'january|february|march|april|may|june|july|august|september|october|november|december|' +
  'jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec';
/** "every" before a day of the year; the date itself is left for the date grammar. */
const EN_EVERY_DATE = new RegExp(
  `${S}(?:every|each)\\s+(?=(?:the\\s+)?(?:\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${EN_MONTH})${E}|(?:${EN_MONTH})\\.?\\s+(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?${E}(?!:)|${DAY_MONTH}))`,
  'giu',
);

const EN_MONTHS = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];
const EN_EVERY_MONTH_NAME = new RegExp(`${S}(?:every|each)\\s+(${EN_MONTH})${E}`, 'giu');
const EN_LEAP_DAY = new RegExp(
  `${S}(?:on\\s+)?(?:the\\s+)?(?:29(?:th)?\\s+(?:of\\s+)?feb(?:ruary)?|feb(?:ruary)?\\s+(?:the\\s+)?29(?:th)?|29[./]0?2\\.?)${E}(?!\\.?\\d|\\s+\\d{4})`,
  'giu',
);
const EN_POSITIONS: Record<string, number> = {
  first: 1,
  '1st': 1,
  second: 2,
  '2nd': 2,
  third: 3,
  '3rd': 3,
  fourth: 4,
  '4th': 4,
  last: -1,
};
const EN_POSITION = Object.keys(EN_POSITIONS).join('|');
const EN_OF_MONTH = '\\s+of\\s+(?:the|each|every)\\s+month';
/** "every first Monday", "every third Monday of the month" (without it: every 3 weeks). */
const EN_EVERY_NTH = new RegExp(
  `${S}(?:every|each)\\s+(?:(${EN_POSITION})\\s+(${EN_DAY})${EN_OF_MONTH}|(first|1st|last)\\s+(${EN_DAY}))${E}`,
  'giu',
);
/** "every 15th", but not "every 15th of May" or "every 3rd day". */
const EN_EVERY_MONTHDAY = new RegExp(
  `${S}(?:every|each)\\s+(?:(\\d{1,2})(?:st|nd|rd|th)|(last\\s+day))${E}(?!\\s+(?:of\\s+)?(?:${EN_MONTH}|${EN_DAY}|days?|weeks?|months?|quarters?|years?|weekdays?|workdays?|weekends?)${E})(?:${EN_OF_MONTH})?`,
  'giu',
);
// The day next to "every month"/"monthly", which is blanked out by then.
const EN_ON_NTH = new RegExp(
  `${S}(?:(on|by)\\s+)?(?:the\\s+)?(${EN_POSITION})\\s+(${EN_DAY})${E}(?:\\s+of(?:\\s+the\\s+month)?${GAP})?`,
  'giu',
);
const EN_ON_LAST_DAY = new RegExp(
  `${S}(?:(on|at|by)\\s+)?(?:the\\s+)?(?:last\\s+day(?:\\s+of(?:\\s+the\\s+month)?${GAP})?|end\\s+of${GAP})`,
  'giu',
);
const EN_ON_MONTHDAY = new RegExp(
  `(?:${S}(on|by)\\s+(?:the\\s+)?|(?<=\\s{5})(?:the\\s+)?)(\\d{1,2})(?:st|nd|rd|th)${E}(?!\\s+(?:of\\s+)?(?:${EN_MONTH})${E})(?:\\s+of(?:\\s+the\\s+month)?${GAP})?` +
    `|${S}(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)\\s+of${GAP}`,
  'giu',
);

/** The day of a monthly rule: "on the 15th", "on the last day", "on the first Monday". */
function monthlyEn(scan: Scanner, interval = 1): RecurrenceMatch {
  const isDue = (word: string | undefined) => word?.toLowerCase() === 'by';
  const nth = scan.take(EN_ON_NTH);
  if (nth) {
    const position = EN_POSITIONS[nth[2].toLowerCase()];
    return onNthWeekday(scan, interval, position, enDays(nth[3])[0], isDue(nth[1]));
  }
  const last = scan.take(EN_ON_LAST_DAY);
  if (last) return onMonthday(scan, interval, -1, isDue(last[1]));
  const day = scan.take(EN_ON_MONTHDAY, (m) => isMonthday(m[2] ?? m[3]));
  if (day) return onMonthday(scan, interval, Number(day[2] ?? day[3]), isDue(day[1]));
  return result(scan, 'MONTHLY', interval);
}

/** "every Monday", "every other week", "every 3 days", "every weekday", "monthly", "every 25.12". */
export function recurrenceEn(text: string): RecurrenceMatch | null {
  const scan = new Scanner(text);
  const nth = scan.take(EN_EVERY_NTH);
  if (nth) {
    const position = EN_POSITIONS[(nth[1] ?? nth[3]).toLowerCase()];
    return onNthWeekday(scan, 1, position, enDays(nth[2] ?? nth[4])[0], false);
  }
  const monthday = scan.take(EN_EVERY_MONTHDAY, (m) => Boolean(m[2]) || isMonthday(m[1]));
  if (monthday) return onMonthday(scan, 1, monthday[2] ? -1 : Number(monthday[1]), false);
  const every = scan.take(EN_EVERY);
  if (every) {
    const interval = every[1]
      ? 2
      : every[2]
        ? (EN_NUMBERS[every[2].toLowerCase()] ?? Number(every[2]))
        : 1;
    const unit = every[3].toLowerCase();
    if (/^days?$/.test(unit)) return result(scan, 'DAILY', interval);
    if (/^weeks?$/.test(unit)) return result(scan, 'WEEKLY', interval);
    if (/^months?$/.test(unit)) return monthlyEn(scan, interval);
    if (/^quarters?$/.test(unit)) return monthlyEn(scan, interval * 3);
    if (/^years?$/.test(unit)) return yearly(scan, interval, EN_LEAP_DAY);
    if (/^(weekday|workday)/.test(unit)) return result(scan, 'WEEKLY', 1, WORKDAYS);
    if (/^weekend/.test(unit)) return result(scan, 'WEEKLY', interval, WEEKEND);
    return result(scan, 'WEEKLY', interval, enDays(unit));
  }
  if (scan.take(EN_EVERY_DATE)) return yearly(scan, 1, EN_LEAP_DAY);
  const month = scan.take(EN_EVERY_MONTH_NAME);
  if (month) {
    return yearly(scan, 1, EN_LEAP_DAY, EN_MONTHS.indexOf(month[1].slice(0, 3).toLowerCase()));
  }
  const adverb = scan.take(EN_ADVERB);
  if (adverb) {
    const word = adverb[1].toLowerCase();
    if (word === 'daily') return result(scan, 'DAILY');
    if (word === 'weekly') return result(scan, 'WEEKLY');
    if (word === 'fortnightly' || word === 'biweekly') return result(scan, 'WEEKLY', 2);
    if (word === 'monthly') return monthlyEn(scan);
    if (word === 'quarterly') return monthlyEn(scan, 3);
    return yearly(scan, 1, EN_LEAP_DAY);
  }
  return null;
}

const BG_DAYS = ['недел', 'понеделник', 'вторник', 'сряд', 'четвъртък', 'петък', 'събот'];
const BG_DAY =
  'понеделник|вторник|сряда|четвъртък|петък|събота|неделя|понеделници|вторници|сряди|четвъртъци|петъци|съботи|недели';
const BG_NUMBERS: Record<string, number> = {
  два: 2,
  две: 2,
  три: 3,
  четири: 4,
  пет: 5,
  шест: 6,
  втори: 2,
  втора: 2,
  второ: 2,
  трети: 3,
  трета: 3,
  трето: 3,
};

function bgDays(text: string): number[] {
  return [...text.matchAll(new RegExp(`${S}(${BG_DAY})${E}`, 'giu'))].map(([word]) =>
    BG_DAYS.findIndex((stem) => word.toLocaleLowerCase('bg').startsWith(stem)),
  );
}

const BG_EVERY = new RegExp(
  `${S}(?:всеки|всяка|всяко|всички)\\s+(?:(\\d+|${Object.keys(BG_NUMBERS).join('|')})\\s+)?(дни|дена|ден|седмици|седмица|месеца|месец|тримесечия|тримесечие|години|година|делничен\\s+ден|работен\\s+ден|делник|делници|уикенд|(?:${BG_DAY})(?:\\s*(?:,|и)\\s*(?:${BG_DAY}))*)${E}`,
  'giu',
);
const BG_ADVERB = new RegExp(
  `${S}(ежедневно|всекидневно|ежеседмично|ежемесечно|ежегодно|през\\s+ден|веднъж\\s+(?:дневно|седмично|месечно|годишно))${E}`,
  'giu',
);

const BG_MONTH =
  'яну(?:ари)?|фев(?:руари)?|март?|апр(?:ил)?|май|юни|юли|авг(?:уст)?|сеп(?:тември)?|окт(?:омври)?|ное(?:мври)?|дек(?:ември)?|десември';
/** "всеки" before a day of the year; the date itself is left for the date grammar. */
const BG_EVERY_DATE = new RegExp(
  `${S}(?:на\\s+)?(?:всеки|всяка|всяко)\\s+(?=\\d{1,2}(?:-?(?:ви|ри|ти|ми))?\\s+(?:${BG_MONTH})${E}|(?:${BG_MONTH})\\.?\\s+\\d{1,2}(?:-?(?:ви|ри|ти|ми))?${E}(?!:)|${DAY_MONTH})`,
  'giu',
);

const BG_MONTHS = [
  'яну',
  'фев',
  'мар',
  'апр',
  'май',
  'юни',
  'юли',
  'авг',
  'сеп',
  'окт',
  'ное',
  'дек',
];
const BG_EVERY_MONTH_NAME = new RegExp(`${S}(?:всеки|всяка)\\s+(${BG_MONTH})${E}`, 'giu');
const BG_LEAP_DAY = new RegExp(
  `${S}(?:на\\s+)?(?:29(?:-?ти)?\\s+фев(?:руари)?|фев(?:руари)?\\s+29(?:-?ти)?|29[./]0?2\\.?)${E}(?!\\.?\\d|\\s+\\d{4})`,
  'giu',
);
const BG_POSITIONS: [string, number][] = [
  ['първ', 1],
  ['втор', 2],
  ['трет', 3],
  ['четвърт', 4],
  ['послед', -1],
];
const BG_POSITION =
  '(?:първ|втор|трет|четвърт)(?:и|ия|ият|а|ата)|последен|последния|последният|последна|последната';
const BG_ORDINAL = '-?(?:во|ро|то|ви|ри|ти|ми|ия|ият)';
const BG_OF_MONTH = '\\s+(?:на|от)\\s+(?:всеки\\s+)?месеца?';
/** "всеки първи понеделник", "всеки трети понеделник от месеца" (without it: every 3 weeks). */
const BG_EVERY_NTH = new RegExp(
  `${S}(?:всеки|всяка)\\s+(?:(${BG_POSITION})\\s+(${BG_DAY})${BG_OF_MONTH}|(първи|първа|последен|последна)\\s+(${BG_DAY}))${E}`,
  'giu',
);
/** "всяко 15-то число", "всеки 15-ти", but not "всеки 15-ти май" or "всеки 2-ри ден". */
const BG_EVERY_MONTHDAY = new RegExp(
  `${S}(?:на\\s+)?(?:всеки|всяко)\\s+(?:(\\d{1,2})(?:(?:${BG_ORDINAL})?\\s+число|${BG_ORDINAL})|(последен\\s+ден))${E}(?!\\s+(?:${BG_MONTH}|${BG_DAY}|ден|дни|седмица|месец|тримесечие|година)${E})(?:${BG_OF_MONTH}${E})?`,
  'giu',
);
// The day next to "всеки месец"/"ежемесечно", which is blanked out by then.
const BG_OF_GAP = `(?:\\s+(?:на|от)(?:\\s+месеца)?${GAP})?`;
const BG_ON_NTH = new RegExp(
  `${S}(?:(в|във|на|до)\\s+)?(${BG_POSITION})\\s+(${BG_DAY})${E}${BG_OF_GAP}`,
  'giu',
);
const BG_ON_LAST_DAY = new RegExp(
  `${S}(?:(в|на|до)\\s+)?(?:(?:последния|последният|последен)\\s+ден${E}${BG_OF_GAP}|края\\s+на${GAP})`,
  'giu',
);
const BG_ON_MONTHDAY = new RegExp(
  `${S}(?:(?:(на|до)\\s+)?(\\d{1,2})(?:${BG_ORDINAL})?\\s+число|(на|до)\\s+(\\d{1,2})(?:${BG_ORDINAL}|${GAP}|(?=\\s+в\\s)))${E}(?!\\s+(?:${BG_MONTH})${E})${BG_OF_GAP}`,
  'giu',
);

/** The day of a monthly rule: "на 15-то число", "в последния ден", "в първия понеделник". */
function monthlyBg(scan: Scanner, interval = 1): RecurrenceMatch {
  const isDue = (word: string | undefined) => word?.toLocaleLowerCase('bg') === 'до';
  const nth = scan.take(BG_ON_NTH);
  if (nth)
    return onNthWeekday(scan, interval, bgPosition(nth[2]), bgDays(nth[3])[0], isDue(nth[1]));
  const last = scan.take(BG_ON_LAST_DAY);
  if (last) return onMonthday(scan, interval, -1, isDue(last[1]));
  const day = scan.take(BG_ON_MONTHDAY, (m) => isMonthday(m[2] ?? m[4]));
  if (day) return onMonthday(scan, interval, Number(day[2] ?? day[4]), isDue(day[1] ?? day[3]));
  return result(scan, 'MONTHLY', interval);
}

function bgPosition(word: string): number {
  const lower = word.toLocaleLowerCase('bg');
  return BG_POSITIONS.find(([stem]) => lower.startsWith(stem))![1];
}

/** "всеки понеделник", "всяка втора седмица", "всеки 3 дни", "всеки делничен ден", "ежемесечно", "всеки 25.12". */
export function recurrenceBg(text: string): RecurrenceMatch | null {
  const scan = new Scanner(text);
  const nth = scan.take(BG_EVERY_NTH);
  if (nth)
    return onNthWeekday(scan, 1, bgPosition(nth[1] ?? nth[3]), bgDays(nth[2] ?? nth[4])[0], false);
  const monthday = scan.take(BG_EVERY_MONTHDAY, (m) => Boolean(m[2]) || isMonthday(m[1]));
  if (monthday) return onMonthday(scan, 1, monthday[2] ? -1 : Number(monthday[1]), false);
  const every = scan.take(BG_EVERY);
  if (every) {
    const interval = every[1]
      ? (BG_NUMBERS[every[1].toLocaleLowerCase('bg')] ?? Number(every[1]))
      : 1;
    const unit = every[2].toLocaleLowerCase('bg');
    if (/^(делни|работен)/.test(unit)) return result(scan, 'WEEKLY', 1, WORKDAYS);
    if (/^(ден|дни|дена)$/.test(unit)) return result(scan, 'DAILY', interval);
    if (/^седмиц/.test(unit)) return result(scan, 'WEEKLY', interval);
    if (/^месец/.test(unit)) return monthlyBg(scan, interval);
    if (/^тримесеч/.test(unit)) return monthlyBg(scan, interval * 3);
    if (/^годин/.test(unit)) return yearly(scan, interval, BG_LEAP_DAY);
    if (/^уикенд/.test(unit)) return result(scan, 'WEEKLY', interval, WEEKEND);
    return result(scan, 'WEEKLY', interval, bgDays(unit));
  }
  if (scan.take(BG_EVERY_DATE)) return yearly(scan, 1, BG_LEAP_DAY);
  const month = scan.take(BG_EVERY_MONTH_NAME);
  if (month) {
    const stem = month[1].slice(0, 3).toLocaleLowerCase('bg').replace('дес', 'дек');
    return yearly(scan, 1, BG_LEAP_DAY, BG_MONTHS.indexOf(stem));
  }
  const adverb = scan.take(BG_ADVERB);
  if (adverb) {
    const word = adverb[1].toLocaleLowerCase('bg');
    if (word.startsWith('през')) return result(scan, 'DAILY', 2);
    if (/дневно$/.test(word)) return result(scan, 'DAILY');
    if (/седмично$/.test(word)) return result(scan, 'WEEKLY');
    if (/месечно$/.test(word)) return monthlyBg(scan);
    return yearly(scan, 1, BG_LEAP_DAY);
  }
  return null;
}
