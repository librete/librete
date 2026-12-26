import { Component, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonFab } from '@ionic/angular/ion-fab';
import { IonFabButton } from '@ionic/angular/ion-fab-button';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonInfiniteScroll } from '@ionic/angular/ion-infinite-scroll';
import { IonInfiniteScrollContent } from '@ionic/angular/ion-infinite-scroll-content';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonMenuButton } from '@ionic/angular/ion-menu-button';
import { IonRefresher } from '@ionic/angular/ion-refresher';
import { IonRefresherContent } from '@ionic/angular/ion-refresher-content';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonSearchbar } from '@ionic/angular/ion-searchbar';
import { IonSkeletonText } from '@ionic/angular/ion-skeleton-text';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { EmptyState } from './empty-state';
import { TabBar } from './tab-bar';

/**
 * Page shell shared by the list pages: header with menu button, search field and optional extra
 * content next to it (`[toolbar]`), pull to refresh, loading skeleton, empty state, optional
 * infinite scroll and the "add" button. List items are projected as the default content;
 * content marked `[list-header]` goes above them inside the list.
 */
@Component({
  selector: 'app-entity-list',
  host: { '[attr.data-empty]': "loaded() && empty() ? '' : null" },
  imports: [
    IonButtons,
    IonContent,
    IonFab,
    IonFabButton,
    IonHeader,
    IonIcon,
    IonInfiniteScroll,
    IonInfiniteScrollContent,
    IonItem,
    IonLabel,
    IonList,
    IonMenuButton,
    IonRefresher,
    IonRefresherContent,
    IonRouterLink,
    IonSearchbar,
    IonSkeletonText,
    IonTitle,
    IonToolbar,
    EmptyState,
    RouterLink,
    TabBar,
    TranslatePipe,
  ],
  styles: `
    /* This element sits between the routed page (.ion-page, a full-screen flex column) and
       ion-header/ion-content: it must take over that layout, or the content shrinks to its
       height and the add button floats mid-screen. */
    :host {
      display: flex;
      flex-direction: column;
      height: 100%;
    }

    .tools {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      max-width: var(--app-width);
      margin: 0 auto;
      padding: 0 16px 10px;
    }

    ion-searchbar {
      flex: 1 1 220px;
      width: auto;
      padding: 0;
    }

    /* Room for the last row above the add button. */
    ion-list {
      padding-bottom: 88px;
    }

    :host([data-empty]) ion-list {
      padding-bottom: 0;
    }

    .local-notice {
      margin: 8px 16px 0;
      font-size: 0.85rem;
      color: var(--ion-color-medium);
    }
  `,
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start">
          <ion-menu-button />
        </ion-buttons>
        <ion-title>{{ title() | translate }}</ion-title>
      </ion-toolbar>
      <ion-toolbar>
        <div class="tools">
          <ion-searchbar
            [placeholder]="'common.search' | translate"
            [debounce]="250"
            (ionInput)="searchChange.emit($any($event).detail.value ?? '')"
          />
          <ng-content select="[toolbar]" />
        </div>
      </ion-toolbar>
    </ion-header>

    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="onRefresh($event)">
        <ion-refresher-content />
      </ion-refresher>

      <div class="page-narrow">
        @if (local()) {
          <p class="local-notice" role="note">{{ 'sync.localResults' | translate }}</p>
        }
        <ion-list>
          <ng-content select="[list-header]" />
          @if (!loaded()) {
            @for (i of skeletonRows; track i) {
              <ion-item>
                <ion-label><ion-skeleton-text [animated]="true" style="width: 60%" /></ion-label>
              </ion-item>
            }
          }
          <ng-content />
        </ion-list>

        @if (loaded() && empty()) {
          <app-empty-state [icon]="emptyIcon()" [message]="emptyMessage()" />
        }

        <ion-infinite-scroll
          [disabled]="!hasMore() || loadingMore()"
          (ionInfinite)="onLoadMore($event)"
        >
          <ion-infinite-scroll-content />
        </ion-infinite-scroll>
      </div>

      <ion-fab slot="fixed" vertical="bottom" horizontal="end">
        <ion-fab-button [routerLink]="createUrl()" [attr.aria-label]="createLabel() | translate">
          <ion-icon name="add" />
        </ion-fab-button>
      </ion-fab>
    </ion-content>
    <app-tab-bar />
  `,
})
export class EntityList {
  readonly title = input.required<string>();
  readonly loaded = input(true);
  readonly empty = input(false);
  readonly emptyIcon = input('file-tray-outline');
  readonly emptyMessage = input('');
  readonly createUrl = input.required<string>();
  readonly createLabel = input('');
  readonly hasMore = input(false);
  /** The results come from the device because the server is unreachable. */
  readonly local = input(false);
  /** Called by pull to refresh. */
  readonly refresh = input<() => Promise<void>>(async () => undefined);
  /** Called by infinite scroll while `hasMore` is true. */
  readonly loadMore = input<() => Promise<void>>(async () => undefined);
  readonly searchChange = output<string>();

  protected readonly skeletonRows = [1, 2, 3];
  protected readonly loadingMore = signal(false);

  async onRefresh(event: CustomEvent) {
    try {
      await this.refresh()();
    } finally {
      await (event.target as HTMLIonRefresherElement).complete();
    }
  }

  async onLoadMore(event: CustomEvent) {
    this.loadingMore.set(true);
    try {
      await this.loadMore()();
    } finally {
      this.loadingMore.set(false);
      await (event.target as HTMLIonInfiniteScrollElement).complete();
    }
  }
}
