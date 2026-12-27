import { defineConfig, devices } from '@playwright/test';
import { resolve } from 'node:path';

/**
 * Full-stack end-to-end tests: starts the Django API from `../server` (override with
 * E2E_API_DIR) with a fresh SQLite database, a fake AI service, and the app with `ng serve`.
 * Emails are written to files so the tests can read verification codes.
 */
const apiDir = resolve(process.env['E2E_API_DIR'] ?? '../server');
export const mailDir = resolve('e2e/.mail');
const database = resolve('e2e/.e2e.sqlite3');
/** Set to test an existing deployment: only the @smoke tests run and no servers start. */
const deployment = process.env['E2E_BASE_URL'];

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env['CI'] ? 1 : 0,
  reporter: 'list',
  grep: deployment ? /@smoke/ : undefined,
  use: {
    baseURL: deployment ?? 'http://localhost:4200',
    // A local Caddy uses its own CA. Chromium refuses service workers with untrusted
    // certificates unless certificate errors are ignored at launch.
    ignoreHTTPSErrors: !!deployment?.startsWith('https://localhost'),
    launchOptions: deployment?.startsWith('https://localhost')
      ? { args: ['--ignore-certificate-errors'] }
      : undefined,
    // Deployment checks use full Chromium (new headless mode): the default headless shell
    // does not display notifications, which the push test needs.
    channel: deployment ? 'chromium' : undefined,
    trace: 'off',
    locale: 'en-GB',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: deployment
    ? undefined
    : [
        {
          command:
            `rm -rf "${mailDir}" "${database}" && mkdir -p "${mailDir}" && ` +
            `cd "${apiDir}" && uv run python manage.py migrate -v0 && ` +
            'uv run python manage.py runserver 127.0.0.1:8000 --noreload',
          url: 'http://127.0.0.1:8000/api/health/',
          reuseExistingServer: false,
          timeout: 120_000,
          env: {
            PATH: `${process.env['HOME']}/.local/bin:${process.env['PATH']}`,
            DEBUG: '1',
            // A throwaway database needn't survive a power cut. Waiting for the disk on every
            // commit makes sign-up take seconds (and tests fail) while the disk is busy.
            DATABASE_URL:
              `sqlite:///${database}` +
              '?init_command=PRAGMA synchronous=OFF;PRAGMA journal_mode=MEMORY',
            // The calendar feed's address must lead to this server.
            PUBLIC_URL: 'http://127.0.0.1:8000',
            EMAIL_URL: `filemail:///${mailDir}`,
            ACCOUNT_EMAIL_VERIFICATION: 'mandatory',
            THROTTLE_ANON: '10000/minute',
            THROTTLE_USER: '10000/minute',
            CORS_ALLOWED_ORIGINS: 'http://localhost:4200',
            ASSISTANT_BACKENDS: 'fake',
            ASSISTANT_FAKE_MODEL: 'compatible:fake',
            ASSISTANT_FAKE_BASE_URL: 'http://127.0.0.1:8009/v1',
            ASSISTANT_FAKE_HOSTED_BY: 'Example AI',
            ASSISTANT_FAKE_LABEL: 'Fake',
            ASSISTANT_FAKE_ACCESS: 'all',
            ASSISTANT_INLINE: '1',
            ASSISTANT_WEATHER: '1',
          },
        },
        {
          command: 'node e2e/fake-ai.mjs',
          url: 'http://127.0.0.1:8009/',
          reuseExistingServer: false,
        },
        {
          command: 'npx ng serve --port 4200',
          url: 'http://localhost:4200',
          reuseExistingServer: !process.env['CI'],
          timeout: 180_000,
        },
      ],
});
