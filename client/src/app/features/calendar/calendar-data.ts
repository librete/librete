import type { EventInput } from '@fullcalendar/angular';

import { CalendarEvent, Category, Task } from '../../core/models';
import { PagedQuery, QueryParams } from '../../core/paged-query';
import { occurrenceKey, type EventsStore } from '../../core/stores';
import { SyncMarker } from '../../core/sync-markers.service';
import { categoryColor, contrastColor } from '../../shared/colors';

/** Events per request when loading a visible range (every page is loaded). */
export const RANGE_PAGE_SIZE = 100;
const HOUR = 60 * 60 * 1000;

/** The calendar views (FullCalendar view names), as offered in the view switcher. */
export const CALENDAR_VIEWS = {
  month: 'dayGridMonth',
  week: 'timeGridWeek',
  day: 'timeGridDay',
  agenda: 'listWeek',
} as const;
export type CalendarViewName = keyof typeof CALENDAR_VIEWS;
export type CalendarViewType = (typeof CALENDAR_VIEWS)[CalendarViewName];

export function viewName(type: string): CalendarViewName | undefined {
  return (Object.keys(CALENDAR_VIEWS) as CalendarViewName[]).find(
    (name) => CALENDAR_VIEWS[name] === type,
  );
}

/** Month on wide screens, agenda on phones. */
export function defaultView(width: number): CalendarViewType {
  return width >= 768 ? CALENDAR_VIEWS.month : CALENDAR_VIEWS.agenda;
}

/**
 * API filters for the events overlapping [start, end): those that start before the end of the
 * range and end after its start, soonest first. Series are expanded on the device instead
 * (`EventsStore.occurrencesIn`), so their stored rows from this query are not shown.
 */
export function rangeParams(start: Date, end: Date): QueryParams {
  return {
    start_date__lte: end.toISOString(),
    end_date__gte: start.toISOString(),
    ordering: 'start_date',
  };
}

/** Client-side counterpart of `rangeParams` (edited events leave ranges they left). */
export function overlapsRange(
  item: { start_date: string | null; end_date: string | null },
  start: Date,
  end: Date,
): boolean {
  const from = item.start_date ?? item.end_date;
  const until = item.end_date ?? item.start_date;
  if (!from || !until) return false;
  return new Date(from).getTime() <= end.getTime() && new Date(until).getTime() >= start.getTime();
}

/**
 * Points `query` at the range and loads every page of it (from the server, or from the device
 * when the server is unreachable — see PagedQuery/ResourceStore.fetchPage).
 */
export async function loadRange(
  query: PagedQuery<CalendarEvent>,
  start: Date,
  end: Date,
): Promise<void> {
  await query.setParams(rangeParams(start, end));
  await loadRemainingPages(query);
}

/** Loads the remaining pages of a query (e.g. after the store reloaded only the first one). */
export async function loadRemainingPages(query: PagedQuery<CalendarEvent>): Promise<void> {
  while (query.hasMore()) {
    const before = query.items().length;
    await query.loadMore();
    // A superseded reload or an empty page: stop rather than loop.
    if (query.items().length === before) break;
  }
}

/** What a calendar entry stands for (FullCalendar `extendedProps`). */
export interface EntryRef {
  kind: 'events' | 'tasks';
  id: number;
  /** For an occurrence of a series: its original start (ISO). */
  occurrence?: string;
}

/** A FullCalendar entry for an event, in its category's colour. */
export function eventEntry(
  event: CalendarEvent,
  category: Category | undefined,
  marker: SyncMarker = null,
): EventInput {
  const color = categoryColor(category);
  const occurrence = event.is_occurrence ? (event.occurrence_start ?? undefined) : undefined;
  return {
    id: `events:${occurrenceKey(event)}`,
    title: event.name,
    start: event.start_date,
    end: event.end_date,
    allDay: false,
    // Moving one occurrence needs the "this event / following / all" choice (event page).
    ...(occurrence || category?.role === 'viewer' ? { editable: false } : {}),
    ...(color ? { color, contrastColor: contrastColor(color) } : {}),
    className: [
      'entry-event',
      occurrence ? 'entry-occurrence' : '',
      marker ? `entry-${marker}` : '',
    ]
      .filter(Boolean)
      .join(' '),
    extendedProps: { kind: 'events', id: event.id, occurrence } satisfies EntryRef,
  };
}

/**
 * A FullCalendar entry for a task with a date (start, or only an end/due date). Tasks are not
 * rescheduled by dragging: their dates are optional and edited in the task form.
 */
export function taskEntry(task: Task, category: Category | undefined): EventInput | null {
  const start = task.start_date ?? task.end_date;
  if (!start) return null;
  const color = categoryColor(category);
  const end = task.start_date && task.end_date ? task.end_date : null;
  return {
    id: `tasks:${task.id}`,
    title: task.name,
    start,
    ...(end && new Date(end) > new Date(start) ? { end } : {}),
    allDay: false,
    editable: false,
    ...(color ? { color, contrastColor: contrastColor(color) } : {}),
    className: ['entry-task', task.status === 'finished' ? 'entry-finished' : '']
      .filter(Boolean)
      .join(' '),
    extendedProps: { kind: 'tasks', id: task.id } satisfies EntryRef,
  };
}

/**
 * The new dates of a dragged or resized event. FullCalendar may leave `end` empty (an event
 * shown with the default duration); the event then keeps its duration.
 */
export function rescheduled(
  event: Pick<CalendarEvent, 'start_date' | 'end_date'>,
  start: Date,
  end: Date | null,
): Pick<CalendarEvent, 'start_date' | 'end_date'> {
  const duration = new Date(event.end_date).getTime() - new Date(event.start_date).getTime();
  return {
    start_date: start.toISOString(),
    end_date: (end ?? new Date(start.getTime() + Math.max(duration, 0))).toISOString(),
  };
}

/**
 * Saves a drag or resize: an ordinary `update()` of the dates, so it works offline (queued in
 * the outbox) and is conflict-checked with `If-Match`. Throws when the server rejects it (the
 * calendar then reverts the move).
 */
export async function rescheduleEvent(
  store: Pick<EventsStore, 'get' | 'update'>,
  id: number,
  start: Date,
  end: Date | null,
): Promise<CalendarEvent> {
  const event = await store.get(id);
  return store.update(event.id, rescheduled(event, start, end));
}

/**
 * Where tapping an empty slot starts a new event: the slot's time, or 9:00 on a day tapped in
 * the month view (all-day cells).
 */
export function slotStart(date: Date, allDay: boolean): Date {
  if (!allDay) return date;
  const start = new Date(date);
  start.setHours(9, 0, 0, 0);
  return start;
}

/** The event form's prefilled dates for `?start=<iso>`: that start and one hour later. */
export function prefilledDates(start: string | undefined): { start: Date; end: Date } | null {
  if (!start) return null;
  const date = new Date(start);
  if (Number.isNaN(date.getTime())) return null;
  return { start: date, end: new Date(date.getTime() + HOUR) };
}
