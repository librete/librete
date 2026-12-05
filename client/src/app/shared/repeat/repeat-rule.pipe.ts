import { Pipe, PipeTransform, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';

import { LanguageService } from '../../core/language.service';
import { deviceTimeZone } from './repeat-picker';
import { describeRule } from './repeat-rule';

/** `{{ event.recurrence | repeatRule }}` → "Every week on Mon" in the current language. */
@Pipe({ name: 'repeatRule', pure: false })
export class RepeatRulePipe implements PipeTransform {
  private readonly translate = inject(TranslateService);
  private readonly language = inject(LanguageService);

  transform(rule: string | null | undefined, timeZone = deviceTimeZone()): string {
    if (!rule) return '';
    const locale = this.language.current() === 'bg' ? 'bg-BG' : 'en-GB';
    return describeRule(
      rule,
      locale,
      (key, params) => this.translate.instant(key, params),
      timeZone,
    );
  }
}
