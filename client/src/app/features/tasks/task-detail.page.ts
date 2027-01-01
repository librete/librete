import { Component, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { IonBackButton } from '@ionic/angular/ion-back-button';
import { IonBadge } from '@ionic/angular/ion-badge';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonCheckbox } from '@ionic/angular/ion-checkbox';
import { IonChip } from '@ionic/angular/ion-chip';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonListHeader } from '@ionic/angular/ion-list-header';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { AssistantService } from '../../core/assistant.service';
import { Task } from '../../core/models';
import { CategoriesStore, TasksStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { categoryColor } from '../../shared/colors';
import { injectLeaveDeleted } from '../../shared/leave-deleted';
import { LocalDatePipe } from '../../shared/local-date.pipe';
import { ReminderPipe } from '../../shared/reminders';
import { RepeatRulePipe } from '../../shared/repeat/repeat-rule.pipe';
import { SyncMarkerNote } from '../../shared/sync-marker-note';
import { QuickList } from './quick-list';
import { priorityColor, toggleTask } from './task-status';

@Component({
  selector: 'app-task-detail',
  imports: [
    IonBackButton,
    IonBadge,
    IonButton,
    IonButtons,
    IonCheckbox,
    IonChip,
    IonContent,
    IonHeader,
    IonIcon,
    IonItem,
    IonLabel,
    IonList,
    IonListHeader,
    IonRouterLink,
    IonTitle,
    IonToolbar,
    LocalDatePipe,
    QuickList,
    ReminderPipe,
    RepeatRulePipe,
    SyncMarkerNote,
    RouterLink,
    TranslatePipe,
  ],
  templateUrl: './task-detail.page.html',
  styleUrl: '../detail-page.scss',
})
export default class TaskDetailPage {
  private readonly store = inject(TasksStore);
  protected readonly categories = inject(CategoriesStore);
  private readonly router = inject(Router);
  /** Subtasks are deleted too, and one of them may be the previous page. */
  private readonly leaveDeleted = injectLeaveDeleted('/tasks', (url) => {
    const id = /^\/tasks\/(-?\d+)/.exec(url)?.[1];
    return id !== undefined && !this.store.find(Number(id));
  });
  private readonly ui = inject(UiService);
  protected readonly assistant = inject(AssistantService);

  readonly id = input.required<string>();
  protected readonly priorityColor = priorityColor;
  protected readonly asking = signal(false);
  protected readonly quickList = viewChild(QuickList);

  protected readonly task = computed(() => this.store.find(Number(this.id())));
  protected readonly colorOf = categoryColor;
  protected readonly category = computed(() => {
    const task = this.task();
    return task ? this.categories.byId().get(task.category) : undefined;
  });
  protected readonly parent = computed(() => {
    const task = this.task();
    return task?.parent ? this.store.byId().get(task.parent) : undefined;
  });
  protected readonly subtasks = computed(() => {
    const id = this.task()?.id;
    return this.store.items().filter((task) => id !== undefined && task.parent === id);
  });

  protected readonly editable = computed(() =>
    this.categories.canEdit(this.task()?.category ?? NaN),
  );

  constructor() {
    effect(() => {
      const id = Number(this.id());
      // All tasks are loaded so that subtasks and the parent can be shown.
      void Promise.all([this.store.load(), this.categories.load()])
        .then(() => this.store.get(id))
        .catch((error) => this.ui.loadError(error));
    });
  }

  toggle(task: Task, event?: Event) {
    event?.stopPropagation();
    void toggleTask(task, this.store, this.ui);
  }

  /** Asks in the assistant's conversation, where the suggestions appear. */
  protected async suggestRelated(task: Task) {
    this.asking.set(true);
    try {
      await this.assistant.send(
        this.ui.translate('assistant.related.question', { name: task.name }),
      );
      await this.router.navigateByUrl('/assistant');
    } catch (error) {
      await this.ui.error(error);
    } finally {
      this.asking.set(false);
    }
  }

  async remove() {
    const task = this.task();
    if (!task) return;
    const confirmed = await this.ui.confirm({
      header: 'tasks.delete.title',
      message: this.subtasks().length ? 'tasks.delete.messageWithSubtasks' : 'tasks.delete.message',
      params: { name: task.name, count: this.subtasks().length },
    });
    if (!confirmed) return;
    try {
      await this.store.remove(task.id);
      await this.ui.toast('tasks.delete.done');
      await this.leaveDeleted();
    } catch (error) {
      await this.ui.error(error);
    }
  }
}
