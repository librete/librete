import { Language, Priority } from '../../core/models';
import { BULGARIAN } from './grammar-bg';
import { ENGLISH } from './grammar-en';
import { addDays, atTime, startOfDay } from './scanner';
import { Grammar, QuickAddResult, QuickKind, Span } from './types';

/** Time of an event given only a day ("Dentist tomorrow"). */
export const DEFAULT_EVENT_HOUR = 9;
/** Length of an event without an end. */
export const DEFAULT_EVENT_MINUTES = 60;
/** How far ahead the first day of a repetition can be (29 February: 8 years around 2100). */
const MAX_DAYS_AHEAD = 366 * 8 + 1;
/** Longest note name taken from the text; the full text is the note's body. */
export const NOTE_NAME_LENGTH = 80;

const GRAMMARS: Record<Language, Grammar> = { en: ENGLISH, bg: BULGARIAN };

const PREFIXES: [RegExp, QuickKind][] = [
  [/^\s*(?:note|бележка)\s*:\s*/iu, 'note'],
  [/^\s*(?:task|todo|задача)\s*:\s*/iu, 'task'],
  [/^\s*(?:event|събитие)\s*:\s*/iu, 'event'],
];

const PRIORITIES: Record<string, Priority> = {
  high: 'high',
  medium: 'medium',
  med: 'medium',
  low: 'low',
  висок: 'high',
  висока: 'high',
  среден: 'medium',
  средна: 'medium',
  нисък: 'low',
  ниска: 'low',
};
const PRIORITY = new RegExp(
  `(?<!\\S)!(${Object.keys(PRIORITIES).join('|')})(?![\\p{L}\\p{N}])`,
  'iu',
);
const TAG = /(?<![\p{L}\p{N}_])#([\p{L}\p{N}_-]+)/gu;
const LOCATION = /(?<!\S)@/u;

/** Words left over when the date around them was taken out ("Lunch at", "Среща на"). */
const DANGLING = /^(?:at|on|by|in|from|until|till|due|в|във|на|до|от|около|към)$/iu;

export interface QuickAddOptions {
  language: Language;
  now?: Date;
  /** Categories `#name` can refer to (matched case-insensitively). */
  categories?: readonly { id: number; name: string }[];
  /** Type when the input has no prefix (the list the field is on). */
  preferred?: QuickKind;
  /** Type chosen in the preview: wins over a prefix. */
  forced?: QuickKind;
  /** The user removed the date: its words and the repetition stay in the title. */
  ignoreDates?: boolean;
}

/** The input with parts taken out (removed) or protected from date parsing (hidden). */
class Input {
  private readonly removed: boolean[];
  private readonly hidden: boolean[];

  constructor(readonly text: string) {
    this.removed = new Array(text.length).fill(false);
    this.hidden = new Array(text.length).fill(false);
  }

  remove([from, to]: Span) {
    for (let i = from; i < to; i++) this.removed[i] = true;
  }

  hide([from, to]: Span) {
    for (let i = from; i < to; i++) this.hidden[i] = true;
  }

  isRemoved(index: number) {
    return this.removed[index];
  }

  /** The text for the date and recurrence grammars: taken parts are blanked out. */
  masked(): string {
    return [...this.text]
      .map((char, i) => (this.removed[i] || this.hidden[i] ? ' ' : char))
      .join('');
  }

  /** What is left (the title). */
  rest(): string {
    return [...this.text].map((char, i) => (this.removed[i] ? ' ' : char)).join('');
  }
}

function cleanTitle(text: string): string {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  while (words.length && DANGLING.test(words.at(-1)!)) words.pop();
  while (words.length && DANGLING.test(words[0])) words.shift();
  return words
    .join(' ')
    .replace(/\s+([,.;:!?])(?=\s|$)/g, '$1')
    .replace(/^[\s,;:–-]+|[\s,;:–-]+$/g, '');
}

function findCategory(input: Input, categories: QuickAddOptions['categories'] = []) {
  const byLength = [...categories].sort((a, b) => b.name.length - a.name.length);
  let category: { id: number; name: string } | null = null;
  let unknown: string | null = null;
  for (const match of input.text.matchAll(TAG)) {
    const from = match.index;
    if (input.isRemoved(from)) continue;
    const after = input.text.slice(from + 1);
    const known: { id: number; name: string } | undefined = category
      ? undefined
      : byLength.find(
          (candidate) =>
            after.slice(0, candidate.name.length).toLocaleLowerCase() ===
              candidate.name.toLocaleLowerCase() &&
            !/^[\p{L}\p{N}]/u.test(after.slice(candidate.name.length)),
        );
    if (known) {
      category = { id: known.id, name: known.name };
      input.remove([from, from + 1 + known.name.length]);
    } else {
      // Unknown (or a second) tag: stays in the title, but is no date.
      if (!category && !unknown) unknown = match[1];
      input.hide([from, from + match[0].length]);
    }
  }
  return { category, unknown: category ? null : unknown };
}

/** `@place` up to the next `#` or `!` (or the end). */
function findLocation(input: Input): string {
  const match = LOCATION.exec(input.text);
  if (!match || input.isRemoved(match.index)) return '';
  const from = match.index;
  let to = input.text.length;
  for (let i = from + 1; i < input.text.length; i++) {
    if ((input.text[i] === '#' || input.text[i] === '!') && /\s/.test(input.text[i - 1])) {
      to = i;
      break;
    }
  }
  input.remove([from, to]);
  return input.text.slice(from + 1, to).trim();
}

