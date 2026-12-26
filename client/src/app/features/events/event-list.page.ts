import { Component, computed, inject, signal } from '@angular/core';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItemDivider } from '@ionic/angular/ion-item-divider';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonSegment } from '@ionic/angular/ion-segment';
import { IonSegmentButton } from '@ionic/angular/ion-segment-button';
import { TranslatePipe } from '@ngx-translate/core';

import { CalendarEvent } from '../../core/models';
import { QueryParams } from '../../core/paged-query';
import { CategoriesStore, EventsStore, isSeries } from '../../core/stores';
import { SyncMarkers } from '../../core/sync-markers.service';
import { UiService } from '../../core/ui.service';
import { CategoryLabel } from '../../shared/category-label';
import { DateTile } from '../../shared/date-tile';
import { confirmDelete } from '../../shared/confirm-delete';
import { categoryColor } from '../../shared/colors';
import { EntityList } from '../../shared/entity-list';
import { LocalDatePipe, PeriodPipe } from '../../shared/local-date.pipe';
import { QuickAdd } from '../../shared/quick-add/quick-add';
import { RepeatRulePipe } from '../../shared/repeat/repeat-rule.pipe';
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
    IonItemDivider,
    IonLabel,
    IonSegment,
    IonSegmentButton,
    EntityList,
    PeriodPipe,
    DateTile,
    CategoryLabel,
    LocalDatePipe,
    QuickAdd,
    RepeatRulePipe,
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
  private readonly search = signal('');

  /** Stored events in date order; series are listed separately (`repeating`). */
  protected readonly events = computed(() => this.query.items().filter((e) => !isSeries(e)));

  /** Upcoming: every series matching the search, by next occurrence; ended ones last. */
  protected readonly repeating = computed(() => {
    if (this.when() !== 'upcoming') return [];
    const words = this.search().toLowerCase().split(/\s+/).filter(Boolean);
    return this.store
      .series()
      .filter((series) => {
        const text = `${series.name} ${series.location} ${series.description}`.toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .map((series) => ({ series, next: this.store.nextOccurrence(series) }))
      .sort(
        (a, b) =>
          (a.next?.start_date ?? '9999').localeCompare(b.next?.start_date ?? '9999') ||
          a.series.name.localeCompare(b.series.name),
      );
  });

  protected readonly empty = computed(
    () => this.query.loaded() && this.events().length === 0 && this.repeating().length === 0,
  );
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
        this.query.setParams(eventParams(this.when(), this.search())),
        this.categories.load(force),
        this.store.loadRepeating(force),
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
    this.search.set(search);
    void this.load();
  }

  remove(event: CalendarEvent) {
    return confirmDelete(this.ui, 'events', event, () => this.store.remove(event.id));
  }
}
