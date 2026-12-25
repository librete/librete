import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Preferences } from '@capacitor/preferences';
import { Subject, firstValueFrom } from 'rxjs';

import { AUTH_PATH } from './api';
import { Language, User } from './models';
import { TokenStorage } from './token-storage';

/** Response envelope of the django-allauth headless API. */
interface AuthResponse {
  status: number;
  data?: { flows?: { id: string; is_pending?: boolean }[] };
  meta?: { is_authenticated?: boolean; session_token?: string };
}

/** The signed-in user's profile, saved for starting while the server is unreachable. */
const PROFILE_KEY = 'profile';

export type AuthResult = { status: 'authenticated' } | { status: 'pending'; flow: string };

export interface SignupData {
  email: string;
  password: string;
  first_name?: string;
  last_name?: string;
  language?: Language;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly storage = inject(TokenStorage);
  private readonly router = inject(Router);

  private readonly _token = signal<string | null>(null);
  private readonly _user = signal<User | null>(null);
  /** Token of an unfinished flow, e.g. email verification or password reset. */
  private pendingToken: string | null = null;

  readonly token = this._token.asReadonly();
  readonly user = this._user.asReadonly();
  readonly isAuthenticated = computed(() => this._token() !== null);
  /** Emits after the session ended (sign-out, expiry, account deletion). */
  readonly signedOut = new Subject<void>();
  /** Emits after signing in (not when a saved session is restored at start-up). */
  readonly signedIn = new Subject<void>();

  /** Restores the session saved on the device, if it is still valid. */
  async restore(): Promise<void> {
    const token = await this.storage.get();
    if (!token) {
      return;
    }
    this._token.set(token);
    try {
      await this.refreshUser();
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 401) {
        await this.clearSession();
        return;
      }
      // Offline or server down: keep the token and use the profile saved on the device.
      const { value } = await Preferences.get({ key: PROFILE_KEY }).catch(() => ({ value: null }));
      if (value) {
        this._user.set(JSON.parse(value) as User);
      }
    }
  }

  async refreshUser(): Promise<User> {
    const user = await firstValueFrom(this.http.get<User>('/api/users/me/'));
    this.setUser(user);
    return user;
  }

  async login(email: string, password: string): Promise<AuthResult> {
    return this.handle(this.post('/auth/login', { email, password }));
  }

  async signup(data: SignupData): Promise<AuthResult> {
    return this.handle(this.post('/auth/signup', data));
  }

  async verifyEmail(code: string): Promise<AuthResult> {
    return this.handle(this.post('/auth/email/verify', { key: code }, this.pendingToken));
  }

  async resendVerificationCode(): Promise<void> {
    await this.handle(this.post('/auth/email/verify/resend', {}, this.pendingToken));
  }

  /** Sends a password reset code by email. Unknown addresses are not revealed. */
  async requestPasswordReset(email: string): Promise<void> {
    await this.handle(this.post('/auth/password/request', { email }));
  }

  async resetPassword(code: string, password: string): Promise<AuthResult> {
    return this.handle(
      this.post('/auth/password/reset', { key: code, password }, this.pendingToken),
    );
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.handle(
      this.post('/account/password/change', {
        current_password: currentPassword,
        new_password: newPassword,
      }),
    );
  }

  async updateProfile(
    changes: Partial<
      Pick<
        User,
        | 'username'
        | 'first_name'
        | 'last_name'
        | 'language'
        | 'default_reminders'
        | 'default_task_reminders'
        | 'time_zone'
      >
    >,
  ) {
    const user = await firstValueFrom(this.http.patch<User>('/api/users/me/', changes));
    this.setUser(user);
    return user;
  }

  async deleteAccount(password: string): Promise<void> {
    await firstValueFrom(this.http.post('/api/users/me/delete/', { password }));
    await this.clearSession();
  }

  async logout(): Promise<void> {
    try {
      await this.handle(
        firstValueFrom(this.http.delete<AuthResponse>(`${AUTH_PATH}/auth/session`)),
      );
    } catch {
      // The session is ended locally even if the server cannot be reached.
    }
    await this.clearSession();
  }

  /** Called when the API rejects the stored token. */
  async sessionExpired(): Promise<void> {
    if (this._token() === null) {
      return;
    }
    await this.clearSession();
    await this.router.navigateByUrl('/sign-in');
  }

  private post(path: string, body: object, token?: string | null): Promise<AuthResponse> {
    const headers = token ? new HttpHeaders({ 'X-Session-Token': token }) : undefined;
    return firstValueFrom(this.http.post<AuthResponse>(`${AUTH_PATH}${path}`, body, { headers }));
  }

  /** allauth answers 401 for "not (yet) authenticated", which is not an error for flows. */
  private async handle(request: Promise<AuthResponse>): Promise<AuthResult> {
    let response: AuthResponse;
    try {
      response = await request;
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 401 && error.error?.meta) {
        response = error.error as AuthResponse;
      } else {
        throw error;
      }
    }

    const sessionToken = response.meta?.session_token;
    if (response.meta?.is_authenticated && sessionToken) {
      this.pendingToken = null;
      await this.startSession(sessionToken);
      return { status: 'authenticated' };
    }
    if (sessionToken) {
      this.pendingToken = sessionToken;
    }
    const pending = response.data?.flows?.find((flow) => flow.is_pending);
    return { status: 'pending', flow: pending?.id ?? 'login' };
  }

  private async startSession(token: string): Promise<void> {
    this._token.set(token);
    await this.storage.set(token);
    await this.refreshUser();
    this.signedIn.next();
  }

  private setUser(user: User): void {
    this._user.set(user);
    void Preferences.set({ key: PROFILE_KEY, value: JSON.stringify(user) }).catch(() => undefined);
  }

  private async clearSession(): Promise<void> {
    await Preferences.remove({ key: PROFILE_KEY }).catch(() => undefined);
    this._token.set(null);
    this._user.set(null);
    this.pendingToken = null;
    await this.storage.clear();
    await clearApiCache();
    this.signedOut.next();
  }
}

/**
 * Deletes the service worker's cached API responses (see `ngsw-config.json`), so the next
 * user of this device cannot see them offline.
 */
async function clearApiCache(): Promise<void> {
  if (typeof caches === 'undefined') {
    return;
  }
  try {
    const names = await caches.keys();
    await Promise.all(
      names.filter((name) => name.includes(':data:')).map((name) => caches.delete(name)),
    );
  } catch {
    // Cache storage is not available (e.g. private browsing).
  }
}
