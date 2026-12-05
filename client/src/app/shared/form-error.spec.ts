import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, Validators } from '@angular/forms';
import { provideTranslateService } from '@ngx-translate/core';
import { describe, expect, it } from 'vitest';

import { FormError } from './form-error';

@Component({
  imports: [FormError],
  template: `<app-form-error [control]="control" [submitted]="submitted()" />`,
})
class Host {
  control = new FormControl('', [Validators.required, Validators.minLength(8)]);
  submitted = signal(false);
}

function render() {
  TestBed.configureTestingModule({ providers: [provideTranslateService()] });
  const fixture = TestBed.createComponent(Host);
  fixture.autoDetectChanges();
  const text = () => fixture.nativeElement.textContent.trim();
  return { fixture, host: fixture.componentInstance, text };
}

describe('FormError', () => {
  it('stays quiet until the control is touched or the form is submitted', async () => {
    const { fixture, host, text } = render();
    expect(text()).toBe('');

    host.submitted.set(true);
    await fixture.whenStable();
    expect(text()).toBe('forms.errors.required');
  });

  it('shows validation errors when the control is touched', async () => {
    const { fixture, host, text } = render();
    host.control.setValue('short');
    host.control.markAsTouched();
    await fixture.whenStable();
    expect(text()).toBe('forms.errors.minLength');
  });

  // Regression: components are OnPush by default, and server errors arrive asynchronously
  // without any input changing.
  it('shows server errors set later', async () => {
    const { fixture, host, text } = render();
    host.control.setValue('long enough value');
    await fixture.whenStable();

    host.control.setErrors({ server: 'Wrong password.' });
    host.control.markAsTouched();
    await fixture.whenStable();
    expect(text()).toBe('Wrong password.');
  });
});
