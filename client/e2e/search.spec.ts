import { expect, Page, test } from '@playwright/test';

import { API_URL, navigate, sessionToken, signUp } from './helpers';

/** Creates items through the API (as another device would). */
async function createItems(page: Page) {
  const headers = { 'X-Session-Token': await sessionToken(page) };
  const categories = await (
    await page.request.get(`${API_URL}/api/categories/`, { headers })
  ).json();
  const work = categories.results.find((c: { name: string }) => c.name === 'Work').id;
  const post = (path: string, data: object) =>
    page.request.post(`${API_URL}/api/${path}/`, { headers, data });
  const start = new Date(Date.now() + 24 * 3_600_000);
  await post('events', {
    name: 'Milk delivery',
    category: work,
    start_date: start.toISOString(),
    end_date: new Date(start.getTime() + 3_600_000).toISOString(),
  });
  await post('notes', { name: 'Shopping', category: work, text: 'Eggs, MILK and <b>bread</b>' });
  await post('tasks', { name: 'Buy milk', category: work });
  await post('notes', { name: 'Unrelated', category: work, text: 'nothing to see' });
}

const results = (page: Page) => page.locator('app-search');
const group = (page: Page, name: string) => results(page).getByRole('list', { name, exact: true });

test.beforeEach(async ({ page }) => {
  await signUp(page);
  await createItems(page);
});

test('search: results grouped by type with the matches marked', async ({ page }) => {
  await page.locator('app-home').getByRole('link', { name: 'Search' }).click();
  await expect(page).toHaveURL(/\/search/);
  const input = page.locator('app-search ion-searchbar input');
  await input.fill('m');
  await expect(results(page)).toContainText('Type at least 2 characters');

  await input.fill('milk');
  await expect(group(page, 'Events')).toContainText('Milk delivery');
  await expect(group(page, 'Notes')).toContainText('Shopping');
  await expect(group(page, 'Tasks')).toContainText('Buy milk');
  await expect(results(page)).not.toContainText('Unrelated');
  await expect(results(page).locator('.local-notice')).toHaveCount(0);

  // Matches are marked; item text is shown as text, never as HTML.
  const note = group(page, 'Notes').locator('ion-item', { hasText: 'Shopping' });
  await expect(note.locator('mark')).toHaveText('MILK');
  await expect(note).toContainText('<b>bread</b>');
  await expect(note.locator('b')).toHaveCount(0);
  await expect(group(page, 'Tasks').locator('mark')).toHaveText('milk');

  await note.click();
  await expect(page).toHaveURL(/notes\/\d+$/);
  await expect(
    page.getByRole('main').getByRole('heading', { name: 'Shopping', level: 1 }),
  ).toBeVisible();
});

test('search: with the server down, the data on the device is searched', async ({ page }) => {
  // Opening the lists stores the items on the device.
  await page.goto('/notes');
  await expect(page.locator('app-note-list app-swipe-item', { hasText: 'Shopping' })).toBeVisible();
  await page.goto('/tasks');
  await expect(page.locator('app-task-list app-swipe-item', { hasText: 'Buy milk' })).toBeVisible();
  await page.waitForLoadState('networkidle');

  await page.route('**/api/**', (route) => route.fulfill({ status: 503, body: 'down' }));
  await navigate(page, 'Search');
  await page.locator('app-search ion-searchbar input').fill('milk');

  await expect(results(page).locator('.local-notice')).toContainText('On this device');
  await expect(group(page, 'Notes')).toContainText('Shopping');
  await expect(group(page, 'Tasks')).toContainText('Buy milk');
  await expect(group(page, 'Notes').locator('mark')).toHaveText('MILK');

  await group(page, 'Tasks').locator('ion-item', { hasText: 'Buy milk' }).click();
  await expect(
    page.getByRole('main').getByRole('heading', { name: 'Buy milk', level: 1 }),
  ).toBeVisible();
  await page.unrouteAll();
});
