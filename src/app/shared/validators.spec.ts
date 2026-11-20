import { FormControl, FormGroup } from '@angular/forms';
import { describe, expect, it } from 'vitest';

import { endAfterStart, matching } from './validators';

describe('endAfterStart', () => {
  const form = (start: string, end: string) =>
    new FormGroup(
      { start_date: new FormControl(start), end_date: new FormControl(end) },
      { validators: endAfterStart() },
    );

  it('accepts ordered dates and missing dates', () => {
    expect(form('2030-01-01T10:00', '2030-01-01T11:00').errors).toBeNull();
    expect(form('2030-01-01T10:00', '2030-01-01T10:00').errors).toBeNull();
    expect(form('', '2030-01-01T11:00').errors).toBeNull();
    expect(form('2030-01-01T10:00', '').errors).toBeNull();
  });

  it('rejects an end before the start', () => {
    expect(form('2030-01-01T10:00', '2030-01-01T09:59').errors).toEqual({ endBeforeStart: true });
  });
});

describe('matching', () => {
  it('compares two fields', () => {
    const group = new FormGroup(
      { a: new FormControl('x'), b: new FormControl('y') },
      { validators: matching('a', 'b') },
    );
    expect(group.errors).toEqual({ mismatch: true });
    group.controls.b.setValue('x');
    expect(group.errors).toBeNull();
  });
});
