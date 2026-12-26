import {
  HttpContextToken,
  HttpErrorResponse,
  HttpInterceptorFn,
  HttpResponse,
} from '@angular/common/http';
import { InjectionToken, inject } from '@angular/core';
import { catchError, tap, throwError, timeout } from 'rxjs';

import { API_URL, isApiRequest } from './api';
import { AuthService } from './auth.service';
import { ConnectivityService } from './connectivity.service';
import { LanguageService } from './language.service';

/** API requests that take longer are treated like an unreachable server. */
export const REQUEST_TIMEOUT_MS = 15_000;
export const REQUEST_TIMEOUT = new InjectionToken<number>('REQUEST_TIMEOUT', {
  providedIn: 'root',
  factory: () => REQUEST_TIMEOUT_MS,
});

/** Set on a request that may rightly take longer than that (ms). */
export const LONGER_TIMEOUT = new HttpContextToken<number | null>(() => null);

/**
 * For requests to `/api/...` and `/_allauth/...`: prefixes the API origin, sends the session
 * token and the UI language, applies a timeout, reports reachability to ConnectivityService,
 * and ends the session when the API rejects the token.
 */
export const authInterceptor: HttpInterceptorFn = (request, next) => {
  if (!isApiRequest(request.url)) {
    return next(request);
  }
  const auth = inject(AuthService);
  const language = inject(LanguageService);
  const connectivity = inject(ConnectivityService);
  const requestTimeout = request.context.get(LONGER_TIMEOUT) ?? inject(REQUEST_TIMEOUT);

  const token = auth.token();
  let headers = request.headers.set('Accept-Language', language.current());
  if (token && !headers.has('X-Session-Token')) {
    headers = headers.set('X-Session-Token', token);
  }
  const apiRequest = request.clone({ url: inject(API_URL) + request.url, headers });

  return next(apiRequest).pipe(
    // `each`, not `first`: HttpClient emits a "sent" event at once, then the response.
    timeout({
      each: requestTimeout,
      with: () =>
        throwError(
          () => new HttpErrorResponse({ status: 0, statusText: 'Timeout', url: apiRequest.url }),
        ),
    }),
    tap((event) => {
      if (event instanceof HttpResponse) connectivity.report();
    }),
    catchError((error: unknown) => {
      connectivity.report(error);
      if (
        error instanceof HttpErrorResponse &&
        error.status === 401 &&
        request.url.startsWith('/api/') &&
        token
      ) {
        void auth.sessionExpired();
      }
      return throwError(() => error);
    }),
  );
};
