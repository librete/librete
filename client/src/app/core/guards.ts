import { inject } from '@angular/core';
import { CanActivateChildFn, Router } from '@angular/router';

import { AuthService } from './auth.service';

/** Routes that need a signed-in user. */
export const authGuard: CanActivateChildFn = () =>
  inject(AuthService).isAuthenticated() || inject(Router).parseUrl('/sign-in');

/** Sign-in/sign-up routes: signed-in users go straight home. */
export const guestGuard: CanActivateChildFn = () =>
  !inject(AuthService).isAuthenticated() || inject(Router).parseUrl('/home');
