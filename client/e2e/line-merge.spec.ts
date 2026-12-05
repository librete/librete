import { expect, Page, test } from '@playwright/test';

import { API_URL, sessionToken, signUp } from './helpers';

/** Another device: the API used directly. */
async function otherDevice(page: Page) {
  const headers = { 'X-Session-Token': await sessionToken(page) };
  const categories = await (
    await page.request.get(`${API_URL}/api/categories/`, { headers })
  ).json();
  return {
    category: categories.results[0].id as number,
    post: (path: string, data: object) =>
      page.request.post(`${API_URL}/api/${path}/`, { headers, data }).then((r) => r.json()),
    patch: (path: string, data: object) =>
      page.request.patch(`${API_URL}/api/${path}/`, { headers, data }).then((r) => r.json()),
    get: (path: string) =>
      page.request.get(`${API_URL}/api/${path}/`, { headers }).then((r) => r.json()),
  };
}

test.beforeEach(async ({ page }) => {
  await signUp(page);
});

test('edits of different lines of a note on two devices are merged', async ({ page }) => {
  const other = await otherDevice(page);
  const note = await other.post('notes', {
    name: 'Shopping',
    category: other.category,
    text: 'milk\neggs\nbread\nbutter',
  });
  await page.goto(`/notes/${note.id}/edit`);
  await expect(page.getByLabel('Name').first()).toHaveValue('Shopping');

  // Meanwhile the other device changes the first line.
  await other.patch(`notes/${note.id}`, { text: 'oat milk\neggs\nbread\nbutter' });

  // This device changes the last line of the text it still shows.
  await page
    .locator('ion-textarea[formcontrolname="text"] textarea')
    .fill('milk\neggs\nbread\nhoney');
  await page.getByRole('button', { name: 'Save' }).click();

  await expect
    .poll(async () => (await other.get(`notes/${note.id}`)).text)
    .toBe('oat milk\neggs\nbread\nhoney');
  await expect(page.locator('ion-toast', { hasText: 'conflicts' })).toHaveCount(0);
  await page.goto(`/notes/${note.id}`);
  await expect(page.getByRole('main').locator('app-markdown')).toContainText('oat milk');
  await expect(page.getByRole('main').locator('app-markdown')).toContainText('honey');
});
