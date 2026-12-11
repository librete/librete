import { describe, expect, it } from 'vitest';

import { toQuickAddInput } from './to-input';
import { QuickAddResult } from './types';

const base: QuickAddResult = {
  kind: 'event',
  title: ' Standup ',
  text: '',
  start: new Date('2030-05-06T07:00:00Z'),
  end: new Date('2030-05-06T08:00:00Z'),
  hasTime: true,
  category: null,
  unknownCategory: null,
  location: 'Office',
  priority: '',
  recurrence: 'FREQ=WEEKLY;BYDAY=MO',
};

describe('toQuickAddInput', () => {
  it('makes an event with the default reminders', () => {
    expect(toQuickAddInput({ ...base, recurrence: null }, 3, [15])).toEqual({
      kind: 'event',
      input: {
        name: 'Standup',
        category: 3,
        start_date: '2030-05-06T07:00:00.000Z',
        end_date: '2030-05-06T08:00:00.000Z',
        location: 'Office',
        description: '',
        reminders: [15],
      },
    });
  });

  it('sends the repetition as recurrence (events) or repeat (tasks)', () => {
    expect(toQuickAddInput(base, 3, []).input).toMatchObject({
      recurrence: 'FREQ=WEEKLY;BYDAY=MO',
    });
    const task = { ...base, kind: 'task' as const, start: null };
    expect(toQuickAddInput(task, 3, []).input).toMatchObject({
      repeat: 'FREQ=WEEKLY;BYDAY=MO',
    });
    const single = { ...base, recurrence: null };
    expect(toQuickAddInput(single, 3, []).input).not.toHaveProperty('recurrence');
  });

  it('makes a task with a due date and priority', () => {
    const task = {
      ...base,
      kind: 'task' as const,
      start: null,
      priority: 'high' as const,
      recurrence: null,
    };
    expect(toQuickAddInput(task, 1, [15])).toEqual({
      kind: 'task',
      input: {
        name: 'Standup',
        category: 1,
        parent: null,
        start_date: null,
        end_date: '2030-05-06T08:00:00.000Z',
        description: 'Office',
        priority: 'high',
        status: 'active',
      },
    });
  });

  it('makes a note whose text defaults to its name', () => {
    expect(toQuickAddInput({ ...base, kind: 'note', title: 'Books' }, 2, [])).toEqual({
      kind: 'note',
      input: { name: 'Books', category: 2, text: 'Books' },
    });
  });
});
