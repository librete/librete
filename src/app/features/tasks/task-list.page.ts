import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonBadge } from '@ionic/angular/ion-badge';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonCheckbox } from '@ionic/angular/ion-checkbox';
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
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { IonSkeletonText } from '@ionic/angular/ion-skeleton-text';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { Task } from '../../core/models';
import { CategoriesStore, TasksStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { EmptyState } from '../../shared/empty-state';
import { LocalDatePipe } from '../../shared/local-date.pipe';
import { matchesSearch } from '../search';
import { comparePriority, priorityColor, toggleTask } from './task-status';

type Filter = 'active' | 'finished' | 'all';
type Order = 'newest' | 'oldest' | 'priority' | 'start' | 'name';

@Component({
  selector: 'app-task-list',
  imports: [
    IonBadge,
    IonButtons,
    IonCheckbox,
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
  templateUrl: './task-list.page.html',
  styleUrl: '../list-page.scss',
})
export default class TaskListPage {
  protected readonly store = inject(TasksStore);
  protected readonly categories = inject(CategoriesStore);
  private readonly ui = inject(UiService);

  protected readonly filter = signal<Filter>('active');
  protected readonly order = signal<Order>('priority');
  protected readonly search = signal('');
  protected readonly priorityColor = priorityColor;

  protected readonly tasks = computed(() => {
    const filter = this.filter();
    const order = this.order();
    const time = (value: string | null) => (value ? new Date(value).getTime() : Infinity);
    return this.store
      .items()
      .filter((task) => filter === 'all' || task.status === filter)
      .filter((task) => matchesSearch(this.search(), task.name, task.description))
      .sort((a, b) => {
        switch (order) {
          case 'oldest':
            return time(a.created_at) - time(b.created_at);
          case 'start':
            return time(a.start_date) - time(b.start_date);
          case 'name':
            return a.name.localeCompare(b.name);
          case 'priority':
            return comparePriority(a, b) || time(b.created_at) - time(a.created_at);
          default:
            return time(b.created_at) - time(a.created_at);
        }
      });
  });

  constructor() {
    void this.load();
  }

  parentName(task: Task): string | undefined {
    return task.parent === null ? undefined : this.store.byId().get(task.parent)?.name;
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

  toggle(task: Task, event: Event) {
    event.stopPropagation();
    void toggleTask(task, this.store, this.ui);
  }

  async remove(task: Task, sliding: IonItemSliding) {
    await sliding.close();
    const confirmed = await this.ui.confirm({
      header: 'tasks.delete.title',
      message: 'tasks.delete.message',
      params: { name: task.name },
    });
    if (!confirmed) return;
    try {
      await this.store.remove(task.id);
      void this.categories.refresh();
      await this.ui.toast('tasks.delete.done');
    } catch (error) {
      await this.ui.error(error);
    }
  }
}
