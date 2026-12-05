import { InjectionToken } from '@angular/core';
import { Capacitor } from '@capacitor/core';

import { environment } from '../../environments/environment';

/** Origin of the Librete API ('' means same origin, used by the production PWA). */
export const API_URL = new InjectionToken<string>('API_URL', {
  providedIn: 'root',
  factory: () => (Capacitor.isNativePlatform() ? environment.nativeApiUrl : environment.apiUrl),
});

/** Base path of the django-allauth headless API for app clients. */
export const AUTH_PATH = '/_allauth/app/v1';

/** True for requests the interceptor should send to the API origin. */
export function isApiRequest(url: string): boolean {
  return url.startsWith('/api/') || url.startsWith('/_allauth/');
}
