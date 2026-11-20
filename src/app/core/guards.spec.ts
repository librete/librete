import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, RouterStateSnapshot, UrlTree } from '@angular/router';
import { describe, expect, it } from 'vitest';

import { API, flushPromises, setup } from '../testing';
import { AuthService } from './auth.service';
import { authGuard, guestGuard } from './guards';

const run = (guard: typeof authGuard) =>
  TestBed.runInInjectionContext(() =>
    guard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot),
  );

describe('guards', () => {
  it('send signed-out users to sign-in', () => {
    setup();
    expect((run(authGuard) as UrlTree).toString()).toBe('/sign-in');
    expect(run(guestGuard)).toBe(true);
  });

  it('send signed-in users home', async () => {
    const { http, storage } = setup();
    storage.token = 'tok';
    const restore = TestBed.inject(AuthService).restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush({ id: 1 });
    await restore;

    expect(run(authGuard)).toBe(true);
    expect((run(guestGuard) as UrlTree).toString()).toBe('/home');
  });
});
