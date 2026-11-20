import { Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { IonButton } from '@ionic/angular/ion-button';
import { IonIcon } from '@ionic/angular/ion-icon';
import { TranslatePipe } from '@ngx-translate/core';

import { ConnectivityService } from '../core/connectivity.service';
import { ConflictsService } from '../core/conflicts.service';
import { LanguageService } from '../core/language.service';
import { OutboxService } from '../core/outbox.service';
import { SyncService } from '../core/sync.service';

/**
 * One line describing the sync state: saved, syncing, offline with changes waiting, or the
 * server being unavailable with the time until the next retry. `variant="banner"` adds the
 * explanation and a Retry button for the floating banner.
 */
@Component({
  selector: 'app-sync-status',
  imports: [IonButton, IonIcon, TranslatePipe],
  template: `
    <ion-icon [name]="view().icon" aria-hidden="true" />
    <span class="text">
      {{ view().key | translate: view().params }}
      @if (banner() && view().detail; as detail) {
        <br />{{ detail | translate: view().params }}
      }
    </span>
    @if (banner() && connectivity.state() === 'unavailable') {
      <ion-button size="small" fill="clear" color="light" (click)="connectivity.checkNow()">
        {{ 'sync.retry' | translate }}
      </ion-button>
    }
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .text {
      flex: 1;
    }
  `,
})
export class SyncStatus {
  protected readonly connectivity = inject(ConnectivityService);
  private readonly outbox = inject(OutboxService);
  private readonly conflicts = inject(ConflictsService);
  private readonly sync = inject(SyncService);
  private readonly language = inject(LanguageService);

  /** Show the extra explanation and the Retry button (the floating banner). */
  readonly banner = input(false);
  private readonly now = signal(Date.now());

  protected readonly view = computed(() => {
    const count = this.outbox.count();
    const retryAt = this.connectivity.nextRetryAt();
    const seconds = retryAt ? Math.max(0, Math.ceil((retryAt - this.now()) / 1000)) : 0;
    const params = { count, seconds };
    switch (this.connectivity.state()) {
      case 'offline':
        return {
          icon: 'cloud-offline-outline',
          key: 'sync.offline',
          detail: count ? 'offline.pending' : 'sync.showingSaved',
          params,
        };
      case 'unavailable':
        return {
          icon: 'cloud-offline-outline',
          key: retryAt ? 'sync.unavailableRetry' : 'sync.unavailableChecking',
          detail: count ? 'offline.pending' : 'sync.showingSaved',
          params,
        };
      default: {
        const conflicts = this.conflicts.count();
        if (conflicts) {
          return {
            icon: 'warning-outline',
            key: 'sync.conflicts',
            detail: null,
            params: { ...params, count: conflicts },
          };
        }
        if (count || this.outbox.syncing() || this.sync.syncing()) {
          return { icon: 'sync-outline', key: 'sync.syncing', detail: null, params };
        }
        const last = this.sync.lastSyncAt();
        return last
          ? {
              icon: 'cloud-done-outline',
              key: 'sync.syncedAgo',
              detail: null,
              params: { ...params, time: this.ago(last) },
            }
          : { icon: 'cloud-done-outline', key: 'sync.saved', detail: null, params };
      }
    }
  });

  /** "2 minutes ago", in the UI language. */
  private ago(time: number): string {
    const minutes = Math.round((this.now() - time) / 60_000);
    const format = new Intl.RelativeTimeFormat(this.language.current(), { numeric: 'auto' });
    return minutes < 60
      ? format.format(-minutes, 'minute')
      : format.format(-Math.round(minutes / 60), 'hour');
  }

  constructor() {
    // Refresh "N minutes ago" every minute.
    const minuteTicker = setInterval(() => this.now.set(Date.now()), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(minuteTicker));
    // Tick once a second for the retry countdown, only while the server is unavailable.
    let ticker: ReturnType<typeof setInterval> | null = null;
    effect(() => {
      const counting = this.connectivity.nextRetryAt() !== null;
      if (counting && !ticker) {
        ticker = setInterval(() => this.now.set(Date.now()), 1000);
      } else if (!counting && ticker) {
        clearInterval(ticker);
        ticker = null;
      }
      this.now.set(Date.now());
    });
    inject(DestroyRef).onDestroy(() => ticker && clearInterval(ticker));
  }
}
