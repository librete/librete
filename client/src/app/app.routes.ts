import { Routes } from '@angular/router';

import { authGuard, guestGuard } from './core/guards';
import { entityRoutes } from './features/entity-routes';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'home' },
  {
    path: '',
    canActivateChild: [guestGuard],
    children: [
      { path: 'sign-in', loadComponent: () => import('./features/auth/sign-in.page') },
      { path: 'sign-up', loadComponent: () => import('./features/auth/sign-up.page') },
      { path: 'verify-email', loadComponent: () => import('./features/auth/verify-email.page') },
      {
        path: 'reset-password',
        loadComponent: () => import('./features/auth/reset-password.page'),
      },
    ],
  },
  {
    path: '',
    canActivateChild: [authGuard],
    children: [
      { path: 'home', loadComponent: () => import('./features/home/home.page') },
      { path: 'calendar', loadComponent: () => import('./features/calendar/calendar.page') },
      {
        path: 'events',
        children: entityRoutes(
          () => import('./features/events/event-list.page'),
          () => import('./features/events/event-detail.page'),
          () => import('./features/events/event-form.page'),
        ),
      },
      {
        path: 'notes',
        children: entityRoutes(
          () => import('./features/notes/note-list.page'),
          () => import('./features/notes/note-detail.page'),
          () => import('./features/notes/note-form.page'),
        ),
      },
      {
        path: 'tasks',
        children: entityRoutes(
          () => import('./features/tasks/task-list.page'),
          () => import('./features/tasks/task-detail.page'),
          () => import('./features/tasks/task-form.page'),
        ),
      },
      {
        path: 'categories',
        children: entityRoutes(
          () => import('./features/categories/category-list.page'),
          () => import('./features/categories/category-detail.page'),
          () => import('./features/categories/category-form.page'),
        ),
      },
      { path: 'assistant', loadComponent: () => import('./features/assistant/assistant.page') },
      { path: 'import', loadComponent: () => import('./features/import/import.page') },
      { path: 'search', loadComponent: () => import('./features/search/search.page') },
      { path: 'settings', loadComponent: () => import('./features/settings/settings.page') },
      { path: 'share', loadComponent: () => import('./features/share/share.page') },
      { path: 'sync', loadComponent: () => import('./features/sync/sync.page') },
    ],
  },
  { path: '**', redirectTo: 'home' },
];
