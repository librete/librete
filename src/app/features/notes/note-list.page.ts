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
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { IonSkeletonText } from '@ionic/angular/ion-skeleton-text';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { Note } from '../../core/models';
import { CategoriesStore, NotesStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { EmptyState } from '../../shared/empty-state';
import { LocalDatePipe } from '../../shared/local-date.pipe';
import { matchesSearch } from '../search';

type Order = 'newest' | 'oldest' | 'updated' | 'name';

@Component({
  selector: 'app-note-list',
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
    IonSelect,
    IonSelectOption,
    IonSkeletonText,
    IonTitle,
    IonToolbar,
    EmptyState,
    LocalDatePipe,
    RouterLink,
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

  async remove(note: Note, sliding: IonItemSliding) {
    await sliding.close();
    const confirmed = await this.ui.confirm({
      header: 'notes.delete.title',
      message: 'notes.delete.message',
      params: { name: note.name },
    });
    if (!confirmed) return;
    try {
      await this.store.remove(note.id);
      void this.categories.refresh();
      await this.ui.toast('notes.delete.done');
    } catch (error) {
      await this.ui.error(error);
    }
  }
}
