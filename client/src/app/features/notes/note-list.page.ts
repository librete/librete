import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { TranslatePipe } from '@ngx-translate/core';

import { Note } from '../../core/models';
import { CategoriesStore, NotesStore } from '../../core/stores';
import { SyncMarkers } from '../../core/sync-markers.service';
import { UiService } from '../../core/ui.service';
import { CategoryLabel } from '../../shared/category-label';
import { confirmDelete } from '../../shared/confirm-delete';
import { categoryColor } from '../../shared/colors';
import { EntityList } from '../../shared/entity-list';
import { ExcerptPipe } from '../../shared/excerpt.pipe';
import { LocalDatePipe } from '../../shared/local-date.pipe';
import { QuickAdd } from '../../shared/quick-add/quick-add';
import { SwipeItem } from '../../shared/swipe-item';

type Order = 'newest' | 'oldest' | 'updated' | 'name';

export const NOTE_ORDERING: Record<Order, string> = {
  newest: '-created_at',
  oldest: 'created_at',
  updated: '-updated_at',
  name: 'name',
};

@Component({
  selector: 'app-note-list',
  imports: [
    IonButton,
    IonIcon,
    IonItem,
    IonLabel,
    IonRouterLink,
    IonSelect,
    IonSelectOption,
    EntityList,
    ExcerptPipe,
    CategoryLabel,
    LocalDatePipe,
    QuickAdd,
    RouterLink,
    SwipeItem,
    TranslatePipe,
  ],
  templateUrl: './note-list.page.html',
  styleUrl: '../list-page.scss',
})
export default class NoteListPage {
  private readonly store = inject(NotesStore);
  protected readonly categories = inject(CategoriesStore);
  private readonly ui = inject(UiService);
  protected readonly markers = inject(SyncMarkers);

  protected readonly order = signal<Order>('newest');
  private search = '';
  protected readonly query = this.store.watchQuery({ ordering: NOTE_ORDERING.newest });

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
        this.query.setParams({ ordering: NOTE_ORDERING[this.order()], search: this.search }),
        this.categories.load(force),
      ]);
    } catch (error) {
      await this.ui.loadError(error);
    }
  }

  setOrder(order: Order) {
    this.order.set(order);
    void this.load();
  }

  setSearch(search: string) {
    this.search = search;
    void this.load();
  }

  remove(note: Note) {
    return confirmDelete(this.ui, 'notes', note, () => this.store.remove(note.id));
  }
}
