import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonBackButton } from '@ionic/angular/ion-back-button';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonInput } from '@ionic/angular/ion-input';
import { IonInputPasswordToggle } from '@ionic/angular/ion-input-password-toggle';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { AuthService } from '../../core/auth.service';
import { LanguageService } from '../../core/language.service';
import { applyServerErrors } from '../../core/server-errors';
import { UiService } from '../../core/ui.service';
import { FormError } from '../../shared/form-error';

@Component({
  selector: 'app-sign-up',
  imports: [
    IonBackButton,
    IonButton,
    IonButtons,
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
  templateUrl: './sign-up.page.html',
  styleUrl: './auth-page.scss',
})
export default class SignUpPage {
  private readonly auth = inject(AuthService);
  private readonly language = inject(LanguageService);
  private readonly router = inject(Router);
  private readonly ui = inject(UiService);

  protected readonly busy = signal(false);
  protected readonly submitted = signal(false);
  protected readonly form = inject(FormBuilder).nonNullable.group({
    first_name: ['', Validators.maxLength(150)],
    last_name: ['', Validators.maxLength(150)],
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(8)]],
  });

  async submit() {
    this.submitted.set(true);
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    try {
      const data = { ...this.form.getRawValue(), language: this.language.current() };
      const result = await this.auth.signup(data);
      if (result.status === 'authenticated') {
        await this.router.navigateByUrl('/home', { replaceUrl: true });
      } else {
        await this.router.navigate(['/verify-email'], { queryParams: { email: data.email } });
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
