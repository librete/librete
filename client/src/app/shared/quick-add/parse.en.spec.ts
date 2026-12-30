import { afterAll, describe, expect, it } from 'vitest';

import { parseQuickAdd } from './parse';
import { QuickAddResult } from './types';

// Times in the tests are local times in Sofia (DST: last Sunday of March and of October).
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env;
const previousTz = env?.['TZ'];
if (env) env['TZ'] = 'Europe/Sofia';
afterAll(() => {
  if (env) env['TZ'] = previousTz;
});

const CATEGORIES = [
  { id: 1, name: 'Personal' },
  { id: 2, name: 'Work' },
  { id: 3, name: 'Home Office' },
  { id: 4, name: 'Лични' },
];

/** Friday, 20 November 2026, 15:10. */
const NOW = new Date(2026, 10, 20, 15, 10);

const pad = (n: number) => String(n).padStart(2, '0');
const local = (date: Date | null) =>
  date &&
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}`;

interface Expected {
  kind: QuickAddResult['kind'];
  title: string;
  start?: string | null;
  end?: string | null;
  category?: string | null;
  unknownCategory?: string | null;
  location?: string;
  priority?: string;
  recurrence?: string | null;
}

function summary(result: QuickAddResult, expected: Expected) {
  const actual: Record<string, unknown> = {
    kind: result.kind,
    title: result.title,
    start: local(result.start),
    end: local(result.end),
    category: result.category?.name ?? null,
    unknownCategory: result.unknownCategory,
    location: result.location,
    priority: result.priority,
    recurrence: result.recurrence,
  };
  // Compare only what the row states (start/end default to "none").
  const wanted: Record<string, unknown> = { start: null, end: null, ...expected };
  return Object.fromEntries(Object.keys(wanted).map((key) => [key, actual[key]]));
}

function check(text: string, expected: Expected, now = NOW) {
  const result = parseQuickAdd(text, { language: 'en', now, categories: CATEGORIES });
  expect(summary(result, expected)).toEqual({ start: null, end: null, ...expected });
}

describe('parseQuickAdd (English)', () => {
  it('runs in the Sofia time zone', () => {
    expect(new Date(2026, 9, 24, 12).getTimezoneOffset()).toBe(-180);
    expect(new Date(2026, 9, 26, 12).getTimezoneOffset()).toBe(-120);
  });

  const rows: [string, Expected][] = [
    // Examples from the plan.
    [
      'Dentist tomorrow 15:00 @NDK #Personal',
      {
        kind: 'event',
        title: 'Dentist',
        start: '2026-11-21 15:00',
        end: '2026-11-21 16:00',
        category: 'Personal',
        location: 'NDK',
      },
    ],
    [
      'Buy paint by Friday !high',
      { kind: 'task', title: 'Buy paint', end: '2026-11-27 23:59', priority: 'high' },
    ],
    ['Note: book list…', { kind: 'note', title: 'book list…' }],
    // Type prefixes.
    [
      'note: Ideas for the trip #Personal',
      { kind: 'note', title: 'Ideas for the trip', category: 'Personal' },
    ],
    ['NOTE:tomorrow is another day', { kind: 'note', title: 'tomorrow is another day' }],
    ['task: call the bank', { kind: 'task', title: 'call the bank' }],
    [
      'Task: renew passport tomorrow',
      { kind: 'task', title: 'renew passport', start: '2026-11-21 09:00' },
    ],
    ['todo: tidy up', { kind: 'task', title: 'tidy up' }],
    [
      'Event: planning',
      { kind: 'event', title: 'planning', start: '2026-11-20 16:00', end: '2026-11-20 17:00' },
    ],
    // No date: a task.
    ['Call mom', { kind: 'task', title: 'Call mom' }],
    ['  Buy   milk  ', { kind: 'task', title: 'Buy milk' }],
    ['Lunch at', { kind: 'task', title: 'Lunch' }],
    // Times: one that has passed today means tomorrow.
    [
      'Call mom at 9',
      { kind: 'event', title: 'Call mom', start: '2026-11-21 09:00', end: '2026-11-21 10:00' },
    ],
    [
      'Standup 9:00',
      { kind: 'event', title: 'Standup', start: '2026-11-21 09:00', end: '2026-11-21 10:00' },
    ],
    [
      'Coffee at 16:30',
      { kind: 'event', title: 'Coffee', start: '2026-11-20 16:30', end: '2026-11-20 17:30' },
    ],
    [
      'Call Ana at 5pm',
      { kind: 'event', title: 'Call Ana', start: '2026-11-20 17:00', end: '2026-11-20 18:00' },
    ],
    [
      'Lunch at noon',
      { kind: 'event', title: 'Lunch', start: '2026-11-21 12:00', end: '2026-11-21 13:00' },
    ],
    [
      'Party at midnight',
      { kind: 'event', title: 'Party', start: '2026-11-21 00:00', end: '2026-11-21 01:00' },
    ],
    [
      'Deploy at 00:00',
      { kind: 'event', title: 'Deploy', start: '2026-11-21 00:00', end: '2026-11-21 01:00' },
    ],
    [
      'Deploy at 23:59',
      { kind: 'event', title: 'Deploy', start: '2026-11-20 23:59', end: '2026-11-21 00:59' },
    ],
    [
      'Check oven at 15:10',
      { kind: 'event', title: 'Check oven', start: '2026-11-20 15:10', end: '2026-11-20 16:10' },
    ],
    // Days and dates.
    [
      'Dentist tomorrow at 3pm',
      { kind: 'event', title: 'Dentist', start: '2026-11-21 15:00', end: '2026-11-21 16:00' },
    ],
    [
      'Flight tomorrow at 6:45am',
      { kind: 'event', title: 'Flight', start: '2026-11-21 06:45', end: '2026-11-21 07:45' },
    ],
    [
      'Breakfast at 8am tomorrow',
      { kind: 'event', title: 'Breakfast', start: '2026-11-21 08:00', end: '2026-11-21 09:00' },
    ],
    [
      'Lunch with Ana tomorrow 12:30',
      {
        kind: 'event',
        title: 'Lunch with Ana',
        start: '2026-11-21 12:30',
        end: '2026-11-21 13:30',
      },
    ],
    [
      'Meeting next Monday 10am',
      { kind: 'event', title: 'Meeting', start: '2026-11-23 10:00', end: '2026-11-23 11:00' },
    ],
    [
      'Gym on Monday',
      { kind: 'event', title: 'Gym', start: '2026-11-23 09:00', end: '2026-11-23 10:00' },
    ],
    [
      'Dinner Friday 7pm-9pm',
      { kind: 'event', title: 'Dinner', start: '2026-11-20 19:00', end: '2026-11-20 21:00' },
    ],
    [
      'Dentist 3pm on Friday',
      { kind: 'event', title: 'Dentist', start: '2026-11-27 15:00', end: '2026-11-27 16:00' },
    ],
    [
      'Workshop from 3 to 5pm',
      { kind: 'event', title: 'Workshop', start: '2026-11-21 15:00', end: '2026-11-21 17:00' },
    ],
    [
      'Meeting tomorrow 23:30-00:30',
      { kind: 'event', title: 'Meeting', start: '2026-11-21 23:30', end: '2026-11-22 00:30' },
    ],
    [
      'Trip on 5 May',
      { kind: 'event', title: 'Trip', start: '2027-05-05 09:00', end: '2027-05-05 10:00' },
    ],
    [
      'Review 5/6',
      { kind: 'event', title: 'Review', start: '2027-06-05 09:00', end: '2027-06-05 10:00' },
    ],
    [
      'Conference Dec 1',
      { kind: 'event', title: 'Conference', start: '2026-12-01 09:00', end: '2026-12-01 10:00' },
    ],
    [
      'Concert on 31 December at 20:00',
      { kind: 'event', title: 'Concert', start: '2026-12-31 20:00', end: '2026-12-31 21:00' },
    ],
    [
      'Party 1 January 2027 22:00',
      { kind: 'event', title: 'Party', start: '2027-01-01 22:00', end: '2027-01-01 23:00' },
    ],
    [
      'Call back in 2 hours',
      { kind: 'event', title: 'Call back', start: '2026-11-20 17:10', end: '2026-11-20 18:10' },
    ],
    [
      'Holiday in 3 days',
      { kind: 'event', title: 'Holiday', start: '2026-11-23 09:00', end: '2026-11-23 10:00' },
    ],
    [
      'Visit grandma next week',
      { kind: 'event', title: 'Visit grandma', start: '2026-11-27 09:00', end: '2026-11-27 10:00' },
    ],
    [
      'Review end of month',
      { kind: 'event', title: 'Review', start: '2026-11-30 09:00', end: '2026-11-30 10:00' },
    ],
    [
      'Movie tonight',
      { kind: 'event', title: 'Movie', start: '2026-11-20 19:00', end: '2026-11-20 20:00' },
    ],
    [
      'Run tomorrow morning',
      { kind: 'event', title: 'Run', start: '2026-11-21 09:00', end: '2026-11-21 10:00' },
    ],
    [
      'Nap tomorrow afternoon',
      { kind: 'event', title: 'Nap', start: '2026-11-21 15:00', end: '2026-11-21 16:00' },
    ],
    // Due dates: tasks.
    ['Report due Friday', { kind: 'task', title: 'Report', end: '2026-11-27 23:59' }],
    [
      'Send invoice by tomorrow 17:00',
      { kind: 'task', title: 'Send invoice', end: '2026-11-21 17:00' },
    ],
    [
      'Finish slides until Monday',
      { kind: 'task', title: 'Finish slides', end: '2026-11-23 23:59' },
    ],
    ['Buy gift before 24 December', { kind: 'task', title: 'Buy gift', end: '2026-12-24 23:59' }],
    [
      'Renew insurance by 1 Jan',
      { kind: 'task', title: 'Renew insurance', end: '2027-01-01 23:59' },
    ],
    // Priorities make tasks.
    ['Pay rent !medium', { kind: 'task', title: 'Pay rent', priority: 'medium' }],
    [
      'Clean garage !low #Home Office',
      { kind: 'task', title: 'Clean garage', priority: 'low', category: 'Home Office' },
    ],
    [
      'Water plants !HIGH tomorrow',
      { kind: 'task', title: 'Water plants', priority: 'high', start: '2026-11-21 09:00' },
    ],
    ['Movie !unknown', { kind: 'task', title: 'Movie !unknown', priority: '' }],
    // Categories and locations.
    ['Report #WORK', { kind: 'task', title: 'Report', category: 'Work' }],
    [
      '#personal dinner tomorrow 19:00',
      {
        kind: 'event',
        title: 'dinner',
        category: 'Personal',
        start: '2026-11-21 19:00',
        end: '2026-11-21 20:00',
      },
    ],
    [
      'Plan #work #misc',
      { kind: 'task', title: 'Plan #misc', category: 'Work', unknownCategory: null },
    ],
    [
      'Call bob #unknown tomorrow',
      {
        kind: 'event',
        title: 'Call bob #unknown',
        unknownCategory: 'unknown',
        category: null,
        start: '2026-11-21 09:00',
        end: '2026-11-21 10:00',
      },
    ],
    ['Lunch #лични', { kind: 'task', title: 'Lunch', category: 'Лични' }],
    [
      'Fix bug #Workshop',
      { kind: 'task', title: 'Fix bug #Workshop', category: null, unknownCategory: 'Workshop' },
    ],
    [
      'Lunch tomorrow at 1pm @Cafe Central #work',
      {
        kind: 'event',
        title: 'Lunch',
        start: '2026-11-21 13:00',
        end: '2026-11-21 14:00',
        location: 'Cafe Central',
        category: 'Work',
      },
    ],
    [
      'Lunch @Cafe Central !high',
      { kind: 'task', title: 'Lunch', location: 'Cafe Central', priority: 'high' },
    ],
    ['Picnic @the park', { kind: 'task', title: 'Picnic', location: 'the park' }],
    [
      'Email bob@example.com tomorrow',
      {
        kind: 'event',
        title: 'Email bob@example.com',
        location: '',
        start: '2026-11-21 09:00',
        end: '2026-11-21 10:00',
      },
    ],
    [
      'Tomorrow 15:00',
      { kind: 'event', title: '', start: '2026-11-21 15:00', end: '2026-11-21 16:00' },
    ],
    // Repetitions.
    [
      'Standup every Monday 10am #work',
      {
        kind: 'event',
        title: 'Standup',
        start: '2026-11-23 10:00',
        end: '2026-11-23 11:00',
        category: 'Work',
        recurrence: 'FREQ=WEEKLY;BYDAY=MO',
      },
    ],
    [
      'Yoga every Monday and Wednesday at 18:30',
      {
        kind: 'event',
        title: 'Yoga',
        start: '2026-11-23 18:30',
        end: '2026-11-23 19:30',
        recurrence: 'FREQ=WEEKLY;BYDAY=MO,WE',
      },
    ],
    [
      'Choir every Friday at 18:00',
      {
        kind: 'event',
        title: 'Choir',
        start: '2026-11-20 18:00',
        end: '2026-11-20 19:00',
        recurrence: 'FREQ=WEEKLY;BYDAY=FR',
      },
    ],
    [
      'Cleaning every Friday',
      {
        kind: 'event',
        title: 'Cleaning',
        start: '2026-11-27 09:00',
        end: '2026-11-27 10:00',
        recurrence: 'FREQ=WEEKLY;BYDAY=FR',
      },
    ],
    [
      'Take vitamins every day at 8:00',
      {
        kind: 'event',
        title: 'Take vitamins',
        start: '2026-11-21 08:00',
        end: '2026-11-21 09:00',
        recurrence: 'FREQ=DAILY',
      },
    ],
    [
      'Team sync every other week',
      {
        kind: 'event',
        title: 'Team sync',
        start: '2026-11-21 09:00',
        end: '2026-11-21 10:00',
        recurrence: 'FREQ=WEEKLY;INTERVAL=2',
      },
    ],
    [
      'Backup every 3 days',
      {
        kind: 'event',
        title: 'Backup',
        start: '2026-11-21 09:00',
        end: '2026-11-21 10:00',
        recurrence: 'FREQ=DAILY;INTERVAL=3',
      },
    ],
    [
      'Payroll monthly',
      {
        kind: 'event',
        title: 'Payroll',
        start: '2026-11-21 09:00',
        end: '2026-11-21 10:00',
        recurrence: 'FREQ=MONTHLY',
      },
    ],
    [
      'Birthday party every year on 5 May',
      {
        kind: 'event',
        title: 'Birthday party',
        start: '2027-05-05 09:00',
        end: '2027-05-05 10:00',
        recurrence: 'FREQ=YEARLY',
      },
    ],
    [
      'Run every weekday at 7am',
      {
        kind: 'event',
        title: 'Run',
        start: '2026-11-23 07:00',
        end: '2026-11-23 08:00',
        recurrence: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
      },
    ],
    [
      'Market every weekend',
      {
        kind: 'event',
        title: 'Market',
        start: '2026-11-21 09:00',
        end: '2026-11-21 10:00',
        recurrence: 'FREQ=WEEKLY;BYDAY=SA,SU',
      },
    ],
    [
      'Daily standup at 9:30',
      {
        kind: 'event',
        title: 'standup',
        start: '2026-11-21 09:30',
        end: '2026-11-21 10:30',
        recurrence: 'FREQ=DAILY',
      },
    ],
    [
      'Sprint review fortnightly',
      {
        kind: 'event',
        title: 'Sprint review',
        start: '2026-11-21 09:00',
        end: '2026-11-21 10:00',
        recurrence: 'FREQ=WEEKLY;INTERVAL=2',
      },
    ],
    [
      'task: water plants every Thursday',
      {
        kind: 'task',
        title: 'water plants',
        end: '2026-11-26 23:59',
        recurrence: 'FREQ=WEEKLY;BYDAY=TH',
      },
    ],
  ];

  it.each(rows)('%s', (text, expected) => check(text, expected));

  describe('days of the month and other repetitions', () => {
    const rules: [string, string, string | null][] = [
      ['Rent every month on the 15th', '2026-12-15 09:00', 'FREQ=MONTHLY'],
      ['Rent on the 15th of every month', '2026-12-15 09:00', 'FREQ=MONTHLY'],
      ['Rent every 15th', '2026-12-15 09:00', 'FREQ=MONTHLY'],
      ['every 15th Rent', '2026-12-15 09:00', 'FREQ=MONTHLY'],
      ['Rent monthly on the 1st', '2026-12-01 09:00', 'FREQ=MONTHLY'],
      ['Rent every 1st of the month at 10:00', '2026-12-01 10:00', 'FREQ=MONTHLY'],
      ['Rent every 3 months on the 15th', '2026-12-15 09:00', 'FREQ=MONTHLY;INTERVAL=3'],
      ['Rent on the 20th of every month at 18:00', '2026-11-20 18:00', 'FREQ=MONTHLY'],
      ['Rent every 31st', '2026-12-31 09:00', 'FREQ=MONTHLY'],
      ['Rent on the last day of every month', '2026-11-30 09:00', 'FREQ=MONTHLY;BYMONTHDAY=-1'],
      ['Rent every month on the last day', '2026-11-30 09:00', 'FREQ=MONTHLY;BYMONTHDAY=-1'],
      ['Rent at the end of every month', '2026-11-30 09:00', 'FREQ=MONTHLY;BYMONTHDAY=-1'],
      [
        'Rent on the first Monday of every month',
        '2026-12-07 09:00',
        'FREQ=MONTHLY;BYDAY=MO;BYSETPOS=1',
      ],
      ['Rent every first Monday', '2026-12-07 09:00', 'FREQ=MONTHLY;BYDAY=MO;BYSETPOS=1'],
      [
        'Rent every last Friday of the month',
        '2026-11-27 09:00',
        'FREQ=MONTHLY;BYDAY=FR;BYSETPOS=-1',
      ],
      [
        'Rent every third Monday of the month',
        '2026-12-21 09:00',
        'FREQ=MONTHLY;BYDAY=MO;BYSETPOS=3',
      ],
      ['Rent every second Monday', '2026-11-23 09:00', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO'],
      ['Rent every 2nd day', '2026-11-21 09:00', 'FREQ=DAILY;INTERVAL=2'],
      ['Rent every quarter', '2026-11-21 09:00', 'FREQ=MONTHLY;INTERVAL=3'],
      ['Rent quarterly on the 20th', '2026-12-20 09:00', 'FREQ=MONTHLY;INTERVAL=3'],
      ['Rent once a year', '2026-11-21 09:00', 'FREQ=YEARLY'],
      ['Rent every December', '2026-12-01 09:00', 'FREQ=YEARLY'],
      ['Rent every year on 29 February', '2028-02-29 09:00', 'FREQ=YEARLY'],
      ['Rent every February 29', '2028-02-29 09:00', 'FREQ=YEARLY'],
      ['Rent every 29.02', '2028-02-29 09:00', 'FREQ=YEARLY'],
      ['Rent on 29.02 every year at 18:00', '2028-02-29 18:00', 'FREQ=YEARLY'],
      ['Rent on 25.12', '2026-12-25 09:00', null],
      ['Rent on 25.12 at 10:00', '2026-12-25 10:00', null],
    ];

    it.each(rules)('%s', (text, start, recurrence) => {
      const result = parseQuickAdd(text, { language: 'en', now: NOW });
      expect(result).toMatchObject({ kind: 'event', title: 'Rent', recurrence });
      expect(local(result.start)).toBe(start);
    });

    it('makes a due date of "by"', () => {
      const result = parseQuickAdd('Rent by the 5th of every month', { language: 'en', now: NOW });
      expect(result).toMatchObject({ kind: 'task', title: 'Rent', recurrence: 'FREQ=MONTHLY' });
      expect(local(result.end)).toBe('2026-12-05 23:59');
    });

    it('leaves other ordinals in the title', () => {
      const parse = (text: string) => parseQuickAdd(text, { language: 'en', now: NOW });
      expect(parse('Meet the 2nd team every month').title).toBe('Meet the 2nd team');
      expect(parse('Read the 3rd chapter')).toMatchObject({
        title: 'Read the 3rd chapter',
        recurrence: null,
      });
    });

    it('keeps the words of a date the user removed', () => {
      const result = parseQuickAdd('Gift every year on 25.12 at 10:00', {
        language: 'en',
        now: NOW,
        ignoreDates: true,
      });
      expect(result).toMatchObject({
        kind: 'task',
        title: 'Gift every year on 25.12 at 10:00',
        start: null,
        end: null,
        recurrence: null,
      });
    });
  });

  describe('dates that repeat every year', () => {
    const yearly: [string, string][] = [
      ['Gift every year on 15th of December', '2026-12-15'],
      ['Gift every year on December 15', '2026-12-15'],
      ['Gift 25.12 every year', '2026-12-25'],
      ['25.12 every year Gift', '2026-12-25'],
      ['Gift every year 25.12', '2026-12-25'],
      ['Gift every year on 25.12', '2026-12-25'],
      ['Gift every year on 25.12.', '2026-12-25'],
      ['Gift every year on the 15th of December', '2026-12-15'],
      ['Gift every year on December 15th', '2026-12-15'],
      ['Gift each year on Dec 25', '2026-12-25'],
      ['Gift Dec. 25 every year', '2026-12-25'],
      ['Gift annually on 25 December', '2026-12-25'],
      ['Gift 25/12 every year', '2026-12-25'],
      ['Gift 10.12 every year', '2026-12-10'],
      ['Gift every 15th of December', '2026-12-15'],
      ['Gift every 15 December', '2026-12-15'],
      ['Gift every December 15', '2026-12-15'],
      ['Gift every 25.12', '2026-12-25'],
      ['Gift every 25/12', '2026-12-25'],
      ['Gift 25 December every year', '2026-12-25'],
      ['Gift December 25 every year', '2026-12-25'],
      ['Gift on 25 Dec yearly', '2026-12-25'],
      ['Gift on the 25th of December every year', '2026-12-25'],
    ];

    it.each(yearly)('%s (event)', (text, day) =>
      check(text, {
        kind: 'event',
        title: 'Gift',
        start: `${day} 09:00`,
        end: `${day} 10:00`,
        recurrence: 'FREQ=YEARLY',
      }),
    );

    it.each(yearly)('%s (task)', (text, day) => {
      const result = parseQuickAdd(text, { language: 'en', now: NOW, preferred: 'task' });
      expect(result).toMatchObject({ kind: 'task', title: 'Gift', recurrence: 'FREQ=YEARLY' });
      expect(local(result.start)).toBe(`${day} 09:00`);
      expect(result.end).toBeNull();
    });

    const others: [string, Expected][] = [
      [
        'Gift on 25.12 yearly at 18:00',
        {
          kind: 'event',
          title: 'Gift',
          start: '2026-12-25 18:00',
          end: '2026-12-25 19:00',
          recurrence: 'FREQ=YEARLY',
        },
      ],
      [
        'Gift every year on 5.05 10:00-12:00',
        {
          kind: 'event',
          title: 'Gift',
          start: '2027-05-05 10:00',
          end: '2027-05-05 12:00',
          recurrence: 'FREQ=YEARLY',
        },
      ],
      [
        'Gift every 2 years on 25.12',
        {
          kind: 'event',
          title: 'Gift',
          start: '2026-12-25 09:00',
          end: '2026-12-25 10:00',
          recurrence: 'FREQ=YEARLY;INTERVAL=2',
        },
      ],
      [
        'Gift every year by 25.12',
        { kind: 'task', title: 'Gift', end: '2026-12-25 23:59', recurrence: 'FREQ=YEARLY' },
      ],
      // Not dates.
      [
        'Fee every year at 10.12',
        {
          kind: 'event',
          title: 'Fee',
          start: '2026-11-21 10:12',
          end: '2026-11-21 11:12',
          recurrence: 'FREQ=YEARLY',
        },
      ],
      [
        'Buy 1.5 kg rice every year',
        {
          kind: 'event',
          title: 'Buy 1.5 kg rice',
          start: '2026-11-21 09:00',
          end: '2026-11-21 10:00',
          recurrence: 'FREQ=YEARLY',
        },
      ],
      ['Gift 25.12', { kind: 'task', title: 'Gift 25.12', recurrence: null }],
    ];
    it.each(others)('%s', (text, expected) => check(text, expected));
  });

  it('reads the number after a month as the day', () => {
    const start = (text: string) => local(parseQuickAdd(text, { language: 'en', now: NOW }).start);
    expect(start('Dentist December 15 at 10:00')).toBe('2026-12-15 10:00');
    expect(start('Trip December 15-17')).toBe('2026-12-15 09:00');
    expect(start('Trip Dec 25, 2027')).toBe('2027-12-25 09:00');
    const range = parseQuickAdd('Gift 25 December every year 10:00-12:00', {
      language: 'en',
      now: NOW,
    });
    expect(local(range.start)).toBe('2026-12-25 10:00');
    expect(local(range.end)).toBe('2026-12-25 12:00');
    expect(start('Call 1 December 10am')).toBe('2026-12-01 10:00');
  });

  describe('around daylight saving time', () => {
    /** Saturday, 24 October 2026, 10:00 (EEST); clocks go back on Sunday at 04:00. */
    const autumn = new Date(2026, 9, 24, 10, 0);
    /** Saturday, 27 March 2027, 10:00 (EET); clocks go forward on Sunday at 03:00. */
    const spring = new Date(2027, 2, 27, 10, 0);

    it('keeps the wall-clock time on the day after the change', () => {
      const result = parseQuickAdd('Call tomorrow 15:00', { language: 'en', now: autumn });
      expect(result.start!.toISOString()).toBe('2026-10-25T13:00:00.000Z');
      expect(result.end!.toISOString()).toBe('2026-10-25T14:00:00.000Z');
      const next = parseQuickAdd('Brunch tomorrow 11:00', { language: 'en', now: spring });
      expect(next.start!.toISOString()).toBe('2027-03-28T08:00:00.000Z');
    });

    it('counts hours as elapsed time', () => {
      const result = parseQuickAdd('Check in 24 hours', { language: 'en', now: autumn });
      expect(result.start!.getTime() - autumn.getTime()).toBe(24 * 3600_000);
    });

    it('places a weekly repetition in the week of the change', () => {
      check(
        'Swim every Monday 7:00',
        {
          kind: 'event',
          title: 'Swim',
          start: '2026-10-26 07:00',
          end: '2026-10-26 08:00',
          recurrence: 'FREQ=WEEKLY;BYDAY=MO',
        },
        autumn,
      );
    });

    it('ends an event one real hour later across the change', () => {
      const result = parseQuickAdd('Night shift tomorrow 02:30', { language: 'en', now: autumn });
      expect(local(result.start)).toBe('2026-10-25 02:30');
      expect(result.end!.getTime() - result.start!.getTime()).toBe(3600_000);
    });
  });

  describe('month and year boundaries', () => {
    it('moves to the next month and year', () => {
      check(
        'Pay tomorrow',
        { kind: 'event', title: 'Pay', start: '2026-02-01 09:00', end: '2026-02-01 10:00' },
        new Date(2026, 0, 31, 12),
      );
      check(
        'Brunch tomorrow 11:00',
        { kind: 'event', title: 'Brunch', start: '2027-01-01 11:00', end: '2027-01-01 12:00' },
        new Date(2026, 11, 31, 20),
      );
      check(
        'Fireworks at midnight',
        { kind: 'event', title: 'Fireworks', start: '2027-01-01 00:00', end: '2027-01-01 01:00' },
        new Date(2026, 11, 31, 20),
      );
    });
  });

  it('uses the type of the list for lines without a prefix', () => {
    const parse = (text: string, preferred: 'event' | 'task' | 'note') =>
      parseQuickAdd(text, { language: 'en', now: NOW, preferred });
    expect(parse('Buy milk', 'event').kind).toBe('event');
    expect(parse('Call bank tomorrow', 'task')).toMatchObject({ kind: 'task', end: null });
    expect(local(parse('Call bank tomorrow', 'task').start)).toBe('2026-11-21 09:00');
    expect(parse('Ideas tomorrow', 'note')).toMatchObject({
      kind: 'note',
      title: 'Ideas tomorrow',
    });
    expect(parse('task: Ideas', 'note').kind).toBe('task');
  });

  it('lets the preview switch the type', () => {
    const result = parseQuickAdd('Dentist tomorrow 15:00', {
      language: 'en',
      now: NOW,
      forced: 'task',
    });
    expect(result.kind).toBe('task');
    expect(local(result.start)).toBe('2026-11-21 15:00');
    expect(parseQuickAdd('note: x', { language: 'en', now: NOW, forced: 'event' }).kind).toBe(
      'event',
    );
  });

  it('leaves words chrono only half understands in the title', () => {
    check('Game night on Friday', {
      kind: 'event',
      title: 'Game night',
      start: '2026-11-27 09:00',
      end: '2026-11-27 10:00',
    });
    check('Party tomorrow night', {
      kind: 'event',
      title: 'Party',
      start: '2026-11-21 21:00',
      end: '2026-11-21 22:00',
    });
    check('Movie night tomorrow 20:00', {
      kind: 'event',
      title: 'Movie night',
      start: '2026-11-21 20:00',
      end: '2026-11-21 21:00',
    });
  });

  it('shortens long note names and keeps the whole text', () => {
    const long = 'note: ' + 'word '.repeat(30) + 'end';
    const result = parseQuickAdd(long, { language: 'en', now: NOW });
    expect(result.title.length).toBeLessThanOrEqual(81);
    expect(result.title.endsWith('…')).toBe(true);
    expect(result.text).toBe('word '.repeat(30) + 'end');
  });
});
