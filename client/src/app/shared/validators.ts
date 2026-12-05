import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';

/** Group validator: the `end` date must not be before the `start` date (when both are set). */
export function endAfterStart(start = 'start_date', end = 'end_date'): ValidatorFn {
  return (group: AbstractControl): ValidationErrors | null => {
    const startValue = group.get(start)?.value;
    const endValue = group.get(end)?.value;
    if (!startValue || !endValue) {
      return null;
    }
    return new Date(endValue) < new Date(startValue) ? { endBeforeStart: true } : null;
  };
}

/** Group validator: two fields (e.g. password and confirmation) must be equal. */
export function matching(first: string, second: string): ValidatorFn {
  return (group: AbstractControl): ValidationErrors | null =>
    group.get(first)?.value === group.get(second)?.value ? null : { mismatch: true };
}
