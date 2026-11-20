import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';

import { API_URL, isApiRequest } from './api';
import { AuthService } from './auth.service';
import { LanguageService } from './language.service';

/**
 * For requests to `/api/...` and `/_allauth/...`: prefixes the API origin, sends the session
 * token and the UI language, and ends the session when the API rejects the token.
 */
export const authInterceptor: HttpInterceptorFn = (request, next) => {
  if (!isApiRequest(request.url)) {
    return next(request);
  }
  const auth = inject(AuthService);
  const language = inject(LanguageService);

  const token = auth.token();
  let headers = request.headers.set('Accept-Language', language.current());
  if (token && !headers.has('X-Session-Token')) {
    headers = headers.set('X-Session-Token', token);
  }
  const apiRequest = request.clone({ url: inject(API_URL) + request.url, headers });

  return next(apiRequest).pipe(
    catchError((error: unknown) => {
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
