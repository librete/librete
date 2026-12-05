import { HttpErrorResponse } from '@angular/common/http';
import { AbstractControl, FormGroup } from '@angular/forms';

export interface ServerErrors {
  /** Messages per API field name. */
  fields: Record<string, string[]>;
  /** Messages not tied to a field. */
  general: string[];
}

/**
 * Normalizes error responses from both DRF (`{field: [messages]}`, `{detail}`) and
 * django-allauth (`{errors: [{message, param}]}`).
 */
export function parseServerErrors(error: unknown): ServerErrors {
  const result: ServerErrors = { fields: {}, general: [] };
  if (!(error instanceof HttpErrorResponse)) {
    result.general.push(String((error as Error)?.message ?? error));
    return result;
  }
  if (error.status === 0) {
    // No response at all (offline, DNS, CORS): the body is a ProgressEvent, not JSON.
    result.general.push('errors.network');
    return result;
  }
  if ([502, 503, 504].includes(error.status)) {
    // The proxy answered, but the API behind it is down (the body is an HTML page).
    result.general.push('errors.unavailable');
    return result;
  }
  const body = error.error;
  if (body && typeof body === 'object' && !(body instanceof ProgressEvent)) {
    if (Array.isArray(body.errors)) {
      for (const item of body.errors as { message: string; param?: string }[]) {
        if (item.param) {
          (result.fields[item.param] ??= []).push(item.message);
        } else {
          result.general.push(item.message);
        }
      }
      return result;
    }
    for (const [key, value] of Object.entries(body)) {
      const messages = Array.isArray(value) ? value.map(String) : [String(value)];
      if (key === 'detail' || key === 'non_field_errors') {
        result.general.push(...messages);
      } else {
        result.fields[key] = messages;
      }
    }
    return result;
  }
  result.general.push('errors.unexpected');
  return result;
}

/**
 * Shows server-side errors on the matching form controls (as the `server` error) and
 * returns the messages that could not be attached to a control.
 */
export function applyServerErrors(form: FormGroup, error: unknown): string[] {
  const { fields, general } = parseServerErrors(error);
  const unmatched = [...general];
  for (const [field, messages] of Object.entries(fields)) {
    const control: AbstractControl | null = form.get(field);
    if (control) {
      control.setErrors({ ...control.errors, server: messages.join(' ') });
      control.markAsTouched();
    } else {
      unmatched.push(...messages);
    }
  }
  return unmatched;
}
