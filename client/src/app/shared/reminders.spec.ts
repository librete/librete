import { describe, expect, it } from 'vitest';

import { REMINDER_OPTIONS, normalizeReminders, reminderLabel } from './reminders';

describe('reminders', () => {
  it('describes offsets in the largest whole unit', () => {
    expect(reminderLabel(0)).toEqual({ key: 'reminders.atStart' });
    expect(reminderLabel(15)).toEqual({ key: 'reminders.minutes', params: { count: 15 } });
    expect(reminderLabel(90)).toEqual({ key: 'reminders.minutes', params: { count: 90 } });
    expect(reminderLabel(120)).toEqual({ key: 'reminders.hours', params: { count: 2 } });
    expect(reminderLabel(2880)).toEqual({ key: 'reminders.days', params: { count: 2 } });
    expect(reminderLabel(10080)).toEqual({ key: 'reminders.weeks', params: { count: 1 } });
  });

  it('says "at the due time" for tasks', () => {
    expect(reminderLabel(0, 'task')).toEqual({ key: 'reminders.atDue' });
    expect(reminderLabel(60, 'task')).toEqual({ key: 'reminders.hours', params: { count: 1 } });
  });

  it('normalizes like the API: unique, earliest first', () => {
    expect(normalizeReminders([15, 1440, 15, 0])).toEqual([1440, 15, 0]);
  });

  it('offers options the API accepts', () => {
    expect(REMINDER_OPTIONS.every((m) => m >= 0 && m <= 40320)).toBe(true);
  });
});
