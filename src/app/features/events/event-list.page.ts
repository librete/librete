import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonFab } from '@ionic/angular/ion-fab';
import { IonFabButton } from '@ionic/angular/ion-fab-button';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonItemOption } from '@ionic/angular/ion-item-option';
import { IonItemOptions } from '@ionic/angular/ion-item-options';
import { IonItemSliding } from '@ionic/angular/ion-item-sliding';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonMenuButton } from '@ionic/angular/ion-menu-button';
import { IonRefresher } from '@ionic/angular/ion-refresher';
import { IonRefresherContent } from '@ionic/angular/ion-refresher-content';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonSearchbar } from '@ionic/angular/ion-searchbar';
import { IonSegment } from '@ionic/angular/ion-segment';
import { IonSegmentButton } from '@ionic/angular/ion-segment-button';
import { IonSkeletonText } from '@ionic/angular/ion-skeleton-text';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { CalendarEvent } from '../../core/models';
import { CategoriesStore, EventsStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { EmptyState } from '../../shared/empty-state';
import { LocalDatePipe } from '../../shared/local-date.pipe';
import { matchesSearch } from '../search';

@Component({
  selector: 'app-event-list',
  imports: [
    IonButtons,
    IonContent,
    IonFab,
    IonFabButton,
    IonHeader,
    IonIcon,
    IonItem,
    IonItemOption,
    IonItemOptions,
    IonItemSliding,
    IonLabel,
    IonList,
    IonMenuButton,
    IonRefresher,
    IonRefresherContent,
    IonRouterLink,
    IonSearchbar,
    IonSegment,
    IonSegmentButton,
    IonSkeletonText,
    IonTitle,
    IonToolbar,
    EmptyState,
    LocalDatePipe,
    RouterLink,
    TranslatePipe,
  ],
  templateUrl: './event-list.page.html',
  styleUrl: '../list-page.scss',
})
export default class EventListPage {
  protected readonly store = inject(EventsStore);
  protected readonly categories = inject(CategoriesStore);
  private readonly ui = inject(UiService);

  protected readonly when = signal<'upcoming' | 'past'>('upcoming');
  protected readonly search = signal('');

  protected readonly events = computed(() => {
    const now = Date.now();
    const upcoming = this.when() === 'upcoming';
    return this.store
      .items()
      .filter((event) => new Date(event.end_date).getTime() >= now === upcoming)
      .filter((event) =>
        matchesSearch(this.search(), event.name, event.location, event.description),
      )
      .sort((a, b) => {
        const diff = new Date(a.start_date).getTime() - new Date(b.start_date).getTime();
        return upcoming ? diff : -diff;
      });
  });

  constructor() {
    void this.load();
  }

  async load(force = false) {
    try {
      await Promise.all([this.store.load(force), this.categories.load(force)]);
    } catch (error) {
      await this.ui.error(error);
    }
  }

  async refresh(event: CustomEvent) {
    await this.load(true);
    await (event.target as HTMLIonRefresherElement).complete();
  }

  async remove(event: CalendarEvent, sliding: IonItemSliding) {
    await sliding.close();
    const confirmed = await this.ui.confirm({
      header: 'events.delete.title',
      message: 'events.delete.message',
      params: { name: event.name },
    });
    if (!confirmed) return;
    try {
      await this.store.remove(event.id);
      void this.categories.refresh();
      await this.ui.toast('events.delete.done');
    } catch (error) {
      await this.ui.error(error);
    }
  }
}
