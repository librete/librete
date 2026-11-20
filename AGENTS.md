# AGENTS.md — librete-mobile

Librete's client: an **Android app** (Capacitor) and an installable **PWA** from one
Angular + Ionic code base. Backend: [librete-api](https://github.com/librete/librete-api)
(expected as a sibling checkout `../librete-api` for e2e tests).

## Stack
- Node **24** (`.nvmrc`; Angular 22 needs ≥ 22.22.3). With nvm:
  `export PATH=$HOME/.nvm/versions/node/v24.*/bin:$PATH` if `nvm use` isn't available.
- Angular **22** (standalone, signals, `@if/@for`, lazy routes), Ionic **9**,
  Capacitor **8** (app id `eu.librete.app`), Angular service worker (PWA)
- ngx-translate 18 + `ngx-translate-messageformat-compiler` (ICU plurals); `public/i18n/`
- Chart.js 4 (direct, no wrapper), `@capacitor/preferences`, `@aparajita/capacitor-secure-storage`
- Tests: Vitest via `ng test` (jsdom), Playwright e2e. ESLint (angular-eslint), Prettier

## Commands
```bash
npm start                 # ng serve on :4200, API expected on :8000
npm run test:ci           # unit tests (single run); npm test = watch
npm run e2e               # full stack: starts ../librete-api (fresh SQLite) + ng serve
E2E_BASE_URL=https://librete.eu npm run e2e   # @smoke tests against a deployment
npm run lint && npm run format:check && npm run check:i18n
npm run build             # production PWA → www/
npm run android           # build + cap sync + open Android Studio (needs Android SDK)
```

## Layout
```
src/app/
  app.config.ts       providers: Ionic, router (component input binding), HTTP + interceptor,
                      translate, app initializer (language, session restore), service worker
  app.routes.ts       guest group / authenticated group (canActivateChild guards)
  core/
    api.ts            API_URL token (web: environment.apiUrl, native: nativeApiUrl), AUTH_PATH
    auth.service.ts   allauth headless flows, session token, user signal
    auth.interceptor.ts  prefixes API origin for '/api/…' and '/_allauth/…', adds
                      X-Session-Token + Accept-Language, ends session on API 401
    resource-store.ts generic signal store for one REST collection: `load()` fetches all
                      pages (categories, tasks), `watchQuery(params)` returns a server-side
                      filtered/sorted PagedQuery (events, notes) kept in sync with local edits
    paged-query.ts    PagedQuery: items/hasMore/loadMore/setParams, stale-response guard
    stores.ts         Events/Notes/Tasks/Categories stores (cascades, local category counts)
    network.service.ts  online signal (offline banner, quiet load errors, reload on reconnect)
    outbox.service.ts offline queue: changes made offline (or while a backlog exists) are
                      applied locally with temporary negative ids, persisted per user in
                      Preferences and sent in order on reconnect (ids and references remapped)
    reminder-scheduler.service.ts  Android: schedules event reminders on the device for the
                      next 30 days (computeReminders + reconcile with pending notifications)
    local-notifications.ts  LOCAL_NOTIFICATIONS token wrapping @capacitor/local-notifications
    push.service.ts   PWA: Web Push subscription via SwPush + /api/push/... (server sends)
    native.service.ts status bar, splash, back button (NATIVE_PLUGINS token)
    language.service.ts, ui.service.ts (toasts/confirm), server-errors.ts, models.ts
  shared/             EntityList (list page shell), SwipeItem, confirmDelete, FormError,
                      EmptyState, ActivityChart, LocalDatePipe, dates, validators
  features/           auth, home, events, notes, tasks, categories, settings
                      (<entity>-list/-detail/-form.page.ts; form handles create + edit)
public/i18n/          en.json, bg.json (must have identical keys)
e2e/                  auth.spec, organizer.spec, smoke.spec, helpers
android/              Capacitor project (committed)
resources/            icon.png / splash.png sources (placeholder icon, scripts/make-icons.py)
```

## Conventions and rules
- **Components are OnPush by default in Angular 22.** Keep template state in signals /
  `computed`. Plain form state that changes asynchronously (e.g. server errors) won't
  re-render a child — see `FormError`, which subscribes to `control.events`.
- **Import Ionic components from per-component entry points**
  (`@ionic/angular/ion-button`), never from the `@ionic/angular` barrel — the barrel pulls
  every component into the initial bundle (it was 1.4 MB). Budget: warn 1 MB, error 1.5 MB.
- Icons must be registered in `src/app/icons.ts` (standalone Ionic doesn't load by name).
- API field names are used as form control names, so `applyServerErrors(form, error)` maps
  DRF/allauth errors onto controls automatically.
- Events and notes can grow without bound: list them with `store.watchQuery(...)` (server-side
  search/filter/ordering, infinite scroll via `EntityList`), never `store.load()` +
  `items()`. Categories and tasks are small and fully loaded.
- Mutate only through store methods (`create/update/remove`): they update category counts,
  every active query and, offline, the outbox. Items created offline have **negative ids**
  until synced; look items up with `store.find(id)` (resolves synced temporary ids), and
  never send a negative id to the API yourself. Use `ui.saved()` for the save toast. Use `ui.loadError` for failed loads (silent offline) and `ui.error`
  for failed saves.
- Dates: forms use `<ion-input type="datetime-local">`; convert with `toLocalInput` /
  `fromLocalInput` (`shared/dates.ts`). Display with the `localDate` pipe.
- Every user-visible string goes through translate; add keys to **both** JSON files and run
  `npm run check:i18n`. No literal apostrophes in ICU strings (use ’ and “ ”).
- Pages are `export default class XxxPage` (for `loadComponent`), route params arrive as
  inputs (`id = input<string>()`), query params too (`?category=`, `?parent=`).
- Tests: unit tests use `setup()` from `src/app/testing.ts` (HttpTestingController,
  FakeTokenStorage, interceptor). E2E: use role/label locators; on the phone layout the
  menu is a hidden drawer — scope to `getByRole('main')`, use `navigate()` helper.

- Reminders: events carry `reminders` (minutes before start). Android schedules them
  locally (ReminderScheduler, re-synced on store `changed`, resume, sync); browsers rely on
  server push (PushService) — never both on one device. Device/browser APIs sit behind
  injection tokens (`LOCAL_NOTIFICATIONS`, `NATIVE_PLUGINS`, `SwPush`) so unit tests use
  fakes (Angular's Vitest builder does not support `vi.mock`).

## Gotchas
- `E2E_API_DIR` points the e2e tests at another API checkout (e.g. a `git worktree` at a
  given commit) when `../librete-api` is being edited.
- Code that runs on page open must tolerate failed loads while offline (fall back to cached
  data) — e.g. forms load categories with `.catch(ui.loadError)` before applying
  `?category=`.
- ion-button with `routerLink` renders as a **link** (role `link`), not a button.
- Service worker: registers 3 s after start; offline readiness needs one more load and a
  finished precache (see `waitForOfflineReady` in `e2e/smoke.spec.ts`). Chrome refuses
  service workers on untrusted certificates (local Caddy) unless launched with
  `--ignore-certificate-errors`.
- API responses (`/api/**`) are cached by the service worker (freshness strategy); they are
  deleted on sign-out (`clearApiCache` in `auth.service.ts`).
- Android dev builds against a local API need `CAP_DEV=1 npx cap sync` (cleartext HTTP).
