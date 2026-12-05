import { Pipe, PipeTransform, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';

import { LanguageService } from '../core/language.service';

/** Offered reminder offsets, in minutes before the start of an event. */
export const REMINDER_OPTIONS = [0, 5, 15, 30, 60, 120, 1440, 2880, 10080];
/** Used when the user has not chosen default reminders (matches the API default). */
export const DEFAULT_REMINDERS = [15];

const HOUR = 60;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/** Translation key and parameters describing a reminder offset. */
export function reminderLabel(minutes: number): { key: string; params?: { count: number } } {
  if (minutes === 0) return { key: 'reminders.atStart' };
  if (minutes % WEEK === 0) return { key: 'reminders.weeks', params: { count: minutes / WEEK } };
  if (minutes % DAY === 0) return { key: 'reminders.days', params: { count: minutes / DAY } };
  if (minutes % HOUR === 0) return { key: 'reminders.hours', params: { count: minutes / HOUR } };
  return { key: 'reminders.minutes', params: { count: minutes } };
}

/** Sorted from the earliest reminder (largest offset) to the latest, without duplicates. */
export function normalizeReminders(minutes: readonly number[]): number[] {
  return [...new Set(minutes)].sort((a, b) => b - a);
}

/** `{{ 15 | reminder }}` → "15 minutes before" in the current language. */
@Pipe({ name: 'reminder', pure: false })
export class ReminderPipe implements PipeTransform {
  private readonly translate = inject(TranslateService);
  private readonly language = inject(LanguageService);

  transform(minutes: number): string {
    this.language.current(); // re-evaluate on language change
    const { key, params } = reminderLabel(minutes);
    return this.translate.instant(key, params);
  }
}
