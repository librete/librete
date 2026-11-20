import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { EnvironmentProviders, Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';

import { API_URL } from './core/api';
import { authInterceptor } from './core/auth.interceptor';
import { TokenStorage } from './core/token-storage';

export const API = 'http://api.test';

/** In-memory replacement for the device's secure storage. */
export class FakeTokenStorage {
  token: string | null = null;
  get = async () => this.token;
  set = async (token: string) => {
    this.token = token;
  };
  clear = async () => {
    this.token = null;
  };
}

export function setup(extra: (Provider | EnvironmentProviders)[] = []) {
  const storage = new FakeTokenStorage();
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withInterceptors([authInterceptor])),
      provideHttpClientTesting(),
      provideRouter([]),
      provideTranslateService({ fallbackLang: 'en' }),
      { provide: API_URL, useValue: API },
      { provide: TokenStorage, useValue: storage },
      ...extra,
    ],
  });
  return { http: TestBed.inject(HttpTestingController), storage };
}

/** Lets pending promise callbacks (e.g. after `await firstValueFrom(...)`) run. */
export const flushPromises = () => new Promise((resolve) => setTimeout(resolve));
