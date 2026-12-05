import { Pipe, PipeTransform, inject } from '@angular/core';

import { LanguageService } from '../core/language.service';

const FORMATS: Record<string, Intl.DateTimeFormatOptions> = {
  short: { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' },
  medium: { dateStyle: 'medium', timeStyle: 'short' },
  date: { dateStyle: 'medium' },
  long: { dateStyle: 'full', timeStyle: 'short' },
};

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
      this.cache = {
        key,
        result: new Intl.DateTimeFormat(locale, FORMATS[format]).format(new Date(value)),
      };
    }
    return this.cache.result;
  }
}
