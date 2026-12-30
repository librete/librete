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
  { id: 1, name: 'Лични' },
  { id: 2, name: 'Work' },
  { id: 3, name: 'Home Office' },
  { id: 4, name: 'Работа' },
];

/** Petък, 20 ноември 2026, 15:10. */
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

function check(text: string, expected: Expected, now = NOW) {
  const result = parseQuickAdd(text, { language: 'bg', now, categories: CATEGORIES });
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
  const wanted: Record<string, unknown> = { start: null, end: null, ...expected };
  expect(Object.fromEntries(Object.keys(wanted).map((key) => [key, actual[key]]))).toEqual(wanted);
}

/** An event from `start` lasting an hour (both 'YYYY-MM-DD HH:mm'). */
function event(title: string, start: string, end: string, extra: Partial<Expected> = {}) {
  return { kind: 'event' as const, title, start, end, ...extra };
}

describe('parseQuickAdd (Bulgarian)', () => {
  it('runs in the Sofia time zone', () => {
    expect(new Date(2026, 9, 24, 12).getTimezoneOffset()).toBe(-180);
    expect(new Date(2026, 9, 26, 12).getTimezoneOffset()).toBe(-120);
  });

  const rows: [string, Expected][] = [
    // Examples from the plan.
    [
      'Зъболекар утре в 15 @НДК #лични',
      event('Зъболекар', '2026-11-21 15:00', '2026-11-21 16:00', {
        category: 'Лични',
        location: 'НДК',
      }),
    ],
    [
      'Купи боя до петък !висок',
      { kind: 'task', title: 'Купи боя', end: '2026-11-27 23:59', priority: 'high' },
    ],
    ['бележка: списък с книги', { kind: 'note', title: 'списък с книги' }],
    // Type prefixes.
    [
      'Бележка: идеи за подаръци #Лични',
      { kind: 'note', title: 'идеи за подаръци', category: 'Лични' },
    ],
    ['БЕЛЕЖКА:утре е друг ден', { kind: 'note', title: 'утре е друг ден' }],
    ['задача: обади се в банката', { kind: 'task', title: 'обади се в банката' }],
    [
      'Задача: поднови паспорта утре',
      { kind: 'task', title: 'поднови паспорта', start: '2026-11-21 09:00' },
    ],
    ['събитие: планиране', event('планиране', '2026-11-20 16:00', '2026-11-20 17:00')],
    // No date: a task.
    ['Обади се на мама', { kind: 'task', title: 'Обади се на мама' }],
    ['Купи 2 хляба', { kind: 'task', title: 'Купи 2 хляба' }],
    ['Вземи 5 лева от 5 души', { kind: 'task', title: 'Вземи 5 лева от 5 души' }],
    ['Подарък за мама', { kind: 'task', title: 'Подарък за мама' }],
    // Times: one that has passed today means tomorrow (unless the day is given).
    ['Среща днес в 17', event('Среща', '2026-11-20 17:00', '2026-11-20 18:00')],
    ['Среща днес в 9', event('Среща', '2026-11-20 09:00', '2026-11-20 10:00')],
    ['Тренировка в 9', event('Тренировка', '2026-11-21 09:00', '2026-11-21 10:00')],
    ['Кафе в 16:30', event('Кафе', '2026-11-20 16:30', '2026-11-20 17:30')],
    ['Кафе в 16.30', event('Кафе', '2026-11-20 16:30', '2026-11-20 17:30')],
    ['Кафе 16:30', event('Кафе', '2026-11-20 16:30', '2026-11-20 17:30')],
    ['Кафе в 16ч', event('Кафе', '2026-11-20 16:00', '2026-11-20 17:00')],
    ['Среща в 10.30', event('Среща', '2026-11-21 10:30', '2026-11-21 11:30')],
    ['Обяд по обяд', event('Обяд', '2026-11-21 12:00', '2026-11-21 13:00')],
    ['Среща в 3 следобед', event('Среща', '2026-11-21 15:00', '2026-11-21 16:00')],
    ['Среща в 4 следобед', event('Среща', '2026-11-20 16:00', '2026-11-20 17:00')],
    ['Разходка в 8 сутринта', event('Разходка', '2026-11-21 08:00', '2026-11-21 09:00')],
    ['Вечеря в 8 вечерта', event('Вечеря', '2026-11-20 20:00', '2026-11-20 21:00')],
    ['Вечеря в 8 часа вечерта', event('Вечеря', '2026-11-20 20:00', '2026-11-20 21:00')],
    ['Купон в полунощ', event('Купон', '2026-11-21 00:00', '2026-11-21 01:00')],
    ['Деплой в 00:00', event('Деплой', '2026-11-21 00:00', '2026-11-21 01:00')],
    ['Деплой в 23:59', event('Деплой', '2026-11-20 23:59', '2026-11-21 00:59')],
    // Days.
    ['Кино утре вечерта', event('Кино', '2026-11-21 19:00', '2026-11-21 20:00')],
    ['Разходка утре сутринта', event('Разходка', '2026-11-21 09:00', '2026-11-21 10:00')],
    ['Кино довечера', event('Кино', '2026-11-20 19:00', '2026-11-20 20:00')],
    ['Кино тази вечер', event('Кино', '2026-11-20 19:00', '2026-11-20 20:00')],
    ['Пазар вдругиден', event('Пазар', '2026-11-22 09:00', '2026-11-22 10:00')],
    ['Йога в понеделник', event('Йога', '2026-11-23 09:00', '2026-11-23 10:00')],
    ['Йога във вторник в 18:30', event('Йога', '2026-11-24 18:30', '2026-11-24 19:30')],
    ['Хор в петък в 18', event('Хор', '2026-11-20 18:00', '2026-11-20 19:00')],
    ['Хор в петък', event('Хор', '2026-11-27 09:00', '2026-11-27 10:00')],
    ['Кино този петък в 20', event('Кино', '2026-11-20 20:00', '2026-11-20 21:00')],
    ['Среща следващия понеделник', event('Среща', '2026-11-23 09:00', '2026-11-23 10:00')],
    ['Среща следващия петък', event('Среща', '2026-11-27 09:00', '2026-11-27 10:00')],
    ['Отчет следващата сряда в 10', event('Отчет', '2026-11-25 10:00', '2026-11-25 11:00')],
    ['Обяд в събота', event('Обяд', '2026-11-21 09:00', '2026-11-21 10:00')],
    ['Обяд в неделя в 13:00', event('Обяд', '2026-11-22 13:00', '2026-11-22 14:00')],
    ['Отпуск следващата седмица', event('Отпуск', '2026-11-23 09:00', '2026-11-23 10:00')],
    ['Пазар през уикенда', event('Пазар', '2026-11-21 09:00', '2026-11-21 10:00')],
    // Dates.
    ['Обяд на 5 май', event('Обяд', '2027-05-05 09:00', '2027-05-05 10:00')],
    ['Рожден ден 5 май', event('Рожден ден', '2027-05-05 09:00', '2027-05-05 10:00')],
    ['Концерт на 31 декември в 20:00', event('Концерт', '2026-12-31 20:00', '2026-12-31 21:00')],
    ['Купон на 1 януари 2027 в 22', event('Купон', '2027-01-01 22:00', '2027-01-01 23:00')],
    ['Изпит на 1-ви декември', event('Изпит', '2026-12-01 09:00', '2026-12-01 10:00')],
    ['Изпит на 3 дек.', event('Изпит', '2026-12-03 09:00', '2026-12-03 10:00')],
    ['Плати сметки 5.05', event('Плати сметки', '2027-05-05 09:00', '2027-05-05 10:00')],
    ['Плати сметки на 25.11', event('Плати сметки', '2026-11-25 09:00', '2026-11-25 10:00')],
    ['Ваканция 1.07.2027', event('Ваканция', '2027-07-01 09:00', '2027-07-01 10:00')],
    ['Среща на 30.02', { kind: 'task', title: 'Среща на 30.02' }],
    // Relative times.
    ['Обади се след 2 часа', event('Обади се', '2026-11-20 17:10', '2026-11-20 18:10')],
    ['Обади се след 30 минути', event('Обади се', '2026-11-20 15:40', '2026-11-20 16:40')],
    ['Обади се след час', event('Обади се', '2026-11-20 16:10', '2026-11-20 17:10')],
    ['Обади се след половин час', event('Обади се', '2026-11-20 15:40', '2026-11-20 16:40')],
    ['Ваканция след 3 дни', event('Ваканция', '2026-11-23 09:00', '2026-11-23 10:00')],
    ['Ваканция след две седмици', event('Ваканция', '2026-12-04 09:00', '2026-12-04 10:00')],
    ['Преглед след месец', event('Преглед', '2026-12-20 09:00', '2026-12-20 10:00')],
    // Ranges.
    ['Почивка от 15 до 17', event('Почивка', '2026-11-21 15:00', '2026-11-21 17:00')],
    ['Почивка от 16 до 18 часа', event('Почивка', '2026-11-20 16:00', '2026-11-20 18:00')],
    ['Среща утре 10:00-11:30', event('Среща', '2026-11-21 10:00', '2026-11-21 11:30')],
    ['Смяна утре 22:00-02:00', event('Смяна', '2026-11-21 22:00', '2026-11-22 02:00')],
    ['Работа утре 9-17ч', event('Работа', '2026-11-21 09:00', '2026-11-21 17:00')],
    ['Среща в 15:30 до 17', event('Среща', '2026-11-20 15:30', '2026-11-20 17:00')],
    // Due dates ("до"): tasks.
    ['Купи хляб до 18:00', { kind: 'task', title: 'Купи хляб', end: '2026-11-20 18:00' }],
    ['Предай отчета до утре', { kind: 'task', title: 'Предай отчета', end: '2026-11-21 23:59' }],
    [
      'Предай отчета до 25 ноември',
      { kind: 'task', title: 'Предай отчета', end: '2026-11-25 23:59' },
    ],
    ['Предай отчета до 30.11', { kind: 'task', title: 'Предай отчета', end: '2026-11-30 23:59' }],
    [
      'Плати тока до края на месеца',
      { kind: 'task', title: 'Плати тока', end: '2026-11-30 23:59' },
    ],
    ['Почисти до края на седмицата', { kind: 'task', title: 'Почисти', end: '2026-11-22 23:59' }],
    [
      'Купи подарък до неделя в 12',
      { kind: 'task', title: 'Купи подарък', end: '2026-11-22 12:00' },
    ],
    // Priorities, categories, locations.
    ['Плати наема !среден', { kind: 'task', title: 'Плати наема', priority: 'medium' }],
    [
      'Почисти гаража !нисък #Home Office',
      { kind: 'task', title: 'Почисти гаража', priority: 'low', category: 'Home Office' },
    ],
    ['Поправи пералнята !high', { kind: 'task', title: 'Поправи пералнята', priority: 'high' }],
    ['Резервирай маса #ЛИЧНИ', { kind: 'task', title: 'Резервирай маса', category: 'Лични' }],
    ['Отчет #работа', { kind: 'task', title: 'Отчет', category: 'Работа' }],
    [
      'Обади се на Иван #непозната утре',
      event('Обади се на Иван #непозната', '2026-11-21 09:00', '2026-11-21 10:00', {
        unknownCategory: 'непозната',
        category: null,
      }),
    ],
    [
      'Обяд утре в 13 @Кафе Централ #work',
      event('Обяд', '2026-11-21 13:00', '2026-11-21 14:00', {
        location: 'Кафе Централ',
        category: 'Work',
      }),
    ],
    [
      'Пикник @Южния парк !висок',
      { kind: 'task', title: 'Пикник', location: 'Южния парк', priority: 'high' },
    ],
    ['Утре в 15', event('', '2026-11-21 15:00', '2026-11-21 16:00')],
    // Repetitions.
    [
      'Йога всеки понеделник в 18:30',
      event('Йога', '2026-11-23 18:30', '2026-11-23 19:30', { recurrence: 'FREQ=WEEKLY;BYDAY=MO' }),
    ],
    [
      'Футбол всеки вторник и четвъртък в 19',
      event('Футбол', '2026-11-24 19:00', '2026-11-24 20:00', {
        recurrence: 'FREQ=WEEKLY;BYDAY=TU,TH',
      }),
    ],
    [
      'Хор всеки петък в 18',
      event('Хор', '2026-11-20 18:00', '2026-11-20 19:00', { recurrence: 'FREQ=WEEKLY;BYDAY=FR' }),
    ],
    [
      'Чистене всяка събота',
      event('Чистене', '2026-11-21 09:00', '2026-11-21 10:00', {
        recurrence: 'FREQ=WEEKLY;BYDAY=SA',
      }),
    ],
    [
      'Витамини всеки ден в 8',
      event('Витамини', '2026-11-21 08:00', '2026-11-21 09:00', { recurrence: 'FREQ=DAILY' }),
    ],
    [
      'Отчет всяка седмица',
      event('Отчет', '2026-11-21 09:00', '2026-11-21 10:00', { recurrence: 'FREQ=WEEKLY' }),
    ],
    [
      'Наем всеки месец',
      event('Наем', '2026-11-21 09:00', '2026-11-21 10:00', { recurrence: 'FREQ=MONTHLY' }),
    ],
    [
      'Рожден ден всяка година на 5 май',
      event('Рожден ден', '2027-05-05 09:00', '2027-05-05 10:00', { recurrence: 'FREQ=YEARLY' }),
    ],
    [
      'Спорт всеки 3 дни',
      event('Спорт', '2026-11-21 09:00', '2026-11-21 10:00', {
        recurrence: 'FREQ=DAILY;INTERVAL=3',
      }),
    ],
    [
      'Среща всяка втора седмица',
      event('Среща', '2026-11-21 09:00', '2026-11-21 10:00', {
        recurrence: 'FREQ=WEEKLY;INTERVAL=2',
      }),
    ],
    [
      'Бягане всеки делничен ден в 7',
      event('Бягане', '2026-11-23 07:00', '2026-11-23 08:00', {
        recurrence: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
      }),
    ],
    [
      'Пазар всеки уикенд',
      event('Пазар', '2026-11-21 09:00', '2026-11-21 10:00', {
        recurrence: 'FREQ=WEEKLY;BYDAY=SA,SU',
      }),
    ],
    [
      'Поливане ежедневно',
      event('Поливане', '2026-11-21 09:00', '2026-11-21 10:00', { recurrence: 'FREQ=DAILY' }),
    ],
    [
      'Счетоводство ежемесечно',
      event('Счетоводство', '2026-11-21 09:00', '2026-11-21 10:00', { recurrence: 'FREQ=MONTHLY' }),
    ],
    [
      'Тичане през ден',
      event('Тичане', '2026-11-21 09:00', '2026-11-21 10:00', {
        recurrence: 'FREQ=DAILY;INTERVAL=2',
      }),
    ],
    [
      'задача: полей цветята всеки четвъртък',
      {
        kind: 'task',
        title: 'полей цветята',
        end: '2026-11-26 23:59',
        recurrence: 'FREQ=WEEKLY;BYDAY=TH',
      },
    ],
  ];

  it.each(rows)('%s', (text, expected) => check(text, expected));

  describe('days of the month and other repetitions', () => {
    const rules: [string, string, string | null][] = [
      ['Наем всеки месец на 15-то число', '2026-12-15 09:00', 'FREQ=MONTHLY'],
      ['Наем на 15-то число всеки месец', '2026-12-15 09:00', 'FREQ=MONTHLY'],
      ['Наем на 15-то число на всеки месец', '2026-12-15 09:00', 'FREQ=MONTHLY'],
      ['Наем всяко 15-то число', '2026-12-15 09:00', 'FREQ=MONTHLY'],
      ['Наем всеки 15-ти', '2026-12-15 09:00', 'FREQ=MONTHLY'],
      ['Наем всеки месец на 15', '2026-12-15 09:00', 'FREQ=MONTHLY'],
      ['Наем всеки месец на 15 в 10', '2026-12-15 10:00', 'FREQ=MONTHLY'],
      ['Наем ежемесечно на 20-ти', '2026-12-20 09:00', 'FREQ=MONTHLY'],
      ['Наем в последния ден на всеки месец', '2026-11-30 09:00', 'FREQ=MONTHLY;BYMONTHDAY=-1'],
      ['Наем в края на всеки месец', '2026-11-30 09:00', 'FREQ=MONTHLY;BYMONTHDAY=-1'],
      ['Наем всеки първи понеделник', '2026-12-07 09:00', 'FREQ=MONTHLY;BYDAY=MO;BYSETPOS=1'],
      [
        'Наем в първия понеделник на всеки месец',
        '2026-12-07 09:00',
        'FREQ=MONTHLY;BYDAY=MO;BYSETPOS=1',
      ],
      [
        'Наем всеки последен петък от месеца',
        '2026-11-27 09:00',
        'FREQ=MONTHLY;BYDAY=FR;BYSETPOS=-1',
      ],
      ['Наем всеки втори понеделник', '2026-11-23 09:00', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO'],
      ['Наем всяко тримесечие', '2026-11-21 09:00', 'FREQ=MONTHLY;INTERVAL=3'],
      ['Наем веднъж годишно', '2026-11-21 09:00', 'FREQ=YEARLY'],
      ['Наем всеки декември', '2026-12-01 09:00', 'FREQ=YEARLY'],
      ['Наем всяка година на 29 февруари', '2028-02-29 09:00', 'FREQ=YEARLY'],
      ['Наем всеки 29.02', '2028-02-29 09:00', 'FREQ=YEARLY'],
      ['Наем всеки месец в 15', '2026-11-21 15:00', 'FREQ=MONTHLY'],
    ];

    it.each(rules)('%s', (text, start, recurrence) => {
      const result = parseQuickAdd(text, { language: 'bg', now: NOW });
      expect(result).toMatchObject({ kind: 'event', title: 'Наем', recurrence });
      expect(local(result.start)).toBe(start);
    });

    it('makes a due date of "до"', () => {
      const result = parseQuickAdd('Наем до 5-то число всеки месец', { language: 'bg', now: NOW });
      expect(result).toMatchObject({ kind: 'task', title: 'Наем', recurrence: 'FREQ=MONTHLY' });
      expect(local(result.end)).toBe('2026-12-05 23:59');
    });

    it('keeps the words of a date the user removed', () => {
      const result = parseQuickAdd('Подарък всеки декември 15 в 10', {
        language: 'bg',
        now: NOW,
        ignoreDates: true,
      });
      expect(result).toMatchObject({
        kind: 'task',
        title: 'Подарък всеки декември 15 в 10',
        start: null,
        end: null,
        recurrence: null,
      });
    });
  });

  describe('dates that repeat every year', () => {
    const yearly: [string, string][] = [
      ['Подарък всяка година на 15 декември', '2026-12-15'],
      ['Подарък всяка година на 15-ти декември', '2026-12-15'],
      ['Подарък 25.12 всяка година', '2026-12-25'],
      ['25.12 всяка година Подарък', '2026-12-25'],
      ['Подарък на 25.12 всяка година', '2026-12-25'],
      ['Подарък всяка година на 25.12.', '2026-12-25'],
      ['Подарък ежегодно на 25 декември', '2026-12-25'],
      ['Подарък всеки 15 декември', '2026-12-15'],
      ['Подарък на всеки 15-ти декември', '2026-12-15'],
      ['Подарък всеки 25.12', '2026-12-25'],
      ['Подарък всеки декември 15', '2026-12-15'],
      ['Подарък всеки десември 15', '2026-12-15'],
      ['Всеки декември 15 Подарък', '2026-12-15'],
      ['Подарък всеки декември 15-ти', '2026-12-15'],
      ['Подарък всяка година на декември 15', '2026-12-15'],
      ['Подарък декември 15 всяка година', '2026-12-15'],
      ['Подарък всеки 25.12.', '2026-12-25'],
    ];

    it.each(yearly)('%s (event)', (text, day) =>
      check(text, {
        kind: 'event',
        title: 'Подарък',
        start: `${day} 09:00`,
        end: `${day} 10:00`,
        recurrence: 'FREQ=YEARLY',
      }),
    );

    it.each(yearly)('%s (task)', (text, day) => {
      const result = parseQuickAdd(text, { language: 'bg', now: NOW, preferred: 'task' });
      expect(result).toMatchObject({ kind: 'task', title: 'Подарък', recurrence: 'FREQ=YEARLY' });
      expect(local(result.start)).toBe(`${day} 09:00`);
      expect(result.end).toBeNull();
    });

    it('reads the day after the month', () => {
      const parse = (text: string) => parseQuickAdd(text, { language: 'bg', now: NOW });
      expect(local(parse('Среща декември 15 в 10').start)).toBe('2026-12-15 10:00');
      expect(local(parse('Рожден ден всеки май 5').start)).toBe('2027-05-05 09:00');
      expect(parse('Май 5 души').start).toBeNull();
    });

    it('understands a time and leaves amounts alone', () => {
      check(
        'Подарък всеки 25.12. в 10',
        event('Подарък', '2026-12-25 10:00', '2026-12-25 11:00', { recurrence: 'FREQ=YEARLY' }),
      );
      expect(
        parseQuickAdd('Тичане всеки 1.5 часа', { language: 'bg', now: NOW }).recurrence,
      ).toBeNull();
    });
  });

  describe('around daylight saving time', () => {
    /** Събота, 24 октомври 2026, 10:00 (EEST); часовникът се връща в неделя в 04:00. */
    const autumn = new Date(2026, 9, 24, 10, 0);
    /** Събота, 27 март 2027, 10:00 (EET); часовникът се мести напред в неделя в 03:00. */
    const spring = new Date(2027, 2, 27, 10, 0);

    it('keeps the wall-clock time on the day after the change', () => {
      const result = parseQuickAdd('Обади се утре в 15', { language: 'bg', now: autumn });
      expect(result.start!.toISOString()).toBe('2026-10-25T13:00:00.000Z');
      expect(result.end!.toISOString()).toBe('2026-10-25T14:00:00.000Z');
      const next = parseQuickAdd('Обяд утре в 11', { language: 'bg', now: spring });
      expect(next.start!.toISOString()).toBe('2027-03-28T08:00:00.000Z');
    });

    it('counts hours as elapsed time', () => {
      const result = parseQuickAdd('Провери след 24 часа', { language: 'bg', now: autumn });
      expect(result.start!.getTime() - autumn.getTime()).toBe(24 * 3600_000);
    });

    it('places a weekly repetition in the week of the change', () => {
      check(
        'Плуване всеки понеделник в 7',
        event('Плуване', '2026-10-26 07:00', '2026-10-26 08:00', {
          recurrence: 'FREQ=WEEKLY;BYDAY=MO',
        }),
        autumn,
      );
    });

    it('ends an event one real hour later across the change', () => {
      const result = parseQuickAdd('Нощна смяна утре в 2:30', { language: 'bg', now: autumn });
      expect(local(result.start)).toBe('2026-10-25 02:30');
      expect(result.end!.getTime() - result.start!.getTime()).toBe(3600_000);
    });

    it('moves days across the change by calendar days', () => {
      check('Преглед след 3 дни', event('Преглед', '2026-10-27 09:00', '2026-10-27 10:00'), autumn);
    });
  });

  describe('month and year boundaries', () => {
    it('clamps a month later to the end of a shorter month', () => {
      const january31 = new Date(2026, 0, 31, 12);
      check('Плати след месец', event('Плати', '2026-02-28 09:00', '2026-02-28 10:00'), january31);
      check('Плати утре', event('Плати', '2026-02-01 09:00', '2026-02-01 10:00'), january31);
      check(
        'Плати след месец',
        event('Плати', '2028-02-29 09:00', '2028-02-29 10:00'),
        new Date(2028, 0, 31, 12),
      );
    });

    it('moves to the next year', () => {
      const newYearsEve = new Date(2026, 11, 31, 20);
      check(
        'Закуска утре в 11',
        event('Закуска', '2027-01-01 11:00', '2027-01-01 12:00'),
        newYearsEve,
      );
      check(
        'Фойерверки в полунощ',
        event('Фойерверки', '2027-01-01 00:00', '2027-01-01 01:00'),
        newYearsEve,
      );
      check(
        'Купон на 1 януари',
        event('Купон', '2027-01-01 09:00', '2027-01-01 10:00'),
        newYearsEve,
      );
      check('Отчет на 30.12', event('Отчет', '2027-12-30 09:00', '2027-12-30 10:00'), newYearsEve);
    });
  });
});
