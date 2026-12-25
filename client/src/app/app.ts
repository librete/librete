import {
  Component,
  DestroyRef,
  Injector,
  computed,
  effect,
  inject,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { buffer, debounceTime } from 'rxjs';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { IonApp } from '@ionic/angular/ion-app';
import { IonContent } from '@ionic/angular/ion-content';
import { IonFooter } from '@ionic/angular/ion-footer';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonMenu } from '@ionic/angular/ion-menu';
import { IonMenuToggle } from '@ionic/angular/ion-menu-toggle';
import { IonNote } from '@ionic/angular/ion-note';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonRouterOutlet } from '@ionic/angular/ion-router-outlet';
import { IonSplitPane } from '@ionic/angular/ion-split-pane';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { AssistantService } from './core/assistant.service';
import { AuthService } from './core/auth.service';
import { NativeService } from './core/native.service';
import { ConnectivityService } from './core/connectivity.service';
import { OutboxService } from './core/outbox.service';
import { SyncService } from './core/sync.service';
import { SyncStatus } from './shared/sync-status';
import { CategoriesStore, EventsStore, NotesStore, TasksStore } from './core/stores';
import { registerIcons } from './icons';

registerIcons();

const SYNC_INTERVAL_MS = 5 * 60_000;

@Component({
  selector: 'app-root',
  imports: [
    IonApp,
    IonContent,
    IonFooter,
    IonHeader,
    IonIcon,
    IonItem,
    IonLabel,
    IonList,
    IonMenu,
    IonMenuToggle,
    IonNote,
    IonRouterLink,
    IonRouterOutlet,
    IonSplitPane,
    IonTitle,
    IonToolbar,
    RouterLink,
    RouterLinkActive,
    TranslatePipe,
    SyncStatus,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly auth = inject(AuthService);
  protected readonly connectivity = inject(ConnectivityService);
  protected readonly outbox = inject(OutboxService);
  private readonly sync = inject(SyncService);
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly stores = [
    inject(CategoriesStore),
    inject(EventsStore),
    inject(NotesStore),
    inject(TasksStore),
  ];

  private readonly assistant = inject(AssistantService);
  protected readonly pages = computed(() => [
    { title: 'menu.home', url: '/home', icon: 'home-outline' },
    ...(this.assistant.available()
      ? [{ title: 'assistant.title', url: '/assistant', icon: 'sparkles-outline' }]
      : []),
    { title: 'menu.calendar', url: '/calendar', icon: 'calendar-number-outline' },
    { title: 'menu.events', url: '/events', icon: 'calendar-outline' },
    { title: 'menu.notes', url: '/notes', icon: 'document-text-outline' },
    { title: 'menu.tasks', url: '/tasks', icon: 'checkbox-outline' },
    { title: 'menu.categories', url: '/categories', icon: 'apps-outline' },
    { title: 'menu.search', url: '/search', icon: 'search-outline' },
    { title: 'menu.sync', url: '/sync', icon: 'sync-outline' },
    { title: 'menu.settings', url: '/settings', icon: 'settings-outline' },
  ]);

  private readonly outlet = viewChild.required(IonRouterOutlet);

  constructor() {
    inject(NativeService).handleBackButton(() => this.outlet().canGoBack());
    // Reminders sent by the server should show times in this device's time zone.
    effect(() => {
      const user = this.auth.user();
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (user?.time_zone && timeZone && user.time_zone !== timeZone) {
        untracked(
          () => void this.auth.updateProfile({ time_zone: timeZone }).catch(() => undefined),
        );
      }
    });

    // Whether the server offers the assistant (its menu entry), once per session.
    effect(() => {
      if (this.auth.user() && this.connectivity.reachable() && !this.assistant.settings()) {
        untracked(() => void this.assistant.loadSettings().catch(() => undefined));
      }
    });

    effect(() => {
      if (this.auth.user() && this.connectivity.reachable()) {
        untracked(() => void this.loadInvitations());
      }
    });

    // API reachable again (device back online, or the server is back): send changes made
    // meanwhile, then refresh data that may be stale.
    let wasReachable = this.connectivity.reachable();
    effect(() => {
      const reachable = this.connectivity.reachable();
      if (reachable && !wasReachable) {
        untracked(() => void this.syncAndRefresh());
      }
      wasReachable = reachable;
    });
    // At start-up (stores register with the outbox first): send changes left from an earlier
    // session and bring in changes made on other devices.
    queueMicrotask(() => void this.syncNow());
    // Every few minutes, and when the app comes back to the foreground.
    const timer = setInterval(() => void this.syncNow(), SYNC_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      this.connectivity.checkNow();
      void this.syncNow();
    };
    document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    });
    // Conflicts come from a queue flush or from a save made online: one toast per batch.
    this.outbox.conflicts
      .pipe(buffer(this.outbox.conflicts.pipe(debounceTime(300))), takeUntilDestroyed())
      .subscribe(async (found) => {
        const ui = await this.ui();
        void ui.toast('sync.conflictsFound', { count: found.length }, 'danger');
      });
    this.outbox.results.pipe(takeUntilDestroyed()).subscribe(async ({ synced, failures }) => {
      const ui = await this.ui();
      if (synced) {
        void ui.toast('offline.synced', { count: synced });
      }
      for (const failure of failures) {
        void ui.error(null, [
          ui.translate('offline.syncFailed', { name: failure.name }),
          ...failure.messages,
        ]);
      }
    });
  }

  private async loadInvitations() {
    const { SharingService } = await import('./core/sharing.service');
    await this.injector
      .get(SharingService)
      .loadInvitations()
      .catch(() => undefined);
  }

  private syncNow() {
    if (this.auth.user() && this.connectivity.reachable()) void this.loadInvitations();
    return this.sync.syncAll();
  }

  private async syncAndRefresh() {
    await this.syncNow();
    for (const store of this.stores) {
      store.reloadQueries().catch(() => undefined);
    }
  }

  /**
   * Toasts and dialogs, loaded on first use: Ionic's overlay code is not needed to start the
   * app (keeps the initial bundle small).
   */
  private async ui() {
    const { UiService } = await import('./core/ui.service');
    return this.injector.get(UiService);
  }

  protected async signOut() {
    const { confirmSignOut } = await import('./shared/confirm-sign-out');
    if (!(await confirmSignOut(await this.ui(), this.outbox))) return;
    await this.auth.logout();
    await this.router.navigateByUrl('/sign-in', { replaceUrl: true });
  }
}
