import { Component, computed, inject, signal } from '@angular/core';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonSegment } from '@ionic/angular/ion-segment';
import { IonSegmentButton } from '@ionic/angular/ion-segment-button';
import { TranslatePipe } from '@ngx-translate/core';

import { CalendarEvent } from '../../core/models';
import { CategoriesStore, EventsStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { confirmDelete } from '../../shared/confirm-delete';
import { EntityList } from '../../shared/entity-list';
import { LocalDatePipe } from '../../shared/local-date.pipe';
import { SwipeItem } from '../../shared/swipe-item';
import { matchesSearch } from '../search';

@Component({
  selector: 'app-event-list',
  imports: [
    IonIcon,
    IonLabel,
    IonSegment,
    IonSegmentButton,
    EntityList,
    LocalDatePipe,
    SwipeItem,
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

  protected readonly refresh = () => this.load(true);

  constructor() {
    void this.load();
  }

  async load(force = false) {
    try {
      await Promise.all([this.store.load(force), this.categories.load(force)]);
    } catch (error) {
      await this.ui.loadError(error);
    }
  }

  remove(event: CalendarEvent) {
    return confirmDelete(this.ui, 'events', event, () => this.store.remove(event.id));
  }
}