function findPriority(input: Input): Priority {
  const match = PRIORITY.exec(input.text);
  if (!match || input.isRemoved(match.index)) return '';
  input.remove([match.index, match.index + match[0].length]);
  return PRIORITIES[match[1].toLocaleLowerCase()];
}

/** The next full hour (start of an event typed without a date). */
function nextFullHour(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1);
}

/**
 * Parses a quick add line such as "Dentist tomorrow 15:00 @NDK #Personal" (an event),
 * "Buy paint by Friday !high" (a task) or "Note: book list" (a note). Works offline.
 *
 * - "note:"/"бележка:", "task:"/"задача:", "event:"/"събитие:" choose the type;
 * - otherwise a due date ("by Friday", "до петък") or a priority makes a task, another
 *   date or a repetition makes an event, and anything else is a task;
 * - `#category`, `@location` (up to the next # or !), `!high`/`!висок`;
 * - "every Monday"/"всеки понеделник" give an RRULE in `recurrence`, and so do dates:
 *   "every year on December 15", "25.12 every year", "every 25.12"/"всеки 25.12".
 */
export function parseQuickAdd(line: string, options: QuickAddOptions): QuickAddResult {
  const now = options.now ?? new Date();
  const grammar = GRAMMARS[options.language] ?? ENGLISH;
  const input = new Input(line);

  let forced: QuickKind | null = options.forced ?? null;
  for (const [pattern, kind] of PREFIXES) {
    const match = pattern.exec(line);
    if (match) {
      forced ??= kind;
      input.remove([0, match[0].length]);
      break;
    }
  }
  forced ??= options.preferred ?? null;

  const { category, unknown } = findCategory(input, options.categories);

  if (forced === 'note') {
    const body = input.rest().trim();
    const firstLine = cleanTitle(body.split('\n')[0]);
    const title =
      firstLine.length > NOTE_NAME_LENGTH
        ? `${firstLine.slice(0, NOTE_NAME_LENGTH).replace(/\s+\S*$/, '')}…`
        : firstLine;
    return {
      kind: 'note',
      title,
      text: body.replace(/[ \t]+/g, ' ').trim(),
      start: null,
      end: null,
      hasTime: false,
      category,
      unknownCategory: unknown,
      location: '',
      priority: '',
      recurrence: null,
    };
  }

  const location = findLocation(input);
  const priority = findPriority(input);
  const recurrence = options.ignoreDates ? null : grammar.recurrence(input.masked());
  recurrence?.spans.forEach((span) => input.remove(span));
  const date = options.ignoreDates
    ? null
    : grammar.dates(input.masked(), now, recurrence?.rrule.startsWith('FREQ=YEARLY'));
  date?.spans.forEach((span) => input.remove(span));

  const kind: QuickKind =
    forced ??
    (date?.due || recurrence?.due || priority ? 'task' : date || recurrence ? 'event' : 'task');

  // Start and length of what was understood.
  let start = date?.start ?? null;
  const hasTime = date?.hasTime ?? false;
  const duration =
    date?.end && start ? date.end.getTime() - start.getTime() : DEFAULT_EVENT_MINUTES * 60_000;
  if (start && date && !date.hasDay && hasTime && start < now) {
    // A time that has passed today means tomorrow.
    start = atTime(addDays(start, 1), start.getHours(), start.getMinutes());
  }
  const weekdays = recurrence?.weekdays ?? [];
  const fallsOn =
    recurrence?.on ?? (weekdays.length ? (day: Date) => weekdays.includes(day.getDay()) : null);
  if (fallsOn && !date?.hasDay) {
    // "every Monday 10:00": the first Monday (today if it is still to come).
    const today = startOfDay(now);
    for (let i = 0; i < MAX_DAYS_AHEAD; i++) {
      const day = addDays(today, i);
      if (!fallsOn(day)) continue;
      const candidate = hasTime ? atTime(day, start!.getHours(), start!.getMinutes()) : day;
      const first = hasTime ? candidate : kind === 'event' ? atTime(day, DEFAULT_EVENT_HOUR) : null;
      if (i > 0 || !first || first >= now) {
        start = candidate;
        break;
      }
    }
  }
  if (!start && recurrence) start = startOfDay(now);

  let end: Date | null = null;
  if (kind === 'event') {
    if (!start) start = nextFullHour(now);
    else if (!hasTime) start = atTime(start, DEFAULT_EVENT_HOUR);
    if (!date?.hasDay && !fallsOn && start < now) {
      // A repetition without a day whose first time today has passed starts tomorrow.
      start = atTime(addDays(start, 1), start.getHours(), start.getMinutes());
    }
    end = new Date(start.getTime() + duration);
  } else if (start && (date?.due || date === null)) {
    // A due date; without a time, the end of that day.
    end = hasTime ? start : atTime(start, 23, 59);
    start = null;
  } else if (start && !hasTime) {
    start = atTime(start, DEFAULT_EVENT_HOUR);
  }

  return {
    kind,
    title: cleanTitle(input.rest()),
    text: '',
    start,
    end,
    hasTime,
    dateFound: Boolean(date || recurrence),
    category,
    unknownCategory: unknown,
    location,
    priority,
    recurrence: recurrence?.rrule ?? null,
  };
}
