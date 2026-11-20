import { Component, Injector, effect, inject, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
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

import { AuthService } from './core/auth.service';
import { NativeService } from './core/native.service';
import { ConnectivityService } from './core/connectivity.service';
import { OutboxService } from './core/outbox.service';
import { SyncStatus } from './shared/sync-status';
import { CategoriesStore, EventsStore, NotesStore, TasksStore } from './core/stores';
import { registerIcons } from './icons';

registerIcons();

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
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly stores = [
    inject(CategoriesStore),
    inject(EventsStore),
    inject(NotesStore),
    inject(TasksStore),
  ];

  protected readonly pages = [
    { title: 'menu.home', url: '/home', icon: 'home-outline' },
    { title: 'menu.events', url: '/events', icon: 'calendar-outline' },
    { title: 'menu.notes', url: '/notes', icon: 'document-text-outline' },
    { title: 'menu.tasks', url: '/tasks', icon: 'checkbox-outline' },
    { title: 'menu.categories', url: '/categories', icon: 'apps-outline' },
    { title: 'menu.settings', url: '/settings', icon: 'settings-outline' },
  ];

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
    // Changes left from an earlier session (stores register with the outbox first).
    queueMicrotask(() => {
      if (this.connectivity.reachable() && this.outbox.count()) {
        void this.outbox.flush();
      }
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

  private async syncAndRefresh() {
    if (!this.auth.isAuthenticated()) return;
    await this.outbox.flush().catch(() => undefined);
    for (const store of this.stores) {
      if (store.loaded()) {
        store.load(true).catch(() => undefined);
      }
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
