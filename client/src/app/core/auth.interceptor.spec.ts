import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { describe, expect, it } from 'vitest';

import { API, setup } from '../testing';

describe('authInterceptor', () => {
  it('prefixes the API origin and sends the UI language', () => {
    const { http } = setup();
    void firstValueFrom(TestBed.inject(HttpClient).get('/api/events/'));
    const request = http.expectOne(`${API}/api/events/`);
    expect(request.request.headers.get('Accept-Language')).toBe('en');
    expect(request.request.headers.has('X-Session-Token')).toBe(false);
    request.flush({});
  });

  it('leaves other URLs alone', () => {
    const { http } = setup();
    void firstValueFrom(TestBed.inject(HttpClient).get('./i18n/en.json'));
    const request = http.expectOne('./i18n/en.json');
    expect(request.request.headers.has('Accept-Language')).toBe(false);
    request.flush({});
  });
});
