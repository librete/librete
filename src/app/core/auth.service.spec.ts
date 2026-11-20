import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { API, FakeTokenStorage, flushPromises, setup } from '../testing';
import { AuthService } from './auth.service';
import { User } from './models';

const AUTH = `${API}/_allauth/app/v1`;
const user: User = {
  id: 1,
  email: 'jane@example.com',
  first_name: 'Jane',
  last_name: 'Roe',
  language: 'en',
  default_reminders: [15],
  time_zone: 'UTC',
  date_joined: '2026-01-01T00:00:00Z',
};
const authenticated = (token: string) => ({
  status: 200,
  data: {},
  meta: { is_authenticated: true, session_token: token },
});
const pending = (flow: string, token: string) => ({
  status: 401,
  data: { flows: [{ id: 'login' }, { id: flow, is_pending: true }] },
  meta: { is_authenticated: false, session_token: token },
});

describe('AuthService', () => {
  let auth: AuthService;
  let http: HttpTestingController;
  let storage: FakeTokenStorage;

  beforeEach(() => {
    ({ http, storage } = setup());
    auth = TestBed.inject(AuthService);
  });

  it('logs in, stores the token and loads the user', async () => {
    const result = auth.login('jane@example.com', 'secret');

    const login = http.expectOne(`${AUTH}/auth/login`);
    expect(login.request.body).toEqual({ email: 'jane@example.com', password: 'secret' });
    login.flush(authenticated('tok'));
    await flushPromises();

    const me = http.expectOne(`${API}/api/users/me/`);
    expect(me.request.headers.get('X-Session-Token')).toBe('tok');
    me.flush(user);

    expect(await result).toEqual({ status: 'authenticated' });
    expect(auth.isAuthenticated()).toBe(true);
    expect(auth.user()).toEqual(user);
    expect(storage.token).toBe('tok');
  });

  it('reports a pending email verification and completes it with the code', async () => {
    const signup = auth.signup({ email: 'jane@example.com', password: 'secret' });
    http.expectOne(`${AUTH}/auth/signup`).flush(pending('verify_email', 'pending-tok'), {
      status: 401,
      statusText: 'Unauthorized',
    });
    expect(await signup).toEqual({ status: 'pending', flow: 'verify_email' });
    expect(auth.isAuthenticated()).toBe(false);

    const verify = auth.verifyEmail('ABCD-EFGH');
    const request = http.expectOne(`${AUTH}/auth/email/verify`);
    expect(request.request.headers.get('X-Session-Token')).toBe('pending-tok');
    expect(request.request.body).toEqual({ key: 'ABCD-EFGH' });
    request.flush(authenticated('tok'));
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush(user);

    expect(await verify).toEqual({ status: 'authenticated' });
    expect(storage.token).toBe('tok');
  });

  it('rethrows validation errors', async () => {
    const result = auth.login('jane@example.com', 'wrong');
    http.expectOne(`${AUTH}/auth/login`).flush(
      { status: 400, errors: [{ message: 'Wrong.', param: 'password' }] },
      {
        status: 400,
        statusText: 'Bad Request',
      },
    );
    await expect(result).rejects.toMatchObject({ status: 400 });
    expect(auth.isAuthenticated()).toBe(false);
  });

  it('restores a saved session', async () => {
    storage.token = 'saved';
    const restore = auth.restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush(user);
    await restore;
    expect(auth.user()).toEqual(user);
  });

  it('drops a saved session that the API rejects', async () => {
    storage.token = 'expired';
    const restore = auth.restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush(null, { status: 401, statusText: 'Unauthorized' });
    await restore;
    expect(auth.isAuthenticated()).toBe(false);
    expect(storage.token).toBeNull();
  });

  it('keeps a saved session when offline', async () => {
    storage.token = 'saved';
    const restore = auth.restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).error(new ProgressEvent('error'));
    await restore;
    expect(auth.isAuthenticated()).toBe(true);
  });

  it('logs out locally even if the server cannot be reached', async () => {
    storage.token = 'tok';
    const restore = auth.restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush(user);
    await restore;

    const logout = auth.logout();
    http.expectOne(`${AUTH}/auth/session`).error(new ProgressEvent('error'));
    await logout;
    expect(auth.isAuthenticated()).toBe(false);
    expect(auth.user()).toBeNull();
    expect(storage.token).toBeNull();
  });

  it('ends the session and goes to sign-in when an API call gets 401', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    storage.token = 'tok';
    const restore = auth.restore();
    await flushPromises();
    http.expectOne(`${API}/api/users/me/`).flush(user);
    await restore;

    const request = auth.updateProfile({ first_name: 'X' });
    http.expectOne(`${API}/api/users/me/`).flush(null, { status: 401, statusText: 'Unauthorized' });
    await expect(request).rejects.toBeTruthy();
    await flushPromises();
    expect(auth.isAuthenticated()).toBe(false);
    expect(navigate).toHaveBeenCalledWith('/sign-in');
  });
});
