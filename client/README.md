# Librete client

**Librete** is a personal organizer for events, notes and tasks grouped into categories.
This directory holds the app: an **Android app** (Capacitor) and an installable
**PWA**, built from one Angular + Ionic code base. It talks to
the API in [`../server`](../server).

Stack: Angular 22 (standalone components, signals), Ionic 9, Capacitor 8, ngx-translate
(English and Bulgarian), Vitest, Playwright.

## Development

Requires Node.js 22.22+ (see `.nvmrc`; `nvm use`) and a running API on
http://localhost:8000 (see the server README).

```bash
npm install
npm start            # http://localhost:4200
```

The API origin is configured in `src/environments/environment.ts` (development) and
`environment.prod.ts` (production: the PWA uses the same origin, the Android app uses
`https://librete.eu`).

## Tests and checks

```bash
npm test             # unit tests (Vitest), watch mode; npm run test:ci for a single run
npm run e2e          # full-stack end-to-end tests (Playwright), see below
npm run lint
npm run format:check
npm run check:i18n   # en.json and bg.json have the same keys, and all used keys exist
```

The end-to-end tests start the API from `../server` (override with
`E2E_API_DIR`) with a fresh SQLite database, start `ng serve`, and run each test in a
desktop and a phone layout. They need `uv` and a Playwright Chromium
(`npx playwright install chromium`).

## Building

```bash
npm run build        # PWA in www/ — deploy with ../server/deploy (see its README)
```

### Android

Requires Android Studio (Android SDK) and Java 25. Gradle runs on Java 25
(`android/gradle/gradle-daemon-jvm.properties`): started with another version (17 or newer), it
looks for an installed Java 25 and otherwise downloads one. The app's bytecode stays at Java 21,
which Capacitor sets.

```bash
npm run android      # production build, sync, open in Android Studio
npm run android:dev  # development build against the API on the host (emulator: 10.0.2.2:8000)
```

CI checks that the debug APK builds but doesn't keep it. For a release build,
create a signing key and use *Build → Generate Signed App Bundle* in Android Studio.

### Icons

`resources/icon.png` (1024×1024) and `resources/splash.png` (2732×2732) are the sources for
all icons. The current icon is a placeholder drawn by `scripts/make-icons.py`; to use a
real logo, replace the two files and run
`uv run --no-project --with pillow python scripts/make-icons.py --no-draw` followed by
`npx capacitor-assets generate --assetPath resources --android`.

## Project structure

```
src/app/
  core/        API access, auth (django-allauth headless), stores, language, UI helpers
  shared/      form error, empty state, chart, date pipe, date helpers, validators
  features/    auth, home, events, notes, tasks, categories, settings (lazy-loaded pages)
public/i18n/   en.json, bg.json
e2e/           Playwright tests
android/       Capacitor Android project
```
