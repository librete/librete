import { Component, effect, inject, untracked, viewChild } from '@angular/core';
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
import { NetworkService } from './core/network.service';
import { OutboxService } from './core/outbox.service';
import { UiService } from './core/ui.service';
import { confirmSignOut } from './shared/confirm-sign-out';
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
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly auth = inject(AuthService);
  protected readonly network = inject(NetworkService);
  protected readonly outbox = inject(OutboxService);
  private readonly ui = inject(UiService);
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

    // Back online: send changes made offline, then refresh data that may be stale.
    let wasOnline = this.network.online();
    effect(() => {
      const online = this.network.online();
      if (online && !wasOnline) {
        untracked(() => void this.syncAndRefresh());
      }
      wasOnline = online;
    });
    // Changes left from an earlier session (stores register with the outbox first).
    queueMicrotask(() => {
      if (this.network.online() && this.outbox.count()) {
        void this.outbox.flush();
      }
    });
    this.outbox.results.pipe(takeUntilDestroyed()).subscribe(({ synced, failures }) => {
      if (synced) {
        void this.ui.toast('offline.synced', { count: synced });
      }
      for (const failure of failures) {
        void this.ui.error(null, [
          this.ui.translate('offline.syncFailed', { name: failure.name }),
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

  protected async signOut() {
    if (!(await confirmSignOut(this.ui, this.outbox))) return;
    await this.auth.logout();
    await this.router.navigateByUrl('/sign-in', { replaceUrl: true });
  }
}
