import { Component, computed, inject, input, OnInit, signal } from '@angular/core';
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
import { Priority, RepeatFrom, TaskStatus } from '../../core/models';
import { PushService } from '../../core/push.service';
import { ReminderScheduler } from '../../core/reminder-scheduler.service';
import { applyServerErrors } from '../../core/server-errors';
import { CategoriesStore, TasksStore, isOwn } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { fromLocalInput, toLocalInput } from '../../shared/dates';
import { FormError } from '../../shared/form-error';
import { REMINDER_OPTIONS, ReminderPipe, normalizeReminders } from '../../shared/reminders';
import { RepeatPicker, deviceTimeZone } from '../../shared/repeat/repeat-picker';
import { intervalRule } from '../../shared/repeat/repeat-rule';
import { endAfterStart } from '../../shared/validators';
import { PRIORITIES } from './task-status';

@Component({
  selector: 'app-task-form',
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
    ReactiveFormsModule,
    ReminderPipe,
    RepeatPicker,
    RouterLink,
    TranslatePipe,
  ],
  templateUrl: './task-form.page.html',
  styleUrl: '../form-page.scss',
})
export default class TaskFormPage implements OnInit {
  private readonly store = inject(TasksStore);
  protected readonly categories = inject(CategoriesStore);
  private readonly router = inject(Router);
  private readonly ui = inject(UiService);
  private readonly auth = inject(AuthService);
  private readonly assistant = inject(AssistantService);
  protected readonly push = inject(PushService);
  private readonly reminders = inject(ReminderScheduler);
  protected readonly reminderOptions = REMINDER_OPTIONS;

  readonly id = input<string>();
  readonly category = input<string>();
  readonly parent = input<string>();
  /** `?proposal=<id>`: prefilled with a suggestion of the assistant, accepted by saving. */
  readonly proposal = input<string>();

  protected readonly priorities = PRIORITIES;
  protected readonly busy = signal(false);
  protected readonly submitted = signal(false);
  protected readonly form = inject(FormBuilder).nonNullable.group(
    {
      name: ['', [Validators.required, Validators.maxLength(254)]],
      category: [null as number | null, Validators.required],
      parent: [null as number | null],
      start_date: [''],
      end_date: [''],
      priority: ['' as Priority],
      status: ['active' as TaskStatus],
      finished_at: [''],
      description: [''],
      reminders: [[] as number[]],
      repeat: [null as string | null],
      repeat_from: ['due' as RepeatFrom],
    },
    { validators: endAfterStart() },
  );
  private readonly values = toSignal(this.form.valueChanges, { initialValue: this.form.value });
  /** Reminders and repetitions count from the due date (`end_date`, else `start_date`). */
  protected readonly due = computed(() => this.values().end_date || this.values().start_date || '');
  protected readonly finished = computed(() => this.values().status === 'finished');
  /** The rule as it is saved when counted from the completion; null when it can't be. */
  protected readonly interval = computed(() => {
    const rule = this.values().repeat;
    return this.due() && rule ? intervalRule(rule, deviceTimeZone()) : null;
  });
  /** The loaded task's `finished_at`: the input has no seconds, so it is kept unless edited. */
  private finishedAt: string | null = null;

  /** The category the form was opened with. */
  private initialCategory: number | null = null;

  /**
   * A task cannot be moved under itself or one of its subtasks. A parent in someone else's
   * category must be in the same one, otherwise not everyone would see it.
   */
  protected readonly parentOptions = computed(() => {
    const id = Number(this.id());
    const category = this.categories.byId().get(this.values().category ?? NaN);
    const own = new Set(this.categories.own().map((item) => item.id));
    const items = this.store
      .items()
      .filter((task) =>
        category && !isOwn(category) ? task.category === category.id : own.has(task.category),
      );
    if (!id) return items;
    const excluded = new Set([id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const task of this.store.items()) {
        if (task.parent !== null && excluded.has(task.parent) && !excluded.has(task.id)) {
          excluded.add(task.id);
          grew = true;
        }
      }
    }
    return items.filter((task) => !excluded.has(task.id));
  });

  async ngOnInit() {
    try {
      // Offline, the cached categories and tasks are used.
      await Promise.all([this.categories.load(), this.store.load()]).catch((error) =>
        this.ui.loadError(error),
      );
      const id = this.id();
      if (id) {
        const task = await this.store.get(Number(id));
        this.finishedAt = task.finished_at ?? null;
        this.form.patchValue({
          ...task,
          finished_at: toLocalInput(task.finished_at),
          repeat: task.repeat ?? null,
          repeat_from: task.repeat_from ?? 'due',
          start_date: toLocalInput(task.start_date),
          end_date: toLocalInput(task.end_date),
        });
      } else {
        this.form.patchValue({
          category: this.category()
            ? Number(this.category())
            : this.categories.editable().length === 1
              ? this.categories.editable()[0].id
              : null,
          parent: this.parent() ? Number(this.parent()) : null,
          reminders: this.auth.user()?.default_task_reminders ?? [],
        });
      }
      const payload = (await this.assistant.proposal(this.proposal()))?.payload;
      if (payload) {
        this.form.patchValue({
          ...payload,
          ...(payload.start_date && { start_date: toLocalInput(payload.start_date) }),
          ...(payload.end_date && { end_date: toLocalInput(payload.end_date) }),
        } as object);
      }
      this.initialCategory = this.form.getRawValue().category;
    } catch (error) {
      await this.ui.loadError(error);
    }
  }

  /** Finishing a task in the form suggests the current time, which can be corrected. */
  protected statusChanged() {
    const finishedAt = this.form.controls.finished_at;
    if (this.form.value.status === 'finished' && !finishedAt.value) {
      finishedAt.setValue(toLocalInput(new Date().toISOString()));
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
    const interval = value.repeat_from === 'completion' ? this.interval() : null;
    const input = {
      ...value,
      category: value.category!,
      parent: this.parentInput(),
      start_date: fromLocalInput(value.start_date),
      end_date: fromLocalInput(value.end_date),
      finished_at: this.finishedAtInput(),
      reminders: normalizeReminders(value.reminders ?? []),
      // The API refuses a repetition without a date; the picker is hidden then.
      repeat: interval ?? ((this.due() && value.repeat) || null),
      repeat_from: interval ? ('completion' as const) : ('due' as const),
    };
    try {
      const id = this.id();
      const proposal = await this.assistant.proposal(this.proposal());
      const task = id
        ? await this.store.update(Number(id), input)
        : await this.store.create(input, proposal?.client_id);
      await this.assistant.accepted(proposal);
      if (input.reminders.length && this.due()) {
        // First task with a reminder: ask for the notification permission (Android).
        void this.reminders.requestPermission();
      }
      await this.ui.saved();
      await this.router.navigate(['/tasks', task.id], { replaceUrl: true });
    } catch (error) {
      const messages = applyServerErrors(this.form, error);
      if (messages.length) {
        await this.ui.error(error, messages);
      }
    } finally {
      this.busy.set(false);
    }
  }

  private parentInput(): number | null {
    const { category, parent } = this.form.getRawValue();
    // A parent that isn't among the options may just be one this user can't see.
    return category === this.initialCategory ||
      this.parentOptions().some((task) => task.id === parent)
      ? parent
      : null;
  }

  private finishedAtInput(): string | null {
    const { status, finished_at } = this.form.getRawValue();
    if (status !== 'finished') return null;
    return finished_at === toLocalInput(this.finishedAt)
      ? this.finishedAt
      : fromLocalInput(finished_at);
  }
}
