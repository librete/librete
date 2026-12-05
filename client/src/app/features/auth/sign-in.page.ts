import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonInput } from '@ionic/angular/ion-input';
import { IonInputPasswordToggle } from '@ionic/angular/ion-input-password-toggle';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { AuthService } from '../../core/auth.service';
import { applyServerErrors } from '../../core/server-errors';
import { UiService } from '../../core/ui.service';
import { FormError } from '../../shared/form-error';

@Component({
  selector: 'app-sign-in',
  imports: [
    IonButton,
    IonContent,
    IonHeader,
    IonInput,
    IonInputPasswordToggle,
    IonRouterLink,
    IonTitle,
    IonToolbar,
    FormError,
    ReactiveFormsModule,
    RouterLink,
    TranslatePipe,
  ],
  templateUrl: './sign-in.page.html',
  styleUrl: './auth-page.scss',
})
export default class SignInPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly ui = inject(UiService);

  protected readonly busy = signal(false);
  protected readonly submitted = signal(false);
  protected readonly form = inject(FormBuilder).nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', Validators.required],
  });

  async submit() {
    this.submitted.set(true);
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    try {
      const { email, password } = this.form.getRawValue();
      const result = await this.auth.login(email, password);
      if (result.status === 'authenticated') {
        await this.router.navigateByUrl('/home', { replaceUrl: true });
      } else if (result.flow === 'verify_email') {
        await this.router.navigate(['/verify-email'], { queryParams: { email } });
      }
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
