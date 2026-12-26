import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { IonButton } from '@ionic/angular/ion-button';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonInput } from '@ionic/angular/ion-input';
import { IonItem } from '@ionic/angular/ion-item';
import { IonNote } from '@ionic/angular/ion-note';
import { IonToggle } from '@ionic/angular/ion-toggle';
import { TranslatePipe } from '@ngx-translate/core';
import { Observable, firstValueFrom } from 'rxjs';

import { UiService } from '../../core/ui.service';

export interface Feed {
  /** The secret address, or null while the feed is off. */
  url: string | null;
  include_tasks: boolean;
}

const URL = '/api/users/me/ics/';
/** The address is a secret and must be current: keep it out of the service worker's cache. */
const FRESH = { params: { 'ngsw-bypass': '' } };

/**
 * The calendar subscription part of the Settings page: a secret address with which other
 * calendar apps show the user's events. Online only.
 */
@Component({
  selector: 'app-calendar-feed',
  imports: [IonButton, IonIcon, IonInput, IonItem, IonNote, IonToggle, TranslatePipe],
  template: `
    <h2>{{ 'settings.feed.title' | translate }}</h2>
    <p>{{ 'settings.feed.intro' | translate }}</p>
    @if (feed(); as feed) {
      @if (feed.url) {
        <ion-input
          class="feed-url"
          fill="outline"
          labelPlacement="stacked"
          [readonly]="true"
          [label]="'settings.feed.address' | translate"
          [value]="feed.url"
        />
        <div class="buttons">
          <ion-button (click)="copy(feed.url)">
            <ion-icon slot="start" name="copy-outline" />
            {{ 'settings.feed.copy' | translate }}
          </ion-button>
          <ion-button fill="outline" [href]="appUrl()">
            <ion-icon slot="start" name="calendar-outline" />
            {{ 'settings.feed.open' | translate }}
          </ion-button>
        </div>
        <ion-note>{{ 'settings.feed.secret' | translate }}</ion-note>
        <ion-item lines="none">
          <ion-toggle
            [checked]="feed.include_tasks"
            [disabled]="busy()"
            (ionChange)="setTasks($any($event).detail.checked)"
          >
            {{ 'settings.feed.tasks' | translate }}
          </ion-toggle>
        </ion-item>
        <div class="buttons text">
          <ion-button fill="clear" [disabled]="busy()" (click)="replace()">
            {{ 'settings.feed.replace.button' | translate }}
          </ion-button>
          <ion-button fill="clear" color="danger" [disabled]="busy()" (click)="turnOff()">
            {{ 'settings.feed.off.button' | translate }}
          </ion-button>
        </div>
      } @else {
        <ion-button fill="outline" [disabled]="busy()" (click)="create()">
          <ion-icon slot="start" name="link-outline" />
          {{ 'settings.feed.create' | translate }}
        </ion-button>
      }
    } @else if (failed()) {
      <ion-note>{{ 'settings.feed.unavailable' | translate }}</ion-note>
      <div class="buttons">
        <ion-button fill="outline" size="small" (click)="load()">
          {{ 'settings.feed.retry' | translate }}
        </ion-button>
      </div>
    }
  `,
  styles: `
    h2 {
      margin: 0 0 12px;
      font-size: 1rem;
      font-weight: 600;
    }
    p {
      margin: 0 0 12px;
      font-size: 0.9rem;
      line-height: 1.4;
      color: var(--ion-color-medium);
    }
    .buttons {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin: 8px 0;
    }
    /* Text buttons line up with the text above them. */
    .buttons.text {
      margin-inline-start: -8px;
      margin-bottom: 0;
    }
    ion-toggle::part(label) {
      white-space: normal;
    }
    ion-item {
      --padding-start: 0;
      --inner-padding-end: 0;
    }
    ion-note {
      font-size: 0.85rem;
    }
  `,
})
export class CalendarFeed {
  private readonly http = inject(HttpClient);
  private readonly ui = inject(UiService);

  protected readonly feed = signal<Feed | null>(null);
  protected readonly failed = signal(false);
  protected readonly busy = signal(false);
  /** Opens the subscription in the device's calendar app, where one handles `webcal:`. */
  protected readonly appUrl = computed(() => this.feed()?.url?.replace(/^https?:/, 'webcal:'));

  constructor() {
    void this.load();
  }

  protected async load() {
    this.failed.set(false);
    try {
      this.feed.set(await firstValueFrom(this.http.get<Feed>(URL, FRESH)));
    } catch {
      this.failed.set(true);
    }
  }

  protected create() {
    return this.send(this.http.post<Feed>(URL, {}));
  }

  protected setTasks(include_tasks: boolean) {
    if (include_tasks === this.feed()?.include_tasks) return;
    const before = this.feed();
    // Shown at once, so that the toggle goes back if saving fails.
    this.feed.update((feed) => feed && { ...feed, include_tasks });
    return this.send(this.http.patch<Feed>(URL, { include_tasks }), before);
  }

  protected async replace() {
    const confirmed = await this.ui.confirm({
      header: 'settings.feed.replace.title',
      message: 'settings.feed.replace.message',
      confirm: 'settings.feed.replace.button',
    });
    if (confirmed) await this.create();
  }

  protected async turnOff() {
    const confirmed = await this.ui.confirm({
      header: 'settings.feed.off.title',
      message: 'settings.feed.off.message',
      confirm: 'settings.feed.off.button',
    });
    if (confirmed) await this.send(this.http.delete<null>(URL));
  }

  protected async copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      await this.ui.toast('settings.feed.copied');
    } catch {
      await this.ui.toast('settings.feed.copyFailed', undefined, 'danger');
    }
  }

  /** Shows the feed as the server returns it (nothing after DELETE: it is off). */
  private async send(request: Observable<Feed | null>, before = this.feed()) {
    this.busy.set(true);
    try {
      const saved = await firstValueFrom(request);
      this.feed.set(saved ?? { url: null, include_tasks: before?.include_tasks ?? false });
    } catch (error) {
      this.feed.set(before);
      await this.ui.error(error);
    } finally {
      this.busy.set(false);
    }
  }
}
