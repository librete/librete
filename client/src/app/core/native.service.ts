import { Injectable, InjectionToken, inject } from '@angular/core';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import { Platform } from '@ionic/angular/platform';

export const BRAND_COLOR = '#2f5977';

/** The Capacitor APIs NativeService uses (replaceable in tests). */
export interface NativePlugins {
  isNative(): boolean;
  platform(): string;
  setStatusBarLight(): Promise<void>;
  setStatusBarColor(color: string): Promise<void>;
  hideSplash(): Promise<void>;
  minimizeApp(): Promise<void>;
}

export const NATIVE_PLUGINS = new InjectionToken<NativePlugins>('NATIVE_PLUGINS', {
  providedIn: 'root',
  factory: () => ({
    isNative: () => Capacitor.isNativePlatform(),
    platform: () => Capacitor.getPlatform(),
    // Style.Dark = light icons, for the dark brand-coloured toolbar.
    setStatusBarLight: () => StatusBar.setStyle({ style: Style.Dark }),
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

  /** Called once the app has started (language and session restored). */
  async init(): Promise<void> {
    if (!this.plugins.isNative()) return;
    try {
      await this.plugins.setStatusBarLight();
      if (this.plugins.platform() === 'android') {
        await this.plugins.setStatusBarColor(BRAND_COLOR);
      }
    } catch {
      // Not critical.
    }
    try {
      await this.plugins.hideSplash();
    } catch {
      // Already hidden.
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
