# AGENTS.md — client

Librete's client: an **Android app** (Capacitor) and an installable **PWA** from one
Angular + Ionic code base. Backend: `../server`
(the e2e tests start it; see the root AGENTS.md for the shared contracts).

## Stack
- Node **24** (`.nvmrc`; Angular 22 needs ≥ 22.22.3). With nvm:
  `export PATH=$HOME/.nvm/versions/node/v24.*/bin:$PATH` if `nvm use` isn't available.
- Angular **22** (standalone, signals, `@if/@for`, lazy routes), Ionic **9**,
  Capacitor **8** (app id `eu.librete.app`), Angular service worker (PWA)
- ngx-translate 18 + `ngx-translate-messageformat-compiler` (ICU plurals); `public/i18n/`
- `@capacitor/preferences`, `@aparajita/capacitor-secure-storage`
- FullCalendar **7** (`@fullcalendar/angular` + `fullcalendar`, exact versions, peer
  `temporal-polyfill`): only in the lazy calendar route
- Tests: Vitest via `ng test` (jsdom), Playwright e2e. ESLint (angular-eslint), Prettier

## Commands
```bash
npm start                 # ng serve on :4200, API expected on :8000
npm run test:ci           # unit tests (single run); npm test = watch
npm run e2e               # full stack: starts ../server (fresh SQLite) + ng serve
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
    paged-query.ts    PagedQuery: items/hasMore/loadMore/setParams, stale-response guard,
                      `local()` when results come from the device
    local-db.ts       Dexie (IndexedDB) database: categories, events, notes, tasks, meta
    local-query.ts    runs API list params (filters/search/ordering/paging) on device rows
    local-data.service.ts  hydrate stores at start-up, prune to the retention window, owner
                      check, wipe on sign-out
    connectivity.service.ts  online / offline / unavailable (server down) + backoff probing
    merge.ts          three-way merge (base / mine / theirs), diff3 line merge of
                      `text`/`description`, client ids
    conflicts.service.ts  conflicts stored on the device + resolution actions (Sync page)
    sync.service.ts   delta sync from /api/sync/ (cursor in the device DB), syncAll()
    sync-markers.service.ts  per-item "not synced yet" / "conflict" markers
    search.service.ts global search: GET /api/search/ (grouped by type, items cached in the
                      stores), or the device data (localPage `search=`) when unreachable
    tabs.ts           TAB_LOCK (Web Locks) and TAB_CHANNEL (BroadcastChannel) for PWA tabs
    stores.ts         Events/Notes/Tasks/Categories stores (cascades, local category counts)
    network.service.ts  online signal (offline banner, quiet load errors, reload on reconnect)
    outbox.service.ts offline queue: changes made offline (or while a backlog exists) are
                      applied locally with temporary negative ids, persisted per user in
                      Preferences and sent in order on reconnect (ids and references remapped)
    reminder-scheduler.service.ts  Android: schedules event, occurrence and task reminders
                      on the device for the next 30 days (computeReminders + reconcile with
                      pending notifications) and handles their buttons (snooze, done)
    local-notifications.ts  LOCAL_NOTIFICATIONS token wrapping @capacitor/local-notifications
    push.service.ts   PWA: Web Push subscription via SwPush + /api/push/... (server sends)
    assistant.service.ts  AI assistant: settings, conversation, polling a run, accepting
                      suggestions through the stores (online only, nothing on the device)
    sharing.service.ts  invitations and who has access to a category (online only; the items
                      arrive through the sync)
    nudge.service.ts  Android: gives public/runners/nudges.js (background runner) a token to ask
                      for the assistant's nudges while the app is closed
    theme.service.ts  light / dark / system theme (class `ion-palette-dark` on <html>)
    native.service.ts status bar, splash, back button (NATIVE_PLUGINS token)
    language.service.ts, ui.service.ts (toasts/confirm), server-errors.ts, models.ts
  shared/             EntityList (list page shell), SwipeItem, confirmDelete, FormError,
                      EmptyState, ActivityChart (plain HTML bars), LocalDatePipe, PeriodPipe,
                      TabBar (phones' bottom bar), DateTile, CategoryLabel, dates, validators,
                      colors (category palette, contrast), ColorPicker (form control),
                      Highlight (safe match marking, excerpt)
    quick-add/        QuickAdd field + parser (parse.ts, grammar-en/-bg, recurrence)
    markdown/         renderMarkdown/toggleTask/applyFormat + MarkdownView (note pages)
  features/           auth, home, events, notes, tasks, categories, settings, sync,
                      sharing (InvitationsCard, People on the category page),
                      calendar (/calendar), search (/search), assistant (/assistant)
                      (<entity>-list/-detail/-form.page.ts; form handles create + edit)
src/theme/variables.scss  design tokens (`--app-*`) and Ionic colours, light and dark
src/theme/components.scss the look of Ionic components (segments, fields, cards, badges…)
public/theme.js       applies the saved theme before the first paint
src/theme/calendar.scss  FullCalendar colours from the Ionic theme (built into calendar.css)
public/i18n/          en.json, bg.json (must have identical keys)
e2e/                  auth, organizer, sync, sharing (two users), reminders, calendar, search, assistant,
                      nudges, calendar-feed, import, share, smoke specs;
                      helpers; fake-ai.mjs (stands in for the AI service)
android/              Capacitor project (committed)
resources/            icon.png / splash.png sources (placeholder icon, scripts/make-icons.py)
```

