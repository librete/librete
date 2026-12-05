import { expect, test } from '@playwright/test';

import { Page } from '@playwright/test';

import { fill } from './helpers';

/** Waits until the service worker controls the page and has pre-cached the whole app. */
async function waitForOfflineReady(page: Page) {
  await page.waitForFunction(
    async () => (await navigator.serviceWorker?.getRegistration())?.active?.state === 'activated',
    undefined,
    { timeout: 60_000 },
  );
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.waitForFunction(
    async () => {
      const manifest = await (await fetch('/ngsw.json?ngsw-cache-bust=1')).json();
      const expected: number = manifest.assetGroups[0].urls.length;
      const name = (await caches.keys()).find((key) => key.endsWith(':assets:app:cache'));
      return !!name && (await (await caches.open(name)).keys()).length >= expected;
    },
    undefined,
    { timeout: 60_000, polling: 500 },
  );
}

/**
 * Deployment smoke tests (no test data needed). Run against a deployment with
 * `E2E_BASE_URL=https://librete.eu npm run e2e`.
 */
test.describe('@smoke', () => {
  test('the app loads and the API answers', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/sign-in/);
    await expect(page.getByRole('heading', { name: 'Librete' })).toBeVisible();

    // A failed sign-in proves the browser can reach the authentication API.
    await fill(page, 'Email', 'nobody@example.com');
    await fill(page, 'Password', 'not-the-password');
    await page.getByRole('button', { name: 'Sign in' }).last().click();
    await expect(page.getByRole('alert')).toContainText(/not correct/);
  });

  test('the PWA is installable and works offline', async ({ page, baseURL }) => {
    test.setTimeout(90_000);
    test.skip(baseURL?.includes('localhost:4200') ?? false, 'service worker is off in ng serve');
    await page.goto('/');
    const manifest = await page.request.get('/manifest.webmanifest');
    expect((await manifest.json()).name).toBe('Librete');

    await waitForOfflineReady(page);

    await page.context().setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Librete' })).toBeVisible();
    await page.context().setOffline(false);
  });

  test('signed-in data stays readable offline', async ({ page }) => {
    test.skip(!process.env['E2E_BASE_URL'], 'needs a production build with the service worker');
    test.skip(!process.env['E2E_EMAIL'], 'set E2E_EMAIL and E2E_PASSWORD of an existing account');
    test.setTimeout(90_000);
    await page.goto('/sign-in');
    await page.getByLabel('Email').first().fill(process.env['E2E_EMAIL']!);
    await page.getByLabel('Password').first().fill(process.env['E2E_PASSWORD']!);
    await page.getByRole('button', { name: 'Sign in' }).last().click();
    await expect(page).toHaveURL(/home/);
    await waitForOfflineReady(page);
    await page.goto('/categories');
    await expect(page.getByRole('main').getByRole('heading', { name: 'Work' })).toBeVisible();

    await page.context().setOffline(true);
    await page.reload();
    await expect(page.locator('ion-title', { hasText: 'Categories' }).first()).toBeVisible();
    await expect(page.getByRole('main').getByRole('heading', { name: 'Work' })).toBeVisible();
    await page.context().setOffline(false);
  });

  test('push reminders in the API format are shown', async ({
    page,
    context,
    browserName,
    isMobile,
  }) => {
    test.skip(isMobile, 'Chromium does not display notifications in mobile emulation');
    test.skip(!process.env['E2E_BASE_URL'], 'needs a production build with the service worker');
    test.skip(browserName !== 'chromium', 'uses the Chrome DevTools Protocol');
    test.setTimeout(90_000);
    await page.goto('/');
    await context.grantPermissions(['notifications'], { origin: new URL(page.url()).origin });
    await waitForOfflineReady(page);

    // Deliver a push message in the exact format the API sends (send_reminders).
    const payload = {
      notification: {
        title: 'Dentist',
        body: 'Starts 18:00 · Sofia',
        icon: '/icons/icon-192x192.png',
        tag: 'event-42-15',
        data: {
          eventId: 42,
          onActionClick: {
            default: { operation: 'navigateLastFocusedOrOpen', url: '/events/42' },
          },
        },
      },
    };
    const cdp = await context.newCDPSession(page);
    await cdp.send('ServiceWorker.enable');
    const registrationId = await new Promise<string>((resolve) => {
      cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
        const registration = registrations.find((r) => !r.isDeleted);
        if (registration) resolve(registration.registrationId);
      });
    });
    await cdp.send('ServiceWorker.deliverPushMessage', {
      origin: new URL(page.url()).origin,
      registrationId,
      data: JSON.stringify(payload),
    });

    await expect
      .poll(async () =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration();
          const notifications = (await registration?.getNotifications()) ?? [];
          return notifications.map((n) => [n.title, n.body, n.tag]);
        }),
      )
      .toEqual([['Dentist', 'Starts 18:00 · Sofia', 'event-42-15']]);
  });
});
