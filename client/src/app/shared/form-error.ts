import { Component, computed, effect, input, signal } from '@angular/core';
import { AbstractControl } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';

/**
 * Shows the first validation error of a control once it has been touched (or the form was
 * submitted). Components are OnPush by default, so it re-renders on the control's events
 * (value, status, touched), e.g. when a server error is set after an async request.
 */
@Component({
  selector: 'app-form-error',
  imports: [TranslatePipe],
  template: `
    @if (message(); as text) {
      <p class="form-error" role="alert">{{ text.key | translate: text.params }}</p>
    }
  `,
  styles: `
    .form-error {
      color: var(--ion-color-danger);
      font-size: 0.85rem;
      margin: 4px 16px 0;
    }
  `,
})
export class FormError {
  readonly control = input.required<AbstractControl | null>();
  readonly submitted = input(false);

  private readonly changes = signal(0);

  constructor() {
    effect((onCleanup) => {
      const subscription = this.control()?.events.subscribe(() =>
        this.changes.update((count) => count + 1),
      );
      onCleanup(() => subscription?.unsubscribe());
    });
  }

  protected readonly message = computed((): { key: string; params?: object } | null => {
    this.changes();
    const control = this.control();
    if (!control?.errors || !(control.touched || this.submitted())) {
      return null;
    }
    const errors = control.errors;
    if (errors['server']) return { key: errors['server'] };
    if (errors['required']) return { key: 'forms.errors.required' };
    if (errors['email']) return { key: 'forms.errors.email' };
    if (errors['minlength']) {
      return {
        key: 'forms.errors.minLength',
        params: { length: errors['minlength'].requiredLength },
      };
    }
    if (errors['maxlength']) {
      return {
        key: 'forms.errors.maxLength',
        params: { length: errors['maxlength'].requiredLength },
      };
    }
    return { key: 'forms.errors.invalid' };
  });
}
