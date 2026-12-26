import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ThemeService } from './theme.service';

describe('ThemeService', () => {
  let systemChanged: (event: { matches: boolean }) => void;
  const root = document.documentElement;
  const isDark = () => {
    TestBed.tick();
    return root.classList.contains('ion-palette-dark');
  };

  function systemUses(dark: boolean) {
    vi.stubGlobal('matchMedia', () => ({
      matches: dark,
      addEventListener: (_: string, listener: typeof systemChanged) => (systemChanged = listener),
    }));
  }

  beforeEach(() => localStorage.removeItem('librete.theme'));
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.removeItem('librete.theme');
    root.classList.remove('ion-palette-dark');
  });

  it('follows the system, also when it changes', () => {
    systemUses(true);
    const theme = TestBed.inject(ThemeService);
    expect(theme.choice()).toBe('system');
    expect(isDark()).toBe(true);
    systemChanged({ matches: false });
    expect(isDark()).toBe(false);
  });

  it('lets the choice win over the system and remembers it', () => {
    systemUses(true);
    TestBed.inject(ThemeService).use('light');
    expect(isDark()).toBe(false);
    systemChanged({ matches: true });
    expect(isDark()).toBe(false);

    TestBed.resetTestingModule();
    expect(TestBed.inject(ThemeService).choice()).toBe('light');
    expect(isDark()).toBe(false);
  });

  it('ignores a stored value it does not know', () => {
    localStorage.setItem('librete.theme', 'sepia');
    systemUses(false);
    expect(TestBed.inject(ThemeService).choice()).toBe('system');
    expect(isDark()).toBe(false);
  });
});
