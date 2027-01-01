export type Language = 'en' | 'bg';
export type Priority = '' | 'high' | 'medium' | 'low';
export type TaskStatus = 'active' | 'finished';
export type RepeatFrom = 'due' | 'completion';

export type CategoryRole = 'owner' | 'editor' | 'viewer';

export interface User {
  id: number;
  email: string;
  /** Optional name others can share categories with; null when not chosen. */
  username?: string | null;
  first_name: string;
  last_name: string;
  language: Language;
  /** Minutes before an event's start; used for new events. */
  default_reminders: number[];
  /** Minutes before a task's due date; used for new tasks. */
  default_task_reminders?: number[];
  /** IANA time zone, used for times in reminders sent by the server. */
  time_zone: string;
  date_joined: string;
}

export interface Entity {
  id: number;
  name: string;
  created_at: string;
  updated_at: string;
  /** Increases with every change on the server (optimistic concurrency, `If-Match`). */
  version?: number;
  /** Random id given by the device that created the item (idempotent creates). */
  client_id?: string | null;
}

export interface Category extends Entity {
  description: string;
  /** `#rrggbb` or null (no colour). Missing in data stored before colours existed. */
  color?: string | null;
  /** Finished tasks are deleted after this many days; null = kept. Missing in older data. */
  delete_finished_after?: number | null;
  events_count: number;
  notes_count: number;
  tasks_count: number;
  /** The user's access. This and the fields below are missing in data stored before sharing. */
  role?: CategoryRole;
  /** Whose category it is, when it is someone else's. Its series repeat in their time zone. */
  owner?: { name: string; time_zone: string } | null;
  /** Others have access to it. */
  shared?: boolean;
  /** The user gets no reminders for its items. */
  muted?: boolean;
}

/** Named `CalendarEvent` to avoid clashing with the DOM `Event` type. */
export interface CalendarEvent extends Entity {
  category: number;
  start_date: string;
  end_date: string;
  location: string;
  description: string;
  /** Minutes before the start at which to remind. */
  reminders: number[];
  /** RRULE body (`FREQ=WEEKLY;BYDAY=MO`) for a series, else null. */
  recurrence?: string | null;
  /** Skipped occurrence starts (ISO, UTC). */
  exdates?: string[];
  /** Set on an override: the series one of whose occurrences this event replaces. */
  recurrence_parent?: number | null;
  /** The original start of the occurrence an override replaces. */
  original_start?: string | null;
  /** In `expand=1` lists: original start of this occurrence, else null. */
  occurrence_start?: string | null;
  /** In `expand=1` lists: an occurrence generated from a series (`id` is the series). */
  is_occurrence?: boolean;
}

export interface Note extends Entity {
  category: number;
  text: string;
}

export interface Task extends Entity {
  category: number;
  parent: number | null;
  start_date: string | null;
  end_date: string | null;
  description: string;
  priority: Priority;
  status: TaskStatus;
  /** When it was finished; null while active, or when that isn't known. */
  finished_at?: string | null;
  /** RRULE body: finishing the task creates the next one. */
  repeat?: string | null;
  /** What the next one's due date is counted from; `completion` needs a plain interval. */
  repeat_from?: RepeatFrom;
  /** Order among the tasks with the same parent; read it with `positionOf`. */
  position?: number;
  /** Minutes before the due date (`end_date`, else `start_date`). */
  reminders?: number[];
}

type Input<T> = Omit<
  T,
  | 'id'
  | 'created_at'
  | 'updated_at'
  | 'version'
  | 'client_id'
  | 'occurrence_start'
  | 'is_occurrence'
>;
export type CategoryInput = Pick<
  Category,
  'name' | 'description' | 'color' | 'delete_finished_after'
>;
export type CalendarEventInput = Input<CalendarEvent>;
export type NoteInput = Input<Note>;
export type TaskInput = Input<Task>;

export interface Page<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}

export interface Stats {
  year: number;
  totals: {
    categories: number;
    events: number;
    notes: number;
    tasks: number;
    active_tasks: number;
  };
  monthly: { events: number[]; notes: number[]; tasks: number[] };
}
