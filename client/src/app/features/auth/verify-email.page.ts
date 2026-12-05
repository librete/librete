import { Component, inject, input, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { IonBackButton } from '@ionic/angular/ion-back-button';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonInput } from '@ionic/angular/ion-input';
import { IonText } from '@ionic/angular/ion-text';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { AuthService } from '../../core/auth.service';
import { applyServerErrors } from '../../core/server-errors';
import { UiService } from '../../core/ui.service';
import { FormError } from '../../shared/form-error';

@Component({
  selector: 'app-verify-email',
  imports: [
    IonBackButton,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonInput,
    IonText,
    IonTitle,
    IonToolbar,
    FormError,
    ReactiveFormsModule,
    TranslatePipe,
  ],
  templateUrl: './verify-email.page.html',
  styleUrl: './auth-page.scss',
})
export default class VerifyEmailPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly ui = inject(UiService);

  /** From the `?email=` query parameter. */
  readonly email = input('');

  protected readonly busy = signal(false);
  protected readonly submitted = signal(false);
  protected readonly form = inject(FormBuilder).nonNullable.group({
    code: ['', Validators.required],
  });

  async submit() {
    this.submitted.set(true);
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    try {
      const code = this.form.getRawValue().code.trim().toUpperCase();
      const result = await this.auth.verifyEmail(code);
      if (result.status === 'authenticated') {
        await this.ui.toast('auth.verify.done');
        await this.router.navigateByUrl('/home', { replaceUrl: true });
      } else {
        await this.router.navigateByUrl('/sign-in', { replaceUrl: true });
      }
    } catch (error) {
      const messages = applyServerErrors(this.form, error);
      if (messages.length) {
        // e.g. the pending flow expired: allauth reports a 409 conflict.
        await this.ui.error(error, ['auth.verify.expired']);
      }
    } finally {
      this.busy.set(false);
    }
  }

  async resend() {
    try {
      await this.auth.resendVerificationCode();
      await this.ui.toast('auth.verify.resent');
    } catch (error) {
      await this.ui.error(error);
    }
  }
}
