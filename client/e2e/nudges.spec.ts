import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import { API_URL, navigate, sessionToken, signUp } from './helpers';

type Handler = (resolve: () => void, reject: (error: unknown) => void, args: object) => void;

/** Runs `public/runners/nudges.js` as Android's background runner does: a new context per event. */
function runner(fetchApi: typeof fetch) {
  const source = readFileSync('public/runners/nudges.js', 'utf8');
  const stored = new Map<string, string>();
  const shown: { title: string; body: string }[] = [];
  return {
    stored,
    shown,
    dispatch: (event: string, args = {}) =>
      new Promise<void>((resolve, reject) => {
        const handlers = new Map<string, Handler>();
        runInNewContext(source, {
          addEventListener: (name: string, handler: Handler) => handlers.set(name, handler),
          fetch: fetchApi,
          CapacitorKV: {
            get: (key: string) => (stored.has(key) ? { value: stored.get(key) } : undefined),
            set: (key: string, value: string) => stored.set(key, value),
            remove: (key: string) => stored.delete(key),
          },
          CapacitorNotifications: { schedule: (items: typeof shown) => shown.push(...items) },
        });
        handlers.get(event)!(resolve, reject, args);
      }),
  };
}

test('the Android background runner reads nudges with its own token', async ({ page }) => {
  await signUp(page);
  const url = `${API_URL}/api/assistant/nudge/`;
  const response = await page.request.post(`${API_URL}/api/assistant/nudge-tokens/`, {
    headers: { 'X-Session-Token': await sessionToken(page) },
  });
  const { token } = await response.json();
  const status = async () =>
    (await page.request.get(url, { headers: { 'X-Nudge-Token': token } })).status();

  let nudge: object | null = null;
  const device = runner(async (input, init) => {
    const answer = await fetch(input, init);
    if (!nudge || init?.method === 'DELETE') return answer;
    return Response.json({ nudge });
  });
  await device.dispatch('check'); // not started
  await device.dispatch('start', { url, token });
  await device.dispatch('check');
  expect(device.shown).toEqual([]);

  nudge = { id: 7, title: 'Your assistant', body: 'Frost!' };
  await device.dispatch('check');
  await device.dispatch('check');
  expect(device.shown).toHaveLength(1);
  expect(device.shown[0]).toMatchObject({ title: 'Your assistant', body: 'Frost!' });

  expect(await status()).toBe(200);
  await device.dispatch('stop');
  expect(await status()).toBe(403);
  expect([...device.stored.keys()]).toEqual(['shown']);
});

test('the hour of the review and the town are saved in the settings', async ({ page }) => {
  // The real one would be asked at Open-Meteo.
  await page.route('**/api/assistant/places/?q=Berlin', (route) =>
    route.fulfill({
      json: [
        { name: 'Berlin, Germany', latitude: 52.5, longitude: 13.4 },
        { name: 'Berlin, New Hampshire, United States', latitude: 44.5, longitude: -71.2 },
      ],
      headers: { 'Access-Control-Allow-Origin': 'http://localhost:4200' },
    }),
  );
  await signUp(page);
  await navigate(page, 'Settings');
  const section = page.locator('app-assistant-settings');
  await expect(section.locator('.review-hour')).toHaveCount(0);
  await section.locator('ion-toggle').first().click();
  await page.locator('ion-alert').getByRole('button', { name: 'Agree' }).click();
  await section.locator('.review-hour').click();
  await page.getByRole('radio', { name: '08:00' }).click();
  await expect(page.locator('ion-popover')).toHaveCount(0);

  await section.getByRole('button', { name: 'Choose' }).click();
  await page.locator('ion-alert textarea').fill('Berlin');
  await page.locator('ion-alert').getByRole('button', { name: 'Save' }).click();
  await section.getByRole('button', { name: 'Berlin, Germany' }).click();
  await expect(section.locator('.home')).toContainText('Berlin, Germany');
  await expect(section.locator('.place')).toHaveCount(0);

  const headers = { 'X-Session-Token': await sessionToken(page) };
  const response = await page.request.get(`${API_URL}/api/assistant/settings/`, { headers });
  expect(await response.json()).toMatchObject({
    review_hour: 8,
    home: { name: 'Berlin, Germany', latitude: 52.5, longitude: 13.4 },
  });
});
