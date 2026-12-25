import { Component, inject, input, OnInit, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonBackButton } from '@ionic/angular/ion-back-button';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonInput } from '@ionic/angular/ion-input';
import { IonNote } from '@ionic/angular/ion-note';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { IonText } from '@ionic/angular/ion-text';
import { IonTextarea } from '@ionic/angular/ion-textarea';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { AssistantService } from '../../core/assistant.service';
import { AuthService } from '../../core/auth.service';
import { PushService } from '../../core/push.service';
import { ReminderScheduler } from '../../core/reminder-scheduler.service';
import { applyServerErrors } from '../../core/server-errors';
import { CategoriesStore, EventsStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { fromLocalInput, toLocalInput } from '../../shared/dates';
import { FormError } from '../../shared/form-error';
import {
  DEFAULT_REMINDERS,
  REMINDER_OPTIONS,
  ReminderPipe,
  normalizeReminders,
} from '../../shared/reminders';
import { RepeatPicker } from '../../shared/repeat/repeat-picker';
import { endAfterStart } from '../../shared/validators';
import { prefilledDates } from '../calendar/calendar-data';

function nextFullHour(offsetHours = 0): string {
  const date = new Date();
  date.setMinutes(0, 0, 0);
  date.setHours(date.getHours() + 1 + offsetHours);
  return toLocalInput(date.toISOString());
}

@Component({
  selector: 'app-event-form',
  imports: [
    IonBackButton,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonInput,
    IonNote,
    IonRouterLink,
    IonSelect,
    IonSelectOption,
    IonText,
    IonTextarea,
    IonTitle,
    IonToolbar,
    FormError,
    ReminderPipe,
    ReactiveFormsModule,
    RepeatPicker,
    RouterLink,
    TranslatePipe,
  ],
  templateUrl: './event-form.page.html',
  styleUrl: '../form-page.scss',
})
export default class EventFormPage implements OnInit {
  private readonly store = inject(EventsStore);
  protected readonly categories = inject(CategoriesStore);
  private readonly router = inject(Router);
  private readonly ui = inject(UiService);
  private readonly auth = inject(AuthService);
  private readonly assistant = inject(AssistantService);
  private readonly reminders = inject(ReminderScheduler);
  protected readonly push = inject(PushService);
  protected readonly reminderOptions = REMINDER_OPTIONS;

  /** Route parameter; absent when creating. */
  readonly id = input<string>();
  /** Optional `?category=` query parameter to preselect a category. */
  readonly category = input<string>();
  /** Optional `?start=<ISO date>` (e.g. a calendar slot): prefills start, and end an hour later. */
  readonly start = input<string>();
  /** `?proposal=<id>`: prefilled with a suggestion of the assistant, accepted by saving. */
  readonly proposal = input<string>();

  protected readonly busy = signal(false);
  protected readonly submitted = signal(false);
  protected readonly form = inject(FormBuilder).nonNullable.group(
    {
      name: ['', [Validators.required, Validators.maxLength(254)]],
      category: [null as number | null, Validators.required],
      start_date: [nextFullHour(), Validators.required],
      end_date: [nextFullHour(1), Validators.required],
      location: ['', Validators.maxLength(254)],
      description: [''],
      reminders: [[] as number[]],
      recurrence: [null as string | null],
    },
    { validators: endAfterStart() },
  );
  protected readonly startValue = toSignal(this.form.controls.start_date.valueChanges, {
    initialValue: this.form.controls.start_date.value,
  });
  /** An override (one changed occurrence of a series) cannot repeat itself. */
  protected readonly isOverride = signal(false);

  async ngOnInit() {
    try {
      // Offline, the cached categories are used.
      await this.categories.load().catch((error) => this.ui.loadError(error));
      const id = this.id();
      if (id) {
        const event = await this.store.get(Number(id));
        this.isOverride.set(!!event.recurrence_parent);
        this.form.patchValue({
          ...event,
          recurrence: event.recurrence ?? null,
          start_date: toLocalInput(event.start_date),
          end_date: toLocalInput(event.end_date),
        });
      } else {
        this.form.patchValue({
          reminders: this.auth.user()?.default_reminders ?? DEFAULT_REMINDERS,
        });
        const dates = prefilledDates(this.start());
        if (dates) {
          this.form.patchValue({
            start_date: toLocalInput(dates.start.toISOString()),
            end_date: toLocalInput(dates.end.toISOString()),
          });
        }
      }
      if (!id && this.category()) {
        this.form.patchValue({ category: Number(this.category()) });
      } else if (!id && this.categories.editable().length === 1) {
        this.form.patchValue({ category: this.categories.editable()[0].id });
      }
      const payload = (await this.assistant.proposal(this.proposal()))?.payload;
      if (payload) {
        this.form.patchValue({
          ...payload,
          start_date: toLocalInput(payload.start_date),
          end_date: toLocalInput(payload.end_date),
        } as object);
      }
    } catch (error) {
      await this.ui.loadError(error);
    }
  }

  async save() {
    this.submitted.set(true);
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    const value = this.form.getRawValue();
    const input = {
      ...value,
      category: value.category!,
      start_date: fromLocalInput(value.start_date)!,
      end_date: fromLocalInput(value.end_date)!,
      reminders: normalizeReminders(value.reminders ?? []),
      recurrence: value.recurrence || null,
    };
    try {
      const id = this.id();
      const proposal = await this.assistant.proposal(this.proposal());
      const event = id
        ? await this.store.update(Number(id), input)
        : await this.store.create(input, proposal?.client_id);
      await this.assistant.accepted(proposal);
      if (input.reminders.length) {
        // First event with a reminder: ask for the notification permission (Android).
        void this.reminders.requestPermission();
      }
      await this.ui.saved();
      await this.router.navigate(['/events', event.id], { replaceUrl: true });
    } catch (error) {
      const messages = applyServerErrors(this.form, error);
      if (messages.length) {
        await this.ui.error(error, messages);
      }
    } finally {
      this.busy.set(false);
    }
  }
}
