import { Component, computed, effect, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonBackButton } from '@ionic/angular/ion-back-button';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonChip } from '@ionic/angular/ion-chip';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { CategoriesStore, NotesStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { categoryColor } from '../../shared/colors';
import { injectLeaveDeleted } from '../../shared/leave-deleted';
import { LocalDatePipe } from '../../shared/local-date.pipe';
import { taskProgress, toggleTask } from '../../shared/markdown/markdown';
import { MarkdownView } from '../../shared/markdown/markdown-view';
import { SyncMarkerNote } from '../../shared/sync-marker-note';

@Component({
  selector: 'app-note-detail',
  imports: [
    IonBackButton,
    IonButton,
    IonButtons,
    IonChip,
    IonContent,
    IonHeader,
    IonIcon,
    IonLabel,
    IonRouterLink,
    IonTitle,
    IonToolbar,
    LocalDatePipe,
    MarkdownView,
    SyncMarkerNote,
    RouterLink,
    TranslatePipe,
  ],
  templateUrl: './note-detail.page.html',
  styleUrl: '../detail-page.scss',
})
export default class NoteDetailPage {
  private readonly store = inject(NotesStore);
  private readonly categories = inject(CategoriesStore);
  private readonly leaveDeleted = injectLeaveDeleted('/notes');
  private readonly ui = inject(UiService);

  readonly id = input.required<string>();

  protected readonly note = computed(() => this.store.find(Number(this.id())));
  protected readonly colorOf = categoryColor;
  protected readonly category = computed(() => {
    const note = this.note();
    return note ? this.categories.byId().get(note.category) : undefined;
  });

  /** "2 of 5 done" for notes with a checklist. */
  protected readonly progress = computed(() => {
    const note = this.note();
    const progress = note ? taskProgress(note.text) : null;
    return progress?.total ? progress : null;
  });

  protected readonly editable = computed(() =>
    this.categories.canEdit(this.note()?.category ?? NaN),
  );

  constructor() {
    effect(() => {
      const id = Number(this.id());
      void this.store.markOpened(id);
      void Promise.all([this.store.get(id), this.categories.load()]).catch((error) =>
        this.ui.loadError(error),
      );
    });
  }

  /** Ticks or unticks a checklist item: rewrites only its line (works offline). */
  async toggleTask(index: number) {
    const note = this.note();
    if (!note) return;
    try {
      await this.store.update(note.id, { text: toggleTask(note.text, index) });
    } catch (error) {
      await this.ui.error(error);
    }
  }

  async remove() {
    const note = this.note();
    if (!note) return;
    const confirmed = await this.ui.confirm({
      header: 'notes.delete.title',
      message: 'notes.delete.message',
      params: { name: note.name },
    });
    if (!confirmed) return;
    try {
      await this.store.remove(note.id);
      await this.ui.toast('notes.delete.done');
      await this.leaveDeleted();
    } catch (error) {
      await this.ui.error(error);
    }
  }
}
