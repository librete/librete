import { DOCUMENT } from '@angular/common';
import { Injectable, computed, effect, inject, signal } from '@angular/core';

export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

/** The app's background in each mode (`--ion-background-color`), also behind the system bars. */
export const BAR_COLORS = { light: '#ffffff', dark: '#11181d' };

/** Also read by `public/theme.js`, which applies the theme before the app has loaded. */
const KEY = 'librete.theme';
const DARK_CLASS = 'ion-palette-dark';

function isTheme(value: unknown): value is Theme {
  return THEMES.some((theme) => theme === value);
}

/** Light or dark: the choice saved on this device, else what the system uses. */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly document = inject(DOCUMENT);
  private readonly system = matchMedia('(prefers-color-scheme: dark)');
  private readonly systemDark = signal(this.system.matches);
  private readonly _choice = signal<Theme>(this.saved());

  readonly choice = this._choice.asReadonly();
  /** Whether the app is shown dark now. */
  readonly dark = computed(() =>
    this._choice() === 'system' ? this.systemDark() : this._choice() === 'dark',
  );

  constructor() {
    this.system.addEventListener('change', (event) => this.systemDark.set(event.matches));
    effect(() => {
      const dark = this.dark();
      this.document.documentElement.classList.toggle(DARK_CLASS, dark);
      this.document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', dark ? BAR_COLORS.dark : BAR_COLORS.light);
    });
  }

  /** Switches the theme and remembers it on this device. */
  use(theme: Theme): void {
    this._choice.set(theme);
    try {
      localStorage.setItem(KEY, theme);
    } catch {
      // Storage is blocked: the choice lasts until the app closes.
    }
  }

  private saved(): Theme {
    try {
      const value = localStorage.getItem(KEY);
      return isTheme(value) ? value : 'system';
    } catch {
      return 'system';
    }
  }
}
