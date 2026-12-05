import { Component, computed, inject, signal } from '@angular/core';
import { IonBadge } from '@ionic/angular/ion-badge';
import { IonCheckbox } from '@ionic/angular/ion-checkbox';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonSegment } from '@ionic/angular/ion-segment';
import { IonSegmentButton } from '@ionic/angular/ion-segment-button';
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { TranslatePipe } from '@ngx-translate/core';

import { Task } from '../../core/models';
import { CategoriesStore, TasksStore } from '../../core/stores';
import { SyncMarkers } from '../../core/sync-markers.service';
import { UiService } from '../../core/ui.service';
import { confirmDelete } from '../../shared/confirm-delete';
import { categoryColor } from '../../shared/colors';
import { EntityList } from '../../shared/entity-list';
import { LocalDatePipe } from '../../shared/local-date.pipe';
import { QuickAdd } from '../../shared/quick-add/quick-add';
import { SwipeItem } from '../../shared/swipe-item';
import { matchesSearch } from '../search';
import { comparePriority, priorityColor, toggleTask } from './task-status';

type Filter = 'active' | 'finished' | 'all';
type Order = 'newest' | 'oldest' | 'priority' | 'start' | 'name';

@Component({
  selector: 'app-task-list',
  imports: [
    IonBadge,
    IonCheckbox,
    IonIcon,
    IonItem,
    IonLabel,
    IonSegment,
    IonSegmentButton,
    IonSelect,
    IonSelectOption,
    EntityList,
    LocalDatePipe,
    QuickAdd,
    SwipeItem,
    TranslatePipe,
  ],
  templateUrl: './task-list.page.html',
  styleUrl: '../list-page.scss',
})
export default class TaskListPage {
  protected readonly store = inject(TasksStore);
  protected readonly categories = inject(CategoriesStore);
  private readonly ui = inject(UiService);
  protected readonly markers = inject(SyncMarkers);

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

  protected readonly refresh = () => this.load(true);
  protected readonly colorOf = (category: number) =>
    categoryColor(this.categories.byId().get(category));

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
      await this.ui.loadError(error);
    }
  }

  toggle(task: Task, event: Event) {
    event.stopPropagation();
    void toggleTask(task, this.store, this.ui);
  }

  remove(task: Task) {
    return confirmDelete(this.ui, 'tasks', task, () => this.store.remove(task.id));
  }
}
