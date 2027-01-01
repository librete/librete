import { Component, computed, effect, inject, input, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { IonBackButton } from '@ionic/angular/ion-back-button';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonListHeader } from '@ionic/angular/ion-list-header';
import { IonNote } from '@ionic/angular/ion-note';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { CategoriesStore, EventsStore, NotesStore, TasksStore, isOwn } from '../../core/stores';
import { OutboxService, isTemporaryId } from '../../core/outbox.service';
import { UiService } from '../../core/ui.service';
import { categoryColor } from '../../shared/colors';
import { LocalDatePipe } from '../../shared/local-date.pipe';
import { SyncMarkerNote } from '../../shared/sync-marker-note';
import { People } from '../sharing/people';
import { QuickList } from '../tasks/quick-list';
import { confirmCategoryDelete } from './confirm-delete';

@Component({
  selector: 'app-category-detail',
  imports: [
    IonBackButton,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonIcon,
    IonItem,
    IonLabel,
    IonList,
    IonListHeader,
    IonNote,
    IonRouterLink,
    IonTitle,
    IonToolbar,
    LocalDatePipe,
    People,
    QuickList,
    SyncMarkerNote,
    RouterLink,
    TranslatePipe,
  ],
  templateUrl: './category-detail.page.html',
  styleUrl: '../detail-page.scss',
})
export default class CategoryDetailPage {
  private readonly store = inject(CategoriesStore);
  private readonly eventsStore = inject(EventsStore);
  private readonly notesStore = inject(NotesStore);
  private readonly tasksStore = inject(TasksStore);
  private readonly router = inject(Router);
  private readonly outbox = inject(OutboxService);
  private readonly ui = inject(UiService);

  readonly id = input.required<string>();

  protected readonly colorOf = categoryColor;
  protected readonly quickList = viewChild(QuickList);
  protected readonly category = computed(() => this.store.find(Number(this.id())));
  protected readonly own = computed(() => {
    const category = this.category();
    return !!category && isOwn(category);
  });
  protected readonly editable = computed(() => this.store.canEdit(this.category()?.id ?? NaN));
  protected readonly events = this.eventsStore.watchQuery({ ordering: '-start_date' }, 20);
  protected readonly notes = this.notesStore.watchQuery({ ordering: '-created_at' }, 20);
  protected readonly tasks = computed(() => {
    const id = this.category()?.id;
    return this.tasksStore.items().filter((task) => id !== undefined && task.category === id);
  });

  constructor() {
    effect(() => {
      const id = this.outbox.resolve(Number(this.id()));
      // A category created offline has no items on the server yet.
      const local = isTemporaryId(id);
      void Promise.all([
        this.store.get(id),
        local ? undefined : this.events.setParams({ category: id }),
        local ? undefined : this.notes.setParams({ category: id }),
        this.tasksStore.load(),
      ]).catch((error) => this.ui.loadError(error));
    });
  }

  showMore(query: { loadMore(): Promise<void> }) {
    query.loadMore().catch((error) => this.ui.loadError(error));
  }

  async remove() {
    const category = this.category();
    if (!category || !(await confirmCategoryDelete(this.ui, category))) return;
    try {
      await this.store.remove(category.id);
      await this.ui.toast('categories.delete.done');
      await this.router.navigateByUrl('/categories', { replaceUrl: true });
    } catch (error) {
      await this.ui.error(error);
    }
  }
}
