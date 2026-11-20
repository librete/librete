import { Type } from '@angular/core';
import { Routes } from '@angular/router';

type Loader = () => Promise<{ default: Type<unknown> }>;

/** list (''), create ('new'), detail (':id') and edit (':id/edit') routes of one entity. */
export function entityRoutes(list: Loader, detail: Loader, form: Loader): Routes {
  return [
    { path: '', loadComponent: list },
    { path: 'new', loadComponent: form },
    { path: ':id', loadComponent: detail },
    { path: ':id/edit', loadComponent: form },
  ];
}