## Conventions and rules
- **Components are OnPush by default in Angular 22.** Keep template state in signals /
  `computed`. Plain form state that changes asynchronously (e.g. server errors) won't
  re-render a child — see `FormError`, which subscribes to `control.events`.
- **Import Ionic components from per-component entry points**
  (`@ionic/angular/ion-button`), never from the `@ionic/angular` barrel — the barrel pulls
  every component into the initial bundle (it was 1.4 MB). Budget: warn 1.15 MB (Dexie is
  needed at start-up for local-first data), error 1.5 MB. Load services used only after
  start-up (toasts/dialogs, reminders, push) with dynamic `import()` in the app shell.
- Icons must be registered in `src/app/icons.ts` (standalone Ionic doesn't load by name).
- API field names are used as form control names, so `applyServerErrors(form, error)` maps
  DRF/allauth errors onto controls automatically.
- Events and notes can grow without bound: list them with `store.watchQuery(...)` (server-side
  search/filter/ordering, infinite scroll via `EntityList`), never `store.load()` +
  `items()`. Categories and tasks are small and fully loaded.
- Stores are **local-first**: every item entering a store is written to IndexedDB, stores
  hydrate from it at start-up (`loaded()` = data available, `fresh()` = loaded from the
  server this session), and `fetchPage`/`get` fall back to the device when the API is
  unreachable. Retention: categories/tasks in full, events -30…+90 days, notes updated in
  90 days or opened in 30, plus anything pending (OFFLINE_PLAN decision 1).
- Mutate only through store methods (`create/update/remove`): they update category counts,
  every active query and, offline, the outbox. Items created offline have **negative ids**
  until synced; look items up with `store.find(id)` (resolves synced temporary ids), and
  never send a negative id to the API yourself. Use `ui.saved()` for the save toast. Use `ui.loadError` for failed loads (silent offline) and `ui.error`
  for failed saves.
- Dates: forms use `<ion-input type="datetime-local">`; convert with `toLocalInput` /
  `fromLocalInput` (`shared/dates.ts`). Display with the `localDate` pipe.
- Every user-visible string goes through translate; add keys to **both** JSON files and run
  `npm run check:i18n`. No literal apostrophes in ICU strings (use ’ and “ ”).
- After deleting the item a detail page shows, leave with `injectLeaveDeleted(list)`: it goes back
  to where the item was opened from (category, search…), like the back button.
- Pages are `export default class XxxPage` (for `loadComponent`), route params arrive as
  inputs (`id = input<string>()`), query params too (`?category=`, `?parent=`).
- Sync model: creates send a `client_id` (idempotent), edits/deletes send `If-Match:
  <version>` and queue the item's pre-edit `base`; on 409 the outbox three-way merges
  (fields changed on one side apply automatically) or records a Conflict that the user
  resolves on the Sync page. Edits send only changed fields. Other devices' changes arrive
  through SyncService (cursor + change log); items with queued changes are skipped until sent.
- Sending and syncing run under `TAB_LOCK`; queue/data/conflict changes are announced on
  `TAB_CHANNEL` so other tabs refresh from IndexedDB.
- Use `ConnectivityService.reachable()` (not the device network state) to decide whether to
  call the API; 0/502/503/504 and timeouts mean "server unavailable".
- Tests: unit tests use `setup()` from `src/app/testing.ts` (gives each test its own
  in-memory IndexedDB via fake-indexeddb) (HttpTestingController,
  FakeTokenStorage, interceptor). E2E: use role/label locators; on the phone layout the
  menu is a hidden drawer — scope to `getByRole('main')`, use `navigate()` helper.

- Reminders: events and tasks carry `reminders` (minutes before the start / due date).
  Android schedules them locally (ReminderScheduler, re-synced on store `changed`, resume,
  sync), including occurrences of series (expanded with `EventsStore.occurrencesIn`);
  browsers rely on server push (PushService) — never both on one device. Notification buttons
  match the push payload: events snooze 10 min, tasks "Mark done" (a store update, so it works
  offline) or snooze 1 h. Snoozes are notifications flagged `snooze`, which reconciling leaves
  alone; ids come from `reminderId(<item key>, minutes)`, so keep the event key `<id>`
  unchanged or every scheduled reminder is replaced once. Device/browser APIs sit behind
  injection tokens (`LOCAL_NOTIFICATIONS`, `NATIVE_PLUGINS`, `SwPush`) so unit tests use
  fakes (Angular's Vitest builder does not support `vi.mock`).

- Task reminders and repetitions count from the due date (`end_date`, else `start_date`); the
  task form shows them only when a date is set. Label offsets with `minutes | reminder:
  'task'` ("At the due time" instead of "At the start"). Read the due date with `dueDate(task)`
  (`core/stores.ts`); the task list groups active tasks with `dueGroup` and marks them with
  `isOverdue` (`features/tasks/task-status.ts`). Finish or reopen a task with
  `statusChange(status)` (`core/stores.ts`), which also sends `finished_at`.

- Shared categories: ask `CategoriesStore.canEdit(categoryId)` before offering to change an item,
  and `isOwn(category)` before offering to change the category. Choices of a category for an item
  come from `categories.editable()` (own ones first), not `items()`. Series are expanded in
  `EventsStore.timeZone(series)`, never in the user's own zone.

- Category colours: `Category.color` is `#rrggbb` (lower-case) or null; use
  `categoryColor(category)` (validates) and `contrastColor` for text on it. Rows show it with
  `SwipeItem [color]`/`CategoryLabel` (a dot next to the name, `.category-dot`).
- Look: take colours, radii and lines from the tokens in `src/theme/variables.scss`, never
  hard-coded, so both themes work; every token needs a light and a dark value. Coloured text on
  a tint uses the `--app-*-ink` tokens. Change how an Ionic component looks in
  `components.scss`, not page by page. Main pages end with `<app-tab-bar />` (hidden from
  992 px, where the side menu is always open, and while the keyboard is open).
- Theme: `ThemeService` keeps the choice in localStorage (`librete.theme`), not in Preferences,
  because `public/theme.js` must read it before the first paint. Both use the same key, class
  and colours (`BAR_COLORS`; also in `index.html`, whose inline style covers the time until the
  stylesheet has loaded). Style dark mode with `.ion-palette-dark`, never
  `prefers-color-scheme`: the choice can differ from the system's.
- Calendar (`features/calendar`): FullCalendar is imported only there (keep it out of the
  initial bundle). Its CSS is the non-injected `calendar` style bundle in angular.json
  (skeleton + classic theme + `src/theme/calendar.scss`), loaded by the page with a `<link>`.
  Each visible range is one `EventsStore` query built by `rangeParams()` (add `expand: 1`
  there for recurring events) and loaded in full (`loadRange`); drags/resizes go through
  `rescheduleEvent` → `EventsStore.update`. View/date/"show tasks" are kept in Preferences
  (`calendar`). Plugins come from `@fullcalendar/angular/<plugin>`, locales from
  `fullcalendar/locales/<code>` (the Angular package's locale paths are broken in 7.1.5).
- Search (`/search`, toolbar icon on home and calendar, menu): minimum 2
  characters; device results are labelled "on this device". Show matched text only through
  `<app-highlight>` / `highlight()` (text nodes, never `innerHTML`).
- Assistant (`features/assistant`): the menu entry and the settings section show only when the
  server offers an AI service (`assistant.available()`). Its texts are model output: show them
  with interpolation, never as HTML or Markdown (images could send data to other sites).
  Requests for runs and messages carry `ngsw-bypass`, because the service worker would answer
  them from its cache. A suggestion is applied through the stores with its own `client_id`;
  "Edit" opens the normal form with `?proposal=<id>`, and saving the form accepts it.
  The home page's `ReviewCard` starts the day's review once (`dailyReview()`, also when the app
  comes back to the foreground on another day) unless the server already has one of today.
- Nudges on Android: `public/runners/nudges.js` runs without a web view in the background
  runner's own JavaScript engine (no DOM; only the APIs in the plugin's README) and has to call
  `resolve()`/`reject()` in every handler. Its storage isn't encrypted, so it never gets the
  session token. The plugin's manifest asks for (background) location; `AndroidManifest.xml`
  removes that. The plugin's 4.x needs Capacitor 9.
- Calendar subscription (`features/settings/calendar-feed.ts`): `/api/users/me/ics/`, online
  only. The address is a secret: read it with `ngsw-bypass` (as a query parameter, since the API
  doesn't allow it as a header in the Android app), so the service worker doesn't keep it.
- Calendar import (`features/import`, `/import`, opened from the settings): the server reads the
  file; the app sends its text once with `dry_run` for the preview and once to import, then
  syncs to get the new events. Requests that may take long set `LONGER_TIMEOUT`.
- Shared text (`features/share`, `/share?title=&text=&url=`): the installed PWA gets it through
  `share_target` in the web manifest; on Android `MainActivity` turns the share into a
  `librete://share?…` link, which `NativeService` opens. `fromShared()` sorts out what apps put
  where (links often arrive in `text`).
- New translation prefixes must be added to the pattern in `scripts/check-i18n.mjs`.

## Quick add, Markdown notes, line merge
- **Quick add** (`shared/quick-add/`): `parseQuickAdd(line, { language, now, categories })`
  is pure and offline. English dates come from chrono-node (`chrono-node/en`, en-GB,
  `forwardDate`), Bulgarian from `grammar-bg.ts` (our own; extend it with table rows in
  `parse.bg.spec.ts`). Shared: type prefixes (`note:`/`бележка:`, `task:`/`задача:`,
  `event:`), `#category` (longest known name, case-insensitive; unknown stays in the title
  and warns), `@place` up to the next ` #`/` !`, `!high|medium|low` / `!висок|среден|нисък`.
  Kind: prefix > the list's `preferred` type > due date ("by"/"до") or priority → task >
  date or repetition → event > task. Event without time 09:00, 1 h; due date without time
  23:59; a passed time without a day means tomorrow. Tests use a fixed `now` and set
  `TZ=Europe/Sofia`. The parser (with chrono) is a lazy chunk loaded on first focus.
- Monthly rules take a day ("every 15th", "on the last day of every month" = `BYMONTHDAY=-1`,
  "every first Monday"); `RecurrenceMatch.on` finds their first day. "Remove date" in the preview
  parses again with `ignoreDates`, so the words of the date and repetition return to the name.
- Repetitions ("every Monday", "всеки понеделник") become an RRULE in `recurrence`; the
  save path (`toQuickAddInput`) sends it as `Event.recurrence` / `Task.repeat`.
  A date with "every year", or right after "every" ("every December 15", "всеки 25.12"), repeats
  yearly. In English a dotted date without a year ("25.12") counts as a date only then or after
  "on"/"by", and
  `readable()` rewrites dates chrono misreads ("December 15" = December 2015).
- **Task tree** (`features/tasks/task-tree.ts`): tasks with their subtasks on the category page,
  the task page and, sorted by "My order" (the default), the Tasks page. What is shown where and
  which position a moved task gets are pure functions in `tree.ts`. Dragging starts at the handle,
  or after holding a finger on a row for 350 ms (moving it sooner scrolls or swipes); meanwhile a
  non-passive `touchmove` listener keeps the browser from scrolling and Ionic from seeing a swipe.
  Keep the handle away from the side of the screen: a finger has no room there, and Android takes
  the gesture for going back. Rows only move with `transform`; a drop shows at once and is saved in
  the background, one after the other. The arrow keys on the handle do the same.
  `collapsed-tasks.ts` remembers hidden subtasks (Preferences): active tasks show them by default,
  finished ones don't.
- **Quick list** (`features/tasks/quick-list.ts`): the last row of the tasks on the category page
  and of the subtasks on the task page. Each line becomes a task with that literal name (no
  parsing, no preview, no "Saved" toast); they are created one by one, so their order is kept,
  and names that couldn't be saved go back into the field. The
  full form is the link below it; the list's heading has no "Add".
- **Markdown** (`shared/markdown/`): notes stay plain text. `renderMarkdown` = marked (GFM,
  breaks) + DOMPurify; raw HTML is escaped, links get `target=_blank rel=noopener
  noreferrer`. `MarkdownView` sets `innerHTML` itself (Angular's sanitizer would drop the
  checkboxes) and emits `taskToggle(index)`; `toggleTask(text, index)` rewrites only that
  line (`taskLines` skips fenced code; boxes are disabled when the counts differ). Import
  this module only from note pages, so marked/DOMPurify stay out of the initial bundle.
- **Line merge** (`core/merge.ts`): when both sides changed `text`/`description`,
  `mergeLines` runs a diff3 merge (node-diff3); non-overlapping hunks are merged and sent,
  overlapping or adjacent ones (like git) stay a conflict for the Sync page.

## Gotchas
- `E2E_API_DIR` points the e2e tests at another API checkout (e.g. a `git worktree` at a
  given commit) when `../server` is being edited.
- Code that runs on page open must tolerate failed loads while offline (fall back to cached
  data) — e.g. forms load categories with `.catch(ui.loadError)` before applying
  `?category=`.
- Keep `{ provide: RouteReuseStrategy, useClass: IonicRouteStrategy }` in `app.config.ts`:
  without it, going from `/tasks/2` to `/tasks/1` reuses the page and the back button breaks
  (`e2e/navigation.spec.ts`; list page geometry is checked in `e2e/layout.spec.ts`).
- ion-button with `routerLink` renders as a **link** (role `link`), not a button.
- Toolbars (`ion-header`) are outside `getByRole('main')`; scope header buttons by page
  (`page.locator('app-home').getByRole('link', { name: 'Search' })`). Click segment buttons
  with `page.locator('ion-segment-button', { hasText })` (role `tab` clicks are intercepted).
- FullCalendar DOM in e2e: entries are `.entry-event` / `.entry-task` (our class names; its
  own classes are hashed), slots have `data-time`, day columns `[role=cell][data-date]`.
- Service worker: registers 3 s after start; offline readiness needs one more load and a
  finished precache (see `waitForOfflineReady` in `e2e/smoke.spec.ts`). Chrome refuses
  service workers on untrusted certificates (local Caddy) unless launched with
  `--ignore-certificate-errors`.
- API responses (`/api/**`) are cached by the service worker (freshness strategy); they are
  deleted on sign-out (`clearApiCache` in `auth.service.ts`).
- Android dev builds against a local API need `CAP_DEV=1 npx cap sync` (cleartext HTTP).
