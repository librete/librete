import { Injectable, inject } from '@angular/core';
import { AlertController } from '@ionic/angular/alert-controller';
import { ToastController } from '@ionic/angular/toast-controller';
import { TranslateService } from '@ngx-translate/core';

import { ConnectivityService, isUnavailableError } from './connectivity.service';
import { parseServerErrors } from './server-errors';

/** Translated toasts and confirmation dialogs. */
@Injectable({ providedIn: 'root' })
export class UiService {
  private readonly toasts = inject(ToastController);
  private readonly alerts = inject(AlertController);
  private readonly translate_ = inject(TranslateService);
  private readonly connectivity = inject(ConnectivityService);

  async toast(key: string, params?: object, color: 'success' | 'danger' = 'success') {
    const toast = await this.toasts.create({
      message: this.translate_.instant(key, params),
      duration: 2500,
      position: 'bottom',
      color,
    });
    await toast.present();
  }

  /** Translates a key (for composing messages). */
  translate(key: string, params?: object): string {
    return this.translate_.instant(key, params);
  }

  /** "Saved" toast; offline it says the change will be synced later. */
  saved() {
    return this.toast(this.connectivity.reachable() ? 'common.saved' : 'offline.savedLocally');
  }

  /**
   * For failed *loads*: silent while the API is unreachable (the banner explains it and
   * cached data is shown), otherwise like `error`.
   */
  async loadError(error: unknown) {
    if (isUnavailableError(error) && !this.connectivity.reachable()) {
      return;
    }
    await this.error(error);
  }

  /** Shows the error messages of a failed request (translation keys or server text). */
  async error(error: unknown, messages?: string[]) {
    if (isUnavailableError(error) && !this.connectivity.reachable()) {
      messages = ['errors.offlineSave'];
    }
    const lines = messages ?? [
      ...parseServerErrors(error).general,
      ...Object.values(parseServerErrors(error).fields).flat(),
    ];
    const text = (lines.length ? lines : ['errors.unexpected'])
      .map((line) => this.translate_.instant(line))
      .join(' ');
    const toast = await this.toasts.create({
      message: text,
      duration: 4000,
      position: 'bottom',
      color: 'danger',
    });
    await toast.present();
  }

  /** Asks for confirmation; resolves to true when the user confirms. */
  async confirm(options: {
    header: string;
    message: string;
    params?: object;
    confirm?: string;
    destructive?: boolean;
  }): Promise<boolean> {
    const t = (key: string) => this.translate_.instant(key, options.params);
    const alert = await this.alerts.create({
      header: t(options.header),
      message: t(options.message),
      buttons: [
        { text: t('common.cancel'), role: 'cancel' },
        {
          text: t(options.confirm ?? 'common.delete'),
          role: 'confirm',
          cssClass: options.destructive === false ? '' : 'alert-button-danger',
        },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    return role === 'confirm';
  }

  /** Offers a choice (radio buttons); resolves to the chosen value, or null if cancelled. */
  async choose<T extends string>(options: {
    header: string;
    message?: string;
    params?: object;
    choices: { value: T; label: string }[];
    confirm: string;
    destructive?: boolean;
  }): Promise<T | null> {
    const t = (key: string) => this.translate_.instant(key, options.params);
    const alert = await this.alerts.create({
      header: t(options.header),
      message: options.message ? t(options.message) : undefined,
      inputs: options.choices.map((choice, index) => ({
        type: 'radio' as const,
        label: t(choice.label),
        value: choice.value,
        checked: index === 0,
      })),
      buttons: [
        { text: t('common.cancel'), role: 'cancel' },
        {
          text: t(options.confirm),
          role: 'confirm',
          cssClass: options.destructive ? 'alert-button-danger' : '',
        },
      ],
    });
    await alert.present();
    const { role, data } = await alert.onDidDismiss();
    return role === 'confirm' ? ((data?.values as T | undefined) ?? null) : null;
  }

  /** Asks for a text; resolves to null if cancelled. */
  async prompt(header: string, value: string): Promise<string | null> {
    const t = (key: string) => this.translate_.instant(key);
    const alert = await this.alerts.create({
      header: t(header),
      inputs: [{ name: 'text', type: 'textarea', value, attributes: { maxlength: 500 } }],
      buttons: [
        { text: t('common.cancel'), role: 'cancel' },
        { text: t('common.save'), role: 'confirm' },
      ],
    });
    await alert.present();
    const { role, data } = await alert.onDidDismiss();
    return role === 'confirm' ? (data?.values?.text ?? '') : null;
  }

  /** Asks for the account password; resolves to null if cancelled. */
  async promptPassword(header: string, message: string): Promise<string | null> {
    const t = (key: string) => this.translate_.instant(key);
    const alert = await this.alerts.create({
      header: t(header),
      message: t(message),
      inputs: [{ name: 'password', type: 'password', placeholder: t('auth.fields.password') }],
      buttons: [
        { text: t('common.cancel'), role: 'cancel' },
        { text: t('common.delete'), role: 'confirm', cssClass: 'alert-button-danger' },
      ],
    });
    await alert.present();
    const { role, data } = await alert.onDidDismiss();
    return role === 'confirm' ? (data?.values?.password ?? '') : null;
  }
}
