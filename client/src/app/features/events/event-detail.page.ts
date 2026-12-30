import { Component, computed, effect, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonBackButton } from '@ionic/angular/ion-back-button';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonChip } from '@ionic/angular/ion-chip';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { CategoriesStore, EventsStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { categoryColor } from '../../shared/colors';
import { injectLeaveDeleted } from '../../shared/leave-deleted';
import { LocalDatePipe, PeriodPipe } from '../../shared/local-date.pipe';
import { RepeatRulePipe } from '../../shared/repeat/repeat-rule.pipe';
import { SyncMarkerNote } from '../../shared/sync-marker-note';
import { ReminderPipe } from '../../shared/reminders';

@Component({
  selector: 'app-event-detail',
  imports: [
    IonBackButton,
    IonButton,
    IonButtons,
    IonChip,
    IonContent,
    IonHeader,
    IonIcon,
    IonItem,
    IonLabel,
    IonList,
    IonRouterLink,
    IonTitle,
    IonToolbar,
    LocalDatePipe,
    PeriodPipe,
    RepeatRulePipe,
    SyncMarkerNote,
    ReminderPipe,
    RouterLink,
    TranslatePipe,
  ],
  templateUrl: './event-detail.page.html',
  styleUrl: '../detail-page.scss',
})
export default class EventDetailPage {
  private readonly store = inject(EventsStore);
  private readonly categories = inject(CategoriesStore);
  private readonly leaveDeleted = injectLeaveDeleted('/events');
  private readonly ui = inject(UiService);

  /** Route parameter. */
  readonly id = input.required<string>();

  protected readonly event = computed(() => this.store.find(Number(this.id())));
  protected readonly colorOf = categoryColor;
  protected readonly category = computed(() => {
    const event = this.event();
    return event ? this.categories.byId().get(event.category) : undefined;
  });

  protected readonly editable = computed(() =>
    this.categories.canEdit(this.event()?.category ?? NaN),
  );

  constructor() {
    effect(() => {
      const id = Number(this.id());
      void Promise.all([this.store.get(id), this.categories.load()]).catch((error) =>
        this.ui.loadError(error),
      );
    });
  }

  async remove() {
    const event = this.event();
    if (!event) return;
    const confirmed = await this.ui.confirm({
      header: 'events.delete.title',
      message: 'events.delete.message',
      params: { name: event.name },
    });
    if (!confirmed) return;
    try {
      await this.store.remove(event.id);
      await this.ui.toast('events.delete.done');
      await this.leaveDeleted();
    } catch (error) {
      await this.ui.error(error);
    }
  }
}
