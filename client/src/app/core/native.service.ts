import { Injectable, InjectionToken, Injector, effect, inject } from '@angular/core';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import { Platform } from '@ionic/angular/platform';

import { BAR_COLORS, ThemeService } from './theme.service';

/** The Capacitor APIs NativeService uses (replaceable in tests). */
export interface NativePlugins {
  isNative(): boolean;
  platform(): string;
  setStatusBarStyle(dark: boolean): Promise<void>;
  setStatusBarColor(color: string): Promise<void>;
  hideSplash(): Promise<void>;
  minimizeApp(): Promise<void>;
}

export const NATIVE_PLUGINS = new InjectionToken<NativePlugins>('NATIVE_PLUGINS', {
  providedIn: 'root',
  factory: () => ({
    isNative: () => Capacitor.isNativePlatform(),
    platform: () => Capacitor.getPlatform(),
    // Style.Dark = light icons on a dark bar.
    setStatusBarStyle: (dark) => StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }),
    setStatusBarColor: (color) => StatusBar.setBackgroundColor({ color }),
    hideSplash: () => SplashScreen.hide(),
    minimizeApp: () => App.minimizeApp(),
  }),
});

/**
 * Integration with the device when running as the Android app (no-op in the browser):
 * status bar colour, splash screen, hardware back button.
 */
@Injectable({ providedIn: 'root' })
export class NativeService {
  private readonly platform = inject(Platform);
  private readonly plugins = inject(NATIVE_PLUGINS);
  private readonly theme = inject(ThemeService);
  private readonly injector = inject(Injector);

  /** Called once the app has started (language and session restored). */
  async init(): Promise<void> {
    if (!this.plugins.isNative()) return;
    effect(() => void this.styleStatusBar(this.theme.dark()), { injector: this.injector });
    try {
      await this.plugins.hideSplash();
    } catch {
      // Already hidden.
    }
  }

  /** Dark icons on the light theme's background, light ones on the dark theme's. */
  private async styleStatusBar(dark: boolean): Promise<void> {
    try {
      await this.plugins.setStatusBarStyle(dark);
      if (this.plugins.platform() === 'android') {
        await this.plugins.setStatusBarColor(dark ? BAR_COLORS.dark : BAR_COLORS.light);
      }
    } catch {
      // Not critical.
    }
  }

  /**
   * Android back button: Ionic first closes overlays and menus and navigates back. When
   * nothing is left to go back to, minimise the app instead of closing it.
   */
  handleBackButton(canGoBack: () => boolean): void {
    if (!this.plugins.isNative()) return;
    this.platform.backButton.subscribeWithPriority(-1, () => {
      if (!canGoBack()) {
        void this.plugins.minimizeApp();
      }
    });
  }
}
