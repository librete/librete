/// <reference types="@capacitor/background-runner" />
import type { CapacitorConfig } from '@capacitor/cli';

/**
 * `CAP_DEV=1 npx cap sync` allows plain-HTTP calls to a local development API
 * (http://10.0.2.2:8000 from the Android emulator). Never ship such a build.
 */
const dev = process.env['CAP_DEV'] === '1';

const config: CapacitorConfig = {
  appId: 'eu.librete.app',
  appName: 'Librete',
  webDir: 'www',
  android: {
    allowMixedContent: dev,
  },
  server: {
    cleartext: dev,
  },
  plugins: {
    SplashScreen: {
      // Hidden by the app once it has started (NativeService.init), with a 3 s safety net.
      launchAutoHide: true,
      launchShowDuration: 3000,
      launchFadeOutDuration: 200,
      backgroundColor: '#2f5977',
      showSpinner: false,
    },
    LocalNotifications: {
      smallIcon: 'ic_stat_librete',
      iconColor: '#2f5977',
    },
    // The Android app asks for the assistant's nudges while it is closed (NudgeService).
    // Android decides the exact times; 15 minutes is the minimum.
    BackgroundRunner: {
      label: 'eu.librete.app.nudges',
      src: 'runners/nudges.js',
      event: 'check',
      repeat: true,
      interval: 60,
      autoStart: true,
    },
    Keyboard: {
      resizeOnFullScreen: true,
    },
  },
};

export default config;
