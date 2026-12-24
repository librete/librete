import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  ApplicationConfig,
  Injector,
  inject,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideZoneChangeDetection,
} from '@angular/core';
import {
  PreloadAllModules,
  RouteReuseStrategy,
  provideRouter,
  withComponentInputBinding,
  withPreloading,
} from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';
import { IonicRouteStrategy } from '@ionic/angular/ionic-route-strategy';
import { provideIonicAngular } from '@ionic/angular/provide';
import { provideTranslateCompiler, provideTranslateService } from '@ngx-translate/core';
import { provideTranslateHttpLoader } from '@ngx-translate/http-loader';
import { TranslateMessageFormatCompiler } from 'ngx-translate-messageformat-compiler';

import { routes } from './app.routes';
import { authInterceptor } from './core/auth.interceptor';
import { AuthService } from './core/auth.service';
import { LanguageService } from './core/language.service';
import { LocalDataService } from './core/local-data.service';
import { NativeService } from './core/native.service';
import { OutboxService } from './core/outbox.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideIonicAngular(),
    provideRouter(routes, withComponentInputBinding(), withPreloading(PreloadAllModules)),
    // Ionic keeps one page per URL in its navigation stack. Angular's default strategy would
    // reuse the page component between URLs of the same route (/tasks/2 → /tasks/1), so
    // Ionic's stack and the shown page drift apart and the back button stops working.
    { provide: RouteReuseStrategy, useClass: IonicRouteStrategy },
    provideHttpClient(withInterceptors([authInterceptor])),
    provideTranslateService({
      loader: provideTranslateHttpLoader({ prefix: './i18n/', suffix: '.json' }),
      compiler: provideTranslateCompiler(TranslateMessageFormatCompiler),
      fallbackLang: 'en',
    }),
    provideAppInitializer(async () => {
      const language = inject(LanguageService);
      const auth = inject(AuthService);
      const native = inject(NativeService);
      const outbox = inject(OutboxService);
      const localData = inject(LocalDataService);
      const injector = inject(Injector);
      try {
        await language.init();
        await auth.restore();
        await outbox.restore();
        // Data saved on the device: available at once, also with the server down.
        await localData.init();
      } finally {
        // The splash screen stays up until here (launchAutoHide: false).
        await native.init();
      }
      // In the background, loaded on demand to keep the start-up bundle small: event
      // reminders scheduled on the device (Android app) or sent by the server (browser).
      void import('./core/reminder-scheduler.service').then(({ ReminderScheduler }) =>
        injector.get(ReminderScheduler).init(),
      );
      void import('./core/push.service').then(({ PushService }) =>
        injector
          .get(PushService)
          .init()
          .catch(() => undefined),
      );
      void import('./core/nudge.service').then(({ NudgeService }) =>
        injector.get(NudgeService).init(),
      );
    }),
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:3000',
    }),
  ],
};
