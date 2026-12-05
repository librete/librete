import { RECURRENCE_SUPPORTED } from '../../core/features';
import { CalendarEventInput, NoteInput, TaskInput } from '../../core/models';
import { QuickAddResult } from './types';

export type QuickAddInput =
  | { kind: 'event'; input: CalendarEventInput }
  | { kind: 'task'; input: TaskInput }
  | { kind: 'note'; input: NoteInput };

/**
 * Store input for a (possibly edited) quick add result. The repetition is sent as
 * `recurrence` (events) / `repeat` (tasks) only when the API supports it.
 */
export function toQuickAddInput(
  result: QuickAddResult,
  category: number,
  reminders: number[],
  recurrenceSupported = RECURRENCE_SUPPORTED,
): QuickAddInput {
  const name = result.title.trim();
  const repetition = recurrenceSupported && result.recurrence ? result.recurrence : null;
  switch (result.kind) {
    case 'note':
      return { kind: 'note', input: { name, category, text: result.text.trim() || name } };
    case 'event': {
      const start = result.start ?? new Date();
      const end =
        result.end && result.end > start ? result.end : new Date(start.getTime() + 3600_000);
      const input: CalendarEventInput = {
        name,
        category,
        start_date: start.toISOString(),
        end_date: end.toISOString(),
        location: result.location,
        description: '',
        reminders,
      };
      return {
        kind: 'event',
        input: repetition ? ({ ...input, recurrence: repetition } as CalendarEventInput) : input,
      };
    }
    case 'task': {
      const input: TaskInput = {
        name,
        category,
        parent: null,
        start_date: result.start?.toISOString() ?? null,
        end_date: result.end?.toISOString() ?? null,
        // Tasks have no location field: keep it in the description.
        description: result.location,
        priority: result.priority,
        status: 'active',
      };
      return {
        kind: 'task',
        input: repetition ? ({ ...input, repeat: repetition } as TaskInput) : input,
      };
    }
  }
}
