import { Component, inject, input, OnInit, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { IonBackButton } from '@ionic/angular/ion-back-button';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonInput } from '@ionic/angular/ion-input';
import { IonTextarea } from '@ionic/angular/ion-textarea';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { applyServerErrors } from '../../core/server-errors';
import { CategoriesStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { ColorPicker } from '../../shared/color-picker';
import { normalizeColor } from '../../shared/colors';
import { FormError } from '../../shared/form-error';

@Component({
  selector: 'app-category-form',
  imports: [
    IonBackButton,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonInput,
    IonTextarea,
    IonTitle,
    IonToolbar,
    ColorPicker,
    FormError,
    ReactiveFormsModule,
    TranslatePipe,
  ],
  templateUrl: './category-form.page.html',
  styleUrl: '../form-page.scss',
})
export default class CategoryFormPage implements OnInit {
  private readonly store = inject(CategoriesStore);
  private readonly router = inject(Router);
  private readonly ui = inject(UiService);

  readonly id = input<string>();

  protected readonly busy = signal(false);
  protected readonly submitted = signal(false);
  protected readonly form = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(254)]],
    description: [''],
    color: [null as string | null],
  });

  async ngOnInit() {
    const id = this.id();
    if (!id) return;
    try {
      const category = await this.store.get(Number(id));
      this.form.patchValue({ ...category, color: normalizeColor(category.color) });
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
    try {
      const id = this.id();
      const raw = this.form.getRawValue();
      const value = { ...raw, color: normalizeColor(raw.color) };
      const category = id
        ? await this.store.update(Number(id), value)
        : await this.store.create(value);
      await this.ui.saved();
      await this.router.navigate(['/categories', category.id], { replaceUrl: true });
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
