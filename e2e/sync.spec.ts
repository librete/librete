import { expect, Page, test } from '@playwright/test';

import { API_URL, fill, navigate, sessionToken, signUp } from './helpers';

/** What another device does: talk to the API directly (not through this app). */
async function otherDevice(page: Page) {
  const headers = { 'X-Session-Token': await sessionToken(page) };
  const categories = await (
    await page.request.get(`${API_URL}/api/categories/`, { headers })
  ).json();
  return {
    headers,
    category: categories.results[0].id as number,
    post: (path: string, data: object) =>
      page.request.post(`${API_URL}/api/${path}/`, { headers, data }).then((r) => r.json()),
    patch: (path: string, data: object) =>
      page.request.patch(`${API_URL}/api/${path}/`, { headers, data }).then((r) => r.json()),
    delete: (path: string) => page.request.delete(`${API_URL}/api/${path}/`, { headers }),
    get: (path: string) =>
      page.request.get(`${API_URL}/api/${path}/`, { headers }).then((r) => r.json()),
  };
}

/** The app syncs when it comes back to the foreground. */
async function bringToForeground(page: Page) {
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}

test.beforeEach(async ({ page }) => {
  await signUp(page);
});

test('changes made on another device arrive', async ({ page }) => {
  const other = await otherDevice(page);
  await navigate(page, 'Notes');
  const list = page.locator('app-note-list');
  await expect(list.locator('app-empty-state')).toBeVisible();

  const created = await other.post('notes', {
    name: 'Written on the phone',
    category: other.category,
    text: 'hello',
  });
  await bringToForeground(page);
  await expect(list.locator('app-swipe-item', { hasText: 'Written on the phone' })).toBeVisible();

  await other.delete(`notes/${created.id}`);
  await bringToForeground(page);
  await expect(list.locator('app-swipe-item', { hasText: 'Written on the phone' })).toHaveCount(0);
});

test('edits of different fields on two devices are merged', async ({ page }) => {
  const other = await otherDevice(page);
  const created = await other.post('notes', {
    name: 'Shopping',
    category: other.category,
    text: 'milk',
  });
  await page.goto(`/notes/${created.id}/edit`);
  await expect(page.getByLabel('Name').first()).toHaveValue('Shopping');

  // Meanwhile the other device renames the note.
  await other.patch(`notes/${created.id}`, { name: 'Groceries' });

  // This device changes the text (and still shows the old name in the form).
  await page.locator('ion-textarea[formcontrolname="text"] textarea').fill('milk, eggs');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('main').locator('.description')).toContainText('milk, eggs');

  await expect
    .poll(async () => {
      const note = await other.get(`notes/${created.id}`);
      return [note.name, note.text];
    })
    .toEqual(['Groceries', 'milk, eggs']);
});
