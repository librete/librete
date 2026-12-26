import { expect, test } from '@playwright/test';

import { API_URL, navigate, sessionToken, signUp } from './helpers';

test('calendar subscription: create the address, include tasks, turn it off', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await signUp(page);
  const headers = { 'X-Session-Token': await sessionToken(page) };
  const { results } = await (
    await page.request.get(`${API_URL}/api/categories/`, { headers })
  ).json();
  const response = await page.request.post(`${API_URL}/api/tasks/`, {
    headers,
    data: {
      name: 'Renew passport',
      category: results[0].id,
      end_date: '2030-05-02T09:00:00Z',
      description: '',
    },
  });
  expect(response.status()).toBe(201);

  await navigate(page, 'Settings');
  const feed = page.locator('app-calendar-feed');
  await feed.getByRole('button', { name: 'Create a private address' }).click();
  await feed.getByRole('button', { name: 'Copy' }).click();
  await expect(page.getByText('Address copied')).toBeVisible();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  await expect(feed.locator('input[readonly]')).toHaveValue(url);

  const calendar = async () => (await page.request.get(url)).text();
  expect(await calendar()).toContain('BEGIN:VCALENDAR');
  expect(await calendar()).not.toContain('Renew passport');
  await feed.locator('ion-toggle').click();
  await expect.poll(calendar).toContain('Renew passport');

  await feed.getByRole('button', { name: 'Turn off' }).click();
  await page.locator('ion-alert').getByRole('button', { name: 'Turn off' }).click();
  await expect(feed.getByRole('button', { name: 'Create a private address' })).toBeVisible();
  expect((await page.request.get(url)).status()).toBe(404);
});
