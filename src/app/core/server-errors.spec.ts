import { HttpErrorResponse } from '@angular/common/http';
import { FormControl, FormGroup } from '@angular/forms';
import { describe, expect, it } from 'vitest';

import { applyServerErrors, parseServerErrors } from './server-errors';

const httpError = (status: number, error: unknown) => new HttpErrorResponse({ status, error });

describe('parseServerErrors', () => {
  it('parses DRF field and detail errors', () => {
    const result = parseServerErrors(
      httpError(400, { name: ['Required.'], detail: 'Nope.', non_field_errors: ['Bad.'] }),
    );
    expect(result).toEqual({ fields: { name: ['Required.'] }, general: ['Nope.', 'Bad.'] });
  });

  it('parses allauth errors', () => {
    const result = parseServerErrors(
      httpError(400, {
        status: 400,
        errors: [
          { message: 'Wrong password.', code: 'x', param: 'password' },
          { message: 'Too many attempts.', code: 'y' },
        ],
      }),
    );
    expect(result).toEqual({
      fields: { password: ['Wrong password.'] },
      general: ['Too many attempts.'],
    });
  });

  it('treats a failed connection as a network error, whatever the body', () => {
    const offline = new HttpErrorResponse({ status: 0, error: new ProgressEvent('error') });
    expect(parseServerErrors(offline)).toEqual({ fields: {}, general: ['errors.network'] });
  });

  it('maps proxy errors (API down) to "unavailable"', () => {
    for (const status of [502, 503, 504]) {
      expect(parseServerErrors(httpError(status, '<html>…</html>')).general).toEqual([
        'errors.unavailable',
      ]);
    }
  });

  it('maps network and unknown errors to translation keys', () => {
    expect(parseServerErrors(httpError(0, null)).general).toEqual(['errors.network']);
    expect(parseServerErrors(httpError(500, null)).general).toEqual(['errors.unexpected']);
  });
});

describe('applyServerErrors', () => {
  it('sets errors on matching controls and returns the rest', () => {
    const form = new FormGroup({ name: new FormControl('x') });
    const rest = applyServerErrors(form, httpError(400, { name: ['Too long.'], other: ['Hmm.'] }));
    expect(form.controls.name.errors).toEqual({ server: 'Too long.' });
    expect(form.controls.name.touched).toBe(true);
    expect(rest).toEqual(['Hmm.']);
  });
});
