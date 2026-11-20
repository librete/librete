import { WORD_END as E, WORD_START as S, Scanner } from './scanner';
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
const EN_NUMBERS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6 };

function enDays(text: string): number[] {
  return [...text.matchAll(new RegExp(`${S}(${EN_DAY})${E}`, 'giu'))].map(
    ([word]) => EN_DAYS.find(([pattern]) => pattern.test(word))![1],
  );
}

const EN_EVERY = new RegExp(
  `${S}(?:every|each)\\s+(?:(other)\\s+|(\\d+|two|three|four|five|six)\\s+)?(days?|weeks?|months?|years?|weekdays?|workdays?|weekends?|(?:${EN_DAY})(?:\\s*(?:,|and|&)\\s*(?:${EN_DAY}))*)${E}`,
  'giu',
);
const EN_ADVERB = new RegExp(
  `${S}(daily|weekly|fortnightly|biweekly|monthly|yearly|annually)${E}`,
  'giu',
);

/** "every Monday", "every other week", "every 3 days", "every weekday", "monthly". */
export function recurrenceEn(text: string): RecurrenceMatch | null {
  const scan = new Scanner(text);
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
    if (/^months?$/.test(unit)) return result(scan, 'MONTHLY', interval);
    if (/^years?$/.test(unit)) return result(scan, 'YEARLY', interval);
    if (/^(weekday|workday)/.test(unit)) return result(scan, 'WEEKLY', 1, WORKDAYS);
    if (/^weekend/.test(unit)) return result(scan, 'WEEKLY', interval, WEEKEND);
    return result(scan, 'WEEKLY', interval, enDays(unit));
  }
  const adverb = scan.take(EN_ADVERB);
  if (adverb) {
    const word = adverb[1].toLowerCase();
    if (word === 'daily') return result(scan, 'DAILY');
    if (word === 'weekly') return result(scan, 'WEEKLY');
    if (word === 'fortnightly' || word === 'biweekly') return result(scan, 'WEEKLY', 2);
    if (word === 'monthly') return result(scan, 'MONTHLY');
    return result(scan, 'YEARLY');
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
  `${S}(?:всеки|всяка|всяко|всички)\\s+(?:(\\d+|${Object.keys(BG_NUMBERS).join('|')})\\s+)?(дни|дена|ден|седмици|седмица|месеца|месец|години|година|делничен\\s+ден|работен\\s+ден|делник|делници|уикенд|(?:${BG_DAY})(?:\\s*(?:,|и)\\s*(?:${BG_DAY}))*)${E}`,
  'giu',
);
const BG_ADVERB = new RegExp(
  `${S}(ежедневно|всекидневно|ежеседмично|ежемесечно|ежегодно|през\\s+ден)${E}`,
  'giu',
);

/** "всеки понеделник", "всяка втора седмица", "всеки 3 дни", "всеки делничен ден", "ежемесечно". */
export function recurrenceBg(text: string): RecurrenceMatch | null {
  const scan = new Scanner(text);
  const every = scan.take(BG_EVERY);
  if (every) {
    const interval = every[1]
      ? (BG_NUMBERS[every[1].toLocaleLowerCase('bg')] ?? Number(every[1]))
      : 1;
    const unit = every[2].toLocaleLowerCase('bg');
    if (/^(делни|работен)/.test(unit)) return result(scan, 'WEEKLY', 1, WORKDAYS);
    if (/^(ден|дни|дена)$/.test(unit)) return result(scan, 'DAILY', interval);
    if (/^седмиц/.test(unit)) return result(scan, 'WEEKLY', interval);
    if (/^месец/.test(unit)) return result(scan, 'MONTHLY', interval);
    if (/^годин/.test(unit)) return result(scan, 'YEARLY', interval);
    if (/^уикенд/.test(unit)) return result(scan, 'WEEKLY', interval, WEEKEND);
    return result(scan, 'WEEKLY', interval, bgDays(unit));
  }
  const adverb = scan.take(BG_ADVERB);
  if (adverb) {
    const word = adverb[1].toLocaleLowerCase('bg');
    if (word.startsWith('през')) return result(scan, 'DAILY', 2);
    if (/дневно$/.test(word)) return result(scan, 'DAILY');
    if (word === 'ежеседмично') return result(scan, 'WEEKLY');
    if (word === 'ежемесечно') return result(scan, 'MONTHLY');
    return result(scan, 'YEARLY');
  }
  return null;
}
