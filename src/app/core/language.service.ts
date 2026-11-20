import { DOCUMENT } from '@angular/common';
import { Injectable, inject, signal } from '@angular/core';
import { Preferences } from '@capacitor/preferences';
import { TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';

import { Language } from './models';

const KEY = 'language';

export const LANGUAGES: { code: Language; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'bg', label: 'Български' },
];

export function isLanguage(value: unknown): value is Language {
  return LANGUAGES.some((language) => language.code === value);
}

/** The UI language: saved choice, else the device language, else English. */
@Injectable({ providedIn: 'root' })
export class LanguageService {
  private readonly translate = inject(TranslateService);
  private readonly document = inject(DOCUMENT);
  private readonly _current = signal<Language>('en');
  readonly current = this._current.asReadonly();

  async init(): Promise<void> {
    const { value } = await Preferences.get({ key: KEY }).catch(() => ({ value: null }));
    const browser = this.document.defaultView?.navigator.language?.slice(0, 2);
    const language = isLanguage(value) ? value : isLanguage(browser) ? browser : 'en';
    await this.apply(language);
  }

  /** Switches the UI language and remembers it on this device. */
  async use(language: Language): Promise<void> {
    await this.apply(language);
    await Preferences.set({ key: KEY, value: language });
  }

  private async apply(language: Language): Promise<void> {
    this._current.set(language);
    this.document.documentElement.lang = language;
    try {
      await firstValueFrom(this.translate.use(language));
    } catch {
      // Translations could not be loaded (e.g. offline without a cached copy); the app
      // still starts and retries on the next language change.
    }
  }
}
