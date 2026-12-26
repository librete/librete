import { Component, effect, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonInput } from '@ionic/angular/ion-input';
import { IonInputPasswordToggle } from '@ionic/angular/ion-input-password-toggle';
import { IonItem } from '@ionic/angular/ion-item';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonMenuButton } from '@ionic/angular/ion-menu-button';
import { IonNote } from '@ionic/angular/ion-note';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonSegment } from '@ionic/angular/ion-segment';
import { IonSegmentButton } from '@ionic/angular/ion-segment-button';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe } from '@ngx-translate/core';

import { AssistantService } from '../../core/assistant.service';
import { AuthService } from '../../core/auth.service';
import { LANGUAGES, LanguageService } from '../../core/language.service';
import { Language } from '../../core/models';
import { applyServerErrors } from '../../core/server-errors';
import { OutboxService } from '../../core/outbox.service';
import { PushService } from '../../core/push.service';
import { ReminderScheduler } from '../../core/reminder-scheduler.service';
import { IonToggle } from '@ionic/angular/ion-toggle';
import { THEMES, ThemeService } from '../../core/theme.service';
import { UiService } from '../../core/ui.service';
import { AssistantSettingsSection } from '../assistant/assistant-settings';
import { confirmSignOut } from '../../shared/confirm-sign-out';
import { FormError } from '../../shared/form-error';
import {
  DEFAULT_REMINDERS,
  REMINDER_OPTIONS,
  ReminderPipe,
  normalizeReminders,
} from '../../shared/reminders';
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { CalendarFeed } from './calendar-feed';

@Component({
  selector: 'app-settings',
  imports: [
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonIcon,
    IonInput,
    IonInputPasswordToggle,
    IonItem,
    IonLabel,
    IonMenuButton,
    IonNote,
    IonRouterLink,
    IonSegment,
    IonSegmentButton,
    IonTitle,
    IonToolbar,
    AssistantSettingsSection,
    CalendarFeed,
    FormError,
    RouterLink,
    IonSelect,
    IonSelectOption,
    IonToggle,
    ReminderPipe,
    ReactiveFormsModule,
    TranslatePipe,
  ],
  templateUrl: './settings.page.html',
  styleUrl: './settings.page.scss',
})
export default class SettingsPage {
  protected readonly auth = inject(AuthService);
  protected readonly assistant = inject(AssistantService);
  protected readonly language = inject(LanguageService);
  protected readonly theme = inject(ThemeService);
  private readonly router = inject(Router);
  private readonly ui = inject(UiService);
  private readonly outbox = inject(OutboxService);
  protected readonly reminders = inject(ReminderScheduler);
  protected readonly push = inject(PushService);
  protected readonly pushBusy = signal(false);
  private readonly fb = inject(FormBuilder).nonNullable;

  protected readonly languages = LANGUAGES;
  protected readonly themes = THEMES;
  protected readonly reminderOptions = REMINDER_OPTIONS;
  protected readonly defaultReminders = DEFAULT_REMINDERS;
  protected readonly savingProfile = signal(false);
  protected readonly savingPassword = signal(false);

  protected readonly profileForm = this.fb.group({
    username: ['', Validators.maxLength(30)],
    first_name: ['', Validators.maxLength(150)],
    last_name: ['', Validators.maxLength(150)],
  });
  protected readonly passwordForm = this.fb.group({
    current_password: ['', Validators.required],
    new_password: ['', [Validators.required, Validators.minLength(8)]],
  });

  constructor() {
    effect(() => {
      const user = this.auth.user();
      if (user && this.profileForm.pristine) {
        this.profileForm.patchValue({ ...user, username: user.username ?? '' });
      }
    });
  }

  async changeLanguage(language: Language) {
    await this.language.use(language);
    // Also store it on the account, so emails are sent in this language.
    try {
      await this.auth.updateProfile({ language });
    } catch {
      // Not critical: the device setting is already saved.
    }
  }

  async togglePush(on: boolean) {
    this.pushBusy.set(true);
    try {
      await (on ? this.push.enable() : this.push.disable());
    } catch (error) {
      await this.ui.error(error, [
        error instanceof Error && error.message === 'push.notConfigured'
          ? 'reminders.push.notConfigured'
          : 'reminders.push.failed',
      ]);
    } finally {
      this.pushBusy.set(false);
    }
  }

  async changeDefaultTaskReminders(minutes: number[]) {
    try {
      await this.auth.updateProfile({ default_task_reminders: normalizeReminders(minutes) });
      await this.ui.saved();
    } catch (error) {
      await this.ui.error(error);
    }
  }

  async changeDefaultReminders(minutes: number[]) {
    try {
      await this.auth.updateProfile({ default_reminders: normalizeReminders(minutes) });
      await this.ui.saved();
    } catch (error) {
      await this.ui.error(error);
    }
  }

  async saveProfile() {
    if (this.profileForm.invalid) {
      this.profileForm.markAllAsTouched();
      return;
    }
    this.savingProfile.set(true);
    try {
      const profile = this.profileForm.getRawValue();
      await this.auth.updateProfile({ ...profile, username: profile.username.trim() || null });
      this.profileForm.markAsPristine();
      await this.ui.saved();
    } catch (error) {
      const messages = applyServerErrors(this.profileForm, error);
      if (messages.length) await this.ui.error(error, messages);
    } finally {
      this.savingProfile.set(false);
    }
  }

  async changePassword() {
    if (this.passwordForm.invalid) {
      this.passwordForm.markAllAsTouched();
      return;
    }
    this.savingPassword.set(true);
    try {
      const { current_password, new_password } = this.passwordForm.getRawValue();
      await this.auth.changePassword(current_password, new_password);
      this.passwordForm.reset();
      await this.ui.toast('settings.password.done');
    } catch (error) {
      const messages = applyServerErrors(this.passwordForm, error);
      if (messages.length) await this.ui.error(error, messages);
    } finally {
      this.savingPassword.set(false);
    }
  }

  async signOut() {
    if (!(await confirmSignOut(this.ui, this.outbox))) return;
    await this.auth.logout();
    await this.router.navigateByUrl('/sign-in', { replaceUrl: true });
  }

  async deleteAccount() {
    const password = await this.ui.promptPassword(
      'settings.deleteAccount.title',
      'settings.deleteAccount.message',
    );
    if (password === null) return;
    try {
      await this.auth.deleteAccount(password);
      await this.ui.toast('settings.deleteAccount.done');
      await this.router.navigateByUrl('/sign-in', { replaceUrl: true });
    } catch (error) {
      await this.ui.error(error);
    }
  }
}
