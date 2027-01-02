import { Component, computed, inject, signal } from '@angular/core';
import { IonBadge } from '@ionic/angular/ion-badge';
import { IonButton } from '@ionic/angular/ion-button';
import { IonCheckbox } from '@ionic/angular/ion-checkbox';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonItemDivider } from '@ionic/angular/ion-item-divider';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonSegment } from '@ionic/angular/ion-segment';
import { IonSegmentButton } from '@ionic/angular/ion-segment-button';
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { Preferences } from '@capacitor/preferences';
import { TranslatePipe } from '@ngx-translate/core';

import { Task } from '../../core/models';
import { CategoriesStore, TasksStore, dueDate } from '../../core/stores';
import { SyncMarkers } from '../../core/sync-markers.service';
import { UiService } from '../../core/ui.service';
import { CategoryLabel } from '../../shared/category-label';
import { confirmDelete } from '../../shared/confirm-delete';
import { categoryColor } from '../../shared/colors';
import { EntityList } from '../../shared/entity-list';
import { LocalDatePipe } from '../../shared/local-date.pipe';
import { QuickAdd } from '../../shared/quick-add/quick-add';
import { SwipeItem } from '../../shared/swipe-item';
import { matchesSearch } from '../search';
import {
  DueGroup,
  compareDue,
  comparePriority,
  dueGroup,
  isOverdue,
  priorityColor,
  toggleTask,
} from './task-status';
import { TaskTree } from './task-tree';

type Filter = 'active' | 'finished' | 'all';
interface Row {
  key: number | string;
  group?: DueGroup;
  task?: Task;
}
/** `manual`: the order the user gave them by dragging, with subtasks below their task. */
const ORDERS = ['manual', 'due', 'priority', 'newest', 'oldest', 'name'] as const;
type Order = (typeof ORDERS)[number];
const ORDER_KEY = 'librete.tasks-order';

@Component({
  selector: 'app-task-list',
  imports: [
    IonBadge,
    IonButton,
    IonCheckbox,
    IonIcon,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonSegment,
    IonSegmentButton,
    IonSelect,
    IonSelectOption,
    EntityList,
    CategoryLabel,
    LocalDatePipe,
    QuickAdd,
    SwipeItem,
    TaskTree,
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
  protected readonly order = signal<Order>('manual');
  protected readonly search = signal('');
  protected readonly priorityColor = priorityColor;
  protected readonly dueDate = dueDate;
  protected readonly isOverdue = isOverdue;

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
          case 'manual':
            return 0; // the tree sorts them
          case 'oldest':
            return time(a.created_at) - time(b.created_at);
          case 'due':
            return compareDue(a, b) || comparePriority(a, b);
          case 'name':
            return a.name.localeCompare(b.name);
          case 'priority':
            return comparePriority(a, b) || time(b.created_at) - time(a.created_at);
          default:
            return time(b.created_at) - time(a.created_at);
        }
      });
  });

  /** The list, with group headings (overdue, today…) for active tasks sorted by due date. */
  protected readonly rows = computed<Row[]>(() => {
    if (this.order() === 'manual') return [];
    const tasks = this.tasks();
    if (this.filter() !== 'active' || this.order() !== 'due') {
      return tasks.map((task) => ({ key: task.id, task }));
    }
    const now = new Date();
    const rows: Row[] = [];
    let previous: DueGroup | null = null;
    for (const task of tasks) {
      const group = dueGroup(task, now);
      if (group !== previous) rows.push({ key: group, group });
      rows.push({ key: task.id, task });
      previous = group;
    }
    return rows;
  });

  protected readonly refresh = () => this.load(true);
  protected readonly colorOf = (category: number) =>
    categoryColor(this.categories.byId().get(category));

  constructor() {
    void this.load();
    void this.restoreOrder();
  }

  /** Remembered on this device. */
  protected sortBy(order: Order) {
    this.order.set(order);
    void Preferences.set({ key: ORDER_KEY, value: order }).catch(() => undefined);
  }

  private async restoreOrder() {
    const saved = await Preferences.get({ key: ORDER_KEY }).catch(() => null);
    const order = ORDERS.find((order) => order === saved?.value);
    if (order) this.order.set(order);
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
