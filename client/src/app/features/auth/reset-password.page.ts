import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { IonBackButton } from '@ionic/angular/ion-back-button';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonInput } from '@ionic/angular/ion-input';
import { IonInputPasswordToggle } from '@ionic/angular/ion-input-password-toggle';
import { IonText } from '@ionic/angular/ion-text';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { AuthService } from '../../core/auth.service';
import { applyServerErrors } from '../../core/server-errors';
import { UiService } from '../../core/ui.service';
import { FormError } from '../../shared/form-error';

/** Two steps: request a code by email, then enter it with a new password. */
@Component({
  selector: 'app-reset-password',
  imports: [
    IonBackButton,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonInput,
    IonInputPasswordToggle,
    IonText,
    IonTitle,
    IonToolbar,
    FormError,
    ReactiveFormsModule,
    TranslatePipe,
  ],
  templateUrl: './reset-password.page.html',
  styleUrl: './auth-page.scss',
})
export default class ResetPasswordPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly ui = inject(UiService);
  private readonly fb = inject(FormBuilder).nonNullable;

  protected readonly step = signal<'request' | 'reset'>('request');
  protected readonly busy = signal(false);
  protected readonly submitted = signal(false);
  protected readonly requestForm = this.fb.group({
    email: ['', [Validators.required, Validators.email]],
  });
  protected readonly resetForm = this.fb.group({
    key: ['', Validators.required],
    password: ['', [Validators.required, Validators.minLength(8)]],
  });

  async request() {
    this.submitted.set(true);
    if (this.requestForm.invalid) {
      this.requestForm.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    try {
      await this.auth.requestPasswordReset(this.requestForm.getRawValue().email);
      this.submitted.set(false);
      this.step.set('reset');
    } catch (error) {
      const messages = applyServerErrors(this.requestForm, error);
      if (messages.length) {
        await this.ui.error(error, messages);
      }
    } finally {
      this.busy.set(false);
    }
  }

  async reset() {
    this.submitted.set(true);
    if (this.resetForm.invalid) {
      this.resetForm.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    try {
      const { key, password } = this.resetForm.getRawValue();
      const result = await this.auth.resetPassword(key.trim().toUpperCase(), password);
      await this.ui.toast('auth.reset.done');
      await this.router.navigateByUrl(result.status === 'authenticated' ? '/home' : '/sign-in', {
        replaceUrl: true,
      });
    } catch (error) {
      const messages = applyServerErrors(this.resetForm, error);
      if (messages.length) {
        await this.ui.error(error, messages);
      }
    } finally {
      this.busy.set(false);
    }
  }
}
