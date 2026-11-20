import { Component, inject, input, OnInit, signal } from '@angular/core';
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

import { applyServerErrors } from '../../core/server-errors';
import { CategoriesStore, NotesStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { FormError } from '../../shared/form-error';

@Component({
  selector: 'app-note-form',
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
  templateUrl: './note-form.page.html',
  styleUrl: '../form-page.scss',
})
export default class NoteFormPage implements OnInit {
  private readonly store = inject(NotesStore);
  protected readonly categories = inject(CategoriesStore);
  private readonly router = inject(Router);
  private readonly ui = inject(UiService);

  readonly id = input<string>();
  readonly category = input<string>();

  protected readonly busy = signal(false);
  protected readonly submitted = signal(false);
  protected readonly form = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(254)]],
    category: [null as number | null, Validators.required],
    text: ['', Validators.required],
  });

  async ngOnInit() {
    try {
      // Offline, the cached categories are used.
      await this.categories.load().catch((error) => this.ui.loadError(error));
      const id = this.id();
      if (id) {
        this.form.patchValue(await this.store.get(Number(id)));
      } else if (this.category()) {
        this.form.patchValue({ category: Number(this.category()) });
      } else if (this.categories.items().length === 1) {
        this.form.patchValue({ category: this.categories.items()[0].id });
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
    const input = { ...value, category: value.category! };
    try {
      const id = this.id();
      const note = id ? await this.store.update(Number(id), input) : await this.store.create(input);
      await this.ui.saved();
      await this.router.navigate(['/notes', note.id], { replaceUrl: true });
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
