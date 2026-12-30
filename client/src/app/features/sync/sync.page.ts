import { Component, computed, inject, signal } from '@angular/core';
import { IonBadge } from '@ionic/angular/ion-badge';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonCard } from '@ionic/angular/ion-card';
import { IonCardContent } from '@ionic/angular/ion-card-content';
import { IonCardHeader } from '@ionic/angular/ion-card-header';
import { IonCardSubtitle } from '@ionic/angular/ion-card-subtitle';
import { IonCardTitle } from '@ionic/angular/ion-card-title';
import { IonCheckbox } from '@ionic/angular/ion-checkbox';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonList } from '@ionic/angular/ion-list';
import { IonListHeader } from '@ionic/angular/ion-list-header';
import { IonMenuButton } from '@ionic/angular/ion-menu-button';
import { IonNote } from '@ionic/angular/ion-note';
import { IonRadio } from '@ionic/angular/ion-radio';
import { IonRadioGroup } from '@ionic/angular/ion-radio-group';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { ConflictsService, FieldChoice } from '../../core/conflicts.service';
import { ConnectivityService } from '../../core/connectivity.service';
import { LanguageService } from '../../core/language.service';
import { Conflict, OutboxService, PendingChange } from '../../core/outbox.service';
import { CategoriesStore, TasksStore } from '../../core/stores';
import { SyncService } from '../../core/sync.service';
import { UiService } from '../../core/ui.service';
import { paletteColor } from '../../shared/colors';
import { reminderLabel } from '../../shared/reminders';
import { SyncStatus } from '../../shared/sync-status';

const FIELD_LABELS: Record<string, string> = {
  name: 'common.fields.name',
  description: 'common.fields.description',
  category: 'common.fields.category',
  text: 'notes.fields.text',
  location: 'events.fields.location',
  start_date: 'events.fields.start',
  end_date: 'events.fields.end',
  priority: 'tasks.fields.priority',
  status: 'tasks.fields.status',
  parent: 'tasks.fields.parent',
  finished_at: 'tasks.fields.finishedAt',
  reminders: 'reminders.title',
  color: 'categories.fields.color',
  delete_finished_after: 'categories.fields.deleteFinishedAfter',
};

/** Sync status, changes waiting to be sent, and conflicts to resolve. */
@Component({
  selector: 'app-sync',
  imports: [
    IonBadge,
    IonButton,
    IonButtons,
    IonCard,
    IonCardContent,
    IonCardHeader,
    IonCardSubtitle,
    IonCardTitle,
    IonCheckbox,
    IonContent,
    IonHeader,
    IonIcon,
    IonItem,
    IonLabel,
    IonList,
    IonListHeader,
    IonMenuButton,
    IonNote,
    IonRadio,
    IonRadioGroup,
    IonTitle,
    IonToolbar,
    SyncStatus,
    TranslatePipe,
  ],
  templateUrl: './sync.page.html',
  styleUrl: './sync.page.scss',
})
export default class SyncPage {
  protected readonly outbox = inject(OutboxService);
  protected readonly conflicts = inject(ConflictsService);
  protected readonly connectivity = inject(ConnectivityService);
  protected readonly sync = inject(SyncService);
  private readonly ui = inject(UiService);
  private readonly translate = inject(TranslateService);
  private readonly language = inject(LanguageService);
  private readonly categories = inject(CategoriesStore);
  private readonly tasks = inject(TasksStore);

  /** Per conflict: the user's choice for each field. */
  protected readonly choices = signal<Record<string, Record<string, FieldChoice>>>({});
  protected readonly keepCopy = signal<Record<string, boolean>>({});
  protected readonly busy = signal(false);
  protected readonly pending = computed(() => this.outbox.changes());

  async syncNow() {
    this.busy.set(true);
    try {
      this.connectivity.checkNow();
      await this.sync.syncAll();
    } finally {
      this.busy.set(false);
    }
  }

  async discard(change: PendingChange) {
    const confirmed = await this.ui.confirm({
      header: 'sync.discard.title',
      message: 'sync.discard.message',
      params: { name: change.name },
      confirm: 'sync.discard.confirm',
    });
    if (confirmed) this.outbox.discard(change);
  }

  label(field: string): string {
    return FIELD_LABELS[field] ?? field;
  }

  choice(conflict: Conflict, field: string): FieldChoice | undefined {
    return this.choices()[conflict.key]?.[field];
  }

  choose(conflict: Conflict, field: string, value: FieldChoice) {
    this.choices.update((all) => ({
      ...all,
      [conflict.key]: { ...all[conflict.key], [field]: value },
    }));
  }

  complete(conflict: Conflict): boolean {
    return conflict.fields.every((field) => this.choice(conflict, field));
  }

  setKeepCopy(conflict: Conflict, value: boolean) {
    this.keepCopy.update((all) => ({ ...all, [conflict.key]: value }));
  }

  /** Field value as text: dates, categories, reminders, choices; "—" when empty. */
  format(field: string, value: unknown): string {
    if (value === null || value === undefined || value === '') return '—';
    if ((field === 'start_date' || field === 'end_date') && typeof value === 'string') {
      const locale = this.language.current() === 'bg' ? 'bg-BG' : 'en-GB';
      return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(value),
      );
    }
    if (field === 'category') return this.categories.find(Number(value))?.name ?? String(value);
    if (field === 'parent') return this.tasks.find(Number(value))?.name ?? String(value);
    if (field === 'priority') return this.translate.instant(`tasks.priorities.${value}`);
    if (field === 'status') return this.translate.instant(`tasks.statuses.${value}`);
    if (field === 'color') {
      const color = paletteColor(String(value));
      return color ? this.translate.instant(`categories.colors.${color.name}`) : String(value);
    }
    if (field === 'reminders' && Array.isArray(value)) {
      return value.length
        ? value
            .map((m: number) => {
              const { key, params } = reminderLabel(m);
              return this.translate.instant(key, params);
            })
            .join(', ')
        : '—';
    }
    return String(value);
  }

  async resolveFields(conflict: Conflict) {
    await this.run(() =>
      this.conflicts.resolveFields(
        conflict,
        this.choices()[conflict.key] ?? {},
        this.keepCopy()[conflict.key] ?? false,
      ),
    );
  }

  async resolveDeleted(conflict: Conflict, restore: boolean) {
    await this.run(async () => {
      // It may be gone with its category, which this device has to know to restore it elsewhere.
      if (restore) await this.sync.sync();
      await this.conflicts.resolveDeletedElsewhere(conflict, restore);
    });
  }

  async resolveEdited(conflict: Conflict, deleteAnyway: boolean) {
    await this.run(() => this.conflicts.resolveEditedElsewhere(conflict, deleteAnyway));
  }

  private async run(action: () => Promise<void>) {
    this.busy.set(true);
    try {
      await action();
      await this.ui.toast('sync.resolved');
    } catch (error) {
      await this.ui.error(error);
    } finally {
      this.busy.set(false);
    }
  }
}
