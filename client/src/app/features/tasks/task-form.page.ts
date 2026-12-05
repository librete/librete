import { Component, computed, inject, input, OnInit, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonBackButton } from '@ionic/angular/ion-back-button';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonInput } from '@ionic/angular/ion-input';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { IonText } from '@ionic/angular/ion-text';
import { IonTextarea } from '@ionic/angular/ion-textarea';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { Priority, TaskStatus } from '../../core/models';
import { applyServerErrors } from '../../core/server-errors';
import { CategoriesStore, TasksStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { fromLocalInput, toLocalInput } from '../../shared/dates';
import { FormError } from '../../shared/form-error';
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
    IonRouterLink,
    IonSelect,
    IonSelectOption,
    IonText,
    IonTextarea,
    IonTitle,
    IonToolbar,
    FormError,
    ReactiveFormsModule,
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

  readonly id = input<string>();
  readonly category = input<string>();
  readonly parent = input<string>();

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
      description: [''],
    },
    { validators: endAfterStart() },
  );

  /** A task cannot be moved under itself or one of its subtasks. */
  protected readonly parentOptions = computed(() => {
    const id = Number(this.id());
    if (!id) return this.store.items();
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
    return this.store.items().filter((task) => !excluded.has(task.id));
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
        this.form.patchValue({
          ...task,
          start_date: toLocalInput(task.start_date),
          end_date: toLocalInput(task.end_date),
        });
      } else {
        this.form.patchValue({
          category: this.category()
            ? Number(this.category())
            : this.categories.items().length === 1
              ? this.categories.items()[0].id
              : null,
          parent: this.parent() ? Number(this.parent()) : null,
        });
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
      start_date: fromLocalInput(value.start_date),
      end_date: fromLocalInput(value.end_date),
    };
    try {
      const id = this.id();
      const task = id ? await this.store.update(Number(id), input) : await this.store.create(input);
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
}
