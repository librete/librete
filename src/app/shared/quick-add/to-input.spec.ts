import { describe, expect, it } from 'vitest';

import { describeRule } from './describe-rule';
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
    expect(toQuickAddInput(base, 3, [15], false)).toEqual({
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

  it('sends the repetition only when the API supports it', () => {
    expect(toQuickAddInput(base, 3, [], true).input).toMatchObject({
      recurrence: 'FREQ=WEEKLY;BYDAY=MO',
    });
    expect(toQuickAddInput(base, 3, [], false).input).not.toHaveProperty('recurrence');
    const task = { ...base, kind: 'task' as const, start: null };
    expect(toQuickAddInput(task, 3, [], true).input).toMatchObject({
      repeat: 'FREQ=WEEKLY;BYDAY=MO',
    });
    expect(toQuickAddInput(task, 3, [], false).input).not.toHaveProperty('repeat');
  });

  it('makes a task with a due date and priority', () => {
    const task = { ...base, kind: 'task' as const, start: null, priority: 'high' as const };
    expect(toQuickAddInput(task, 1, [15], false)).toEqual({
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
    expect(toQuickAddInput({ ...base, kind: 'note', title: 'Books' }, 2, [], false)).toEqual({
      kind: 'note',
      input: { name: 'Books', category: 2, text: 'Books' },
    });
  });
});

describe('describeRule', () => {
  const translate = (key: string, params?: object) => `${key}${JSON.stringify(params ?? {})}`;

  it('names the frequency, interval and weekdays', () => {
    expect(describeRule('FREQ=DAILY;INTERVAL=3', 'en-GB', translate)).toBe(
      'quickAdd.rule.daily{"count":3}',
    );
    expect(describeRule('FREQ=WEEKLY;BYDAY=MO,WE', 'en-GB', translate)).toBe(
      'quickAdd.rule.onDays{"rule":"quickAdd.rule.weekly{\\"count\\":1}","days":"Mon, Wed"}',
    );
  });
});
