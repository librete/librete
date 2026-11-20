import { Component, inject, signal } from '@angular/core';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonSegment } from '@ionic/angular/ion-segment';
import { IonSegmentButton } from '@ionic/angular/ion-segment-button';
import { TranslatePipe } from '@ngx-translate/core';

import { CalendarEvent } from '../../core/models';
import { QueryParams } from '../../core/paged-query';
import { CategoriesStore, EventsStore } from '../../core/stores';
import { SyncMarkers } from '../../core/sync-markers.service';
import { UiService } from '../../core/ui.service';
import { confirmDelete } from '../../shared/confirm-delete';
import { categoryColor } from '../../shared/colors';
import { EntityList } from '../../shared/entity-list';
import { LocalDatePipe } from '../../shared/local-date.pipe';
import { QuickAdd } from '../../shared/quick-add/quick-add';
import { SwipeItem } from '../../shared/swipe-item';

type When = 'upcoming' | 'past';

/** Server-side filter and order for upcoming (ongoing or future) and past events. */
export function eventParams(when: When, search = '', now = new Date()): QueryParams {
  const iso = now.toISOString();
  return when === 'upcoming'
    ? { end_date__gte: iso, end_date__lte: null, ordering: 'start_date', search }
    : { end_date__gte: null, end_date__lte: iso, ordering: '-start_date', search };
}

@Component({
  selector: 'app-event-list',
  imports: [
    IonIcon,
    IonLabel,
    IonSegment,
    IonSegmentButton,
    EntityList,
    LocalDatePipe,
    QuickAdd,
    SwipeItem,
    TranslatePipe,
  ],
  templateUrl: './event-list.page.html',
  styleUrl: '../list-page.scss',
})
export default class EventListPage {
  private readonly store = inject(EventsStore);
  protected readonly categories = inject(CategoriesStore);
  private readonly ui = inject(UiService);
  protected readonly markers = inject(SyncMarkers);

  protected readonly when = signal<When>('upcoming');
  private search = '';
  protected readonly query = this.store.watchQuery(eventParams('upcoming'), 25, (event) =>
    this.when() === 'upcoming'
      ? new Date(event.end_date) >= new Date()
      : new Date(event.end_date) < new Date(),
  );

  protected readonly refresh = () => this.load(true);
  protected readonly colorOf = (category: number) =>
    categoryColor(this.categories.byId().get(category));
  protected readonly loadMore = () =>
    this.query.loadMore().catch((error) => this.ui.loadError(error));

  constructor() {
    void this.load();
  }

  async load(force = false) {
    try {
      await Promise.all([
        this.query.setParams(eventParams(this.when(), this.search)),
        this.categories.load(force),
      ]);
    } catch (error) {
      await this.ui.loadError(error);
    }
  }

  setWhen(when: When) {
    this.when.set(when);
    void this.load();
  }

  setSearch(search: string) {
    this.search = search;
    void this.load();
  }

  remove(event: CalendarEvent) {
    return confirmDelete(this.ui, 'events', event, () => this.store.remove(event.id));
  }
}
