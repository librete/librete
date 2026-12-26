import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { IonBackButton } from '@ionic/angular/ion-back-button';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonInput } from '@ionic/angular/ion-input';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonSegment } from '@ionic/angular/ion-segment';
import { IonSegmentButton } from '@ionic/angular/ion-segment-button';
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { IonText } from '@ionic/angular/ion-text';
import { IonTextarea } from '@ionic/angular/ion-textarea';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { AuthService } from '../../core/auth.service';
import { applyServerErrors } from '../../core/server-errors';
import { CategoriesStore, EventsStore, NotesStore, TasksStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { fromLocalInput, toLocalInput } from '../../shared/dates';
import { FormError } from '../../shared/form-error';
import { DEFAULT_REMINDERS } from '../../shared/reminders';
import { fromShared } from './shared-text';

type Kind = 'note' | 'task' | 'event';

const HOUR = 60 * 60 * 1000;

/** The next full hour, as a starting point for an event. */
function nextHour(): string {
  return toLocalInput(new Date(Math.ceil((Date.now() + 1) / HOUR) * HOUR).toISOString());
}

/**
 * Turns a link or text shared from another app into a note, task or event. Opened by the
 * installed PWA (`share_target` in manifest.webmanifest) and by the Android app
 * (MainActivity) with `?title=&text=&url=`.
 */
@Component({
  selector: 'app-share',
  imports: [
    IonBackButton,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonInput,
    IonLabel,
    IonSegment,
    IonSegmentButton,
    IonSelect,
    IonSelectOption,
    IonText,
    IonTextarea,
    IonTitle,
    IonToolbar,
    FormError,
    ReactiveFormsModule,
    TranslatePipe,
  ],
  templateUrl: './share.page.html',
  styleUrl: '../form-page.scss',
})
export default class SharePage {
  protected readonly categories = inject(CategoriesStore);
  private readonly events = inject(EventsStore);
  private readonly notes = inject(NotesStore);
  private readonly tasks = inject(TasksStore);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly ui = inject(UiService);
  private readonly fb = inject(FormBuilder);

  readonly title = input<string>();
  readonly text = input<string>();
  readonly url = input<string>();

  protected readonly kinds: Kind[] = ['note', 'task', 'event'];
  protected readonly kind = signal<Kind>('note');
  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);

  protected readonly form = this.fb.group({
    name: this.fb.nonNullable.control('', [Validators.required, Validators.maxLength(254)]),
    category: this.fb.control<number | null>(null, Validators.required),
    /** An event's start, or a task's due date (optional). */
    date: this.fb.nonNullable.control(''),
    text: this.fb.nonNullable.control(''),
  });
  private readonly date = toSignal(this.form.controls.date.valueChanges, { initialValue: '' });
  protected readonly dateMissing = computed(() => this.kind() === 'event' && !this.date());

  constructor() {
    // Again when something else is shared while this page is open.
    effect(() => {
      const shared = { title: this.title(), text: this.text(), url: this.url() };
      untracked(() => {
        this.submitted.set(false);
        this.form.patchValue(fromShared(shared));
      });
    });
    void this.loadCategories();
  }

  private async loadCategories() {
    // Offline, the cached categories are used.
    await this.categories.load().catch((error) => this.ui.loadError(error));
    if (this.form.value.category === null) {
      this.form.patchValue({ category: this.categories.editable()[0]?.id ?? null });
    }
  }

  protected setKind(kind: Kind) {
    this.kind.set(kind);
    if (kind === 'event' && !this.form.value.date) this.form.patchValue({ date: nextHour() });
  }

  async save() {
    this.submitted.set(true);
    if (this.form.invalid || this.dateMissing()) {
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    try {
      const path = await this.create();
      await this.ui.saved();
      await this.router.navigate(path, { replaceUrl: true });
    } catch (error) {
      const messages = applyServerErrors(this.form, error);
      if (messages.length) await this.ui.error(error, messages);
    } finally {
      this.busy.set(false);
    }
  }

  private async create(): Promise<[string, number]> {
    const value = this.form.getRawValue();
    const name = value.name.trim();
    const text = value.text.trim();
    const category = value.category!;
    const date = fromLocalInput(value.date);
    switch (this.kind()) {
      case 'note':
        // A note needs a text.
        return ['/notes', (await this.notes.create({ name, category, text: text || name })).id];
      case 'task': {
        const task = await this.tasks.create({
          name,
          category,
          parent: null,
          start_date: null,
          end_date: date,
          description: text,
          priority: '',
          status: 'active',
        });
        return ['/tasks', task.id];
      }
      case 'event': {
        const event = await this.events.create({
          name,
          category,
          start_date: date!,
          end_date: new Date(new Date(date!).getTime() + HOUR).toISOString(),
          location: '',
          description: text,
          reminders: this.auth.user()?.default_reminders ?? DEFAULT_REMINDERS,
        });
        return ['/events', event.id];
      }
    }
  }
}
