import { Pipe, PipeTransform, inject } from '@angular/core';

import { LanguageService } from '../core/language.service';

const FORMATS: Record<string, Intl.DateTimeFormatOptions> = {
  short: { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' },
  medium: { dateStyle: 'medium', timeStyle: 'short' },
  date: { dateStyle: 'medium' },
  long: { dateStyle: 'full', timeStyle: 'short' },
  day: { day: 'numeric' },
  month: { month: 'short' },
  year: { year: 'numeric' },
  today: { weekday: 'long', day: 'numeric', month: 'long' },
  time: { weekday: 'short', hour: '2-digit', minute: '2-digit' },
};

/** Whether a date needs its year to be clear: `short` ones show it only then. */
export function isOtherYear(value: string): boolean {
  return new Date(value).getFullYear() !== new Date().getFullYear();
}

/** Formats an ISO timestamp in the current UI language: `{{ value | localDate: 'medium' }}`. */
@Pipe({ name: 'localDate', pure: false })
export class LocalDatePipe implements PipeTransform {
  private readonly language = inject(LanguageService);
  private cache = { key: '', result: '' };

  transform(value: string | null | undefined, format: keyof typeof FORMATS = 'medium'): string {
    if (!value) {
      return '';
    }
    const key = `${value}|${format}|${this.language.current()}`;
    if (key !== this.cache.key) {
      const locale = this.language.current() === 'bg' ? 'bg-BG' : 'en-GB';
      const options =
        format === 'short' && isOtherYear(value)
          ? { ...FORMATS['short'], year: 'numeric' as const }
          : FORMATS[format];
      const date = new Date(value);
      let result = new Intl.DateTimeFormat(locale, options).format(date);
      // On their own, Bulgarian short months are numbers ("01") and years get "г.".
      if (format === 'month' && locale === 'bg-BG') {
        result = new Intl.DateTimeFormat(locale, { month: 'long' }).format(date).slice(0, 3);
      } else if (format === 'year') {
        result = String(date.getFullYear());
      }
      this.cache = { key, result };
    }
    return this.cache.result;
  }
}

/**
 * Formats a period without repeating what both ends share, e.g. "Sat 10:00–12:00":
 * `{{ event | period: 'time' }}`.
 */
@Pipe({ name: 'period', pure: false })
export class PeriodPipe implements PipeTransform {
  private readonly language = inject(LanguageService);
  private cache = { key: '', result: '' };

  transform(
    { start_date, end_date }: { start_date: string; end_date: string },
    format: keyof typeof FORMATS = 'long',
  ): string {
    const key = `${start_date}|${end_date}|${format}|${this.language.current()}`;
    if (key !== this.cache.key) {
      const locale = this.language.current() === 'bg' ? 'bg-BG' : 'en-GB';
      const formatter = new Intl.DateTimeFormat(locale, FORMATS[format]);
      this.cache = {
        key,
        result: formatter.formatRange(new Date(start_date), new Date(end_date)),
      };
    }
    return this.cache.result;
  }
}
