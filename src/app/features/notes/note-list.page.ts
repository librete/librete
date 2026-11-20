import { Component, computed, inject, signal } from '@angular/core';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { TranslatePipe } from '@ngx-translate/core';

import { Note } from '../../core/models';
import { CategoriesStore, NotesStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { confirmDelete } from '../../shared/confirm-delete';
import { EntityList } from '../../shared/entity-list';
import { LocalDatePipe } from '../../shared/local-date.pipe';
import { SwipeItem } from '../../shared/swipe-item';
import { matchesSearch } from '../search';

type Order = 'newest' | 'oldest' | 'updated' | 'name';

@Component({
  selector: 'app-note-list',
  imports: [
    IonIcon,
    IonItem,
    IonLabel,
    IonSelect,
    IonSelectOption,
    EntityList,
    LocalDatePipe,
    SwipeItem,
    TranslatePipe,
  ],
  templateUrl: './note-list.page.html',
  styleUrl: '../list-page.scss',
})
export default class NoteListPage {
  protected readonly store = inject(NotesStore);
  protected readonly categories = inject(CategoriesStore);
  private readonly ui = inject(UiService);

  protected readonly search = signal('');
  protected readonly order = signal<Order>('newest');

  protected readonly notes = computed(() => {
    const order = this.order();
    const time = (value: string) => new Date(value).getTime();
    return this.store
      .items()
      .filter((note) => matchesSearch(this.search(), note.name, note.text))
      .sort((a, b) => {
        switch (order) {
          case 'oldest':
            return time(a.created_at) - time(b.created_at);
          case 'updated':
            return time(b.updated_at) - time(a.updated_at);
          case 'name':
            return a.name.localeCompare(b.name);
          default:
            return time(b.created_at) - time(a.created_at);
        }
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

  remove(note: Note) {
    return confirmDelete(this.ui, 'notes', note, () => this.store.remove(note.id));
  }
}
