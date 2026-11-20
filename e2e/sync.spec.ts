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

test('same-field conflicts are resolved on the Sync page', async ({ page }) => {
  const other = await otherDevice(page);
  const created = await other.post('notes', {
    name: 'Packing',
    category: other.category,
    text: 'socks',
  });
  await page.goto(`/notes/${created.id}/edit`);
  await expect(page.getByLabel('Name').first()).toHaveValue('Packing');

  // Both devices change the text.
  await other.patch(`notes/${created.id}`, { text: 'socks, hat' });
  await page.locator('ion-textarea[formcontrolname="text"] textarea').fill('socks, scarf');
  await page.getByRole('button', { name: 'Save' }).click();

  await expect(
    page.locator('ion-toast', { hasText: 'conflicts with edits made elsewhere' }),
  ).toBeVisible();
  const main = page.getByRole('main');
  await expect(main.locator('app-sync-marker-note')).toContainText('Changed elsewhere too');
  await main.locator('app-sync-marker-note').getByRole('link', { name: 'Resolve' }).click();

  const card = page.locator('app-sync ion-card.conflict');
  await expect(card).toContainText('Packing');
  await expect(card).toContainText('socks, scarf');
  await expect(card).toContainText('socks, hat');
  await card.locator('ion-radio[value="mine"]').click();
  await card.getByRole('button', { name: 'Apply' }).click();
  await expect(page.locator('ion-toast', { hasText: 'Resolved' })).toBeVisible();
  await expect(card).toHaveCount(0);

  await expect.poll(async () => (await other.get(`notes/${created.id}`)).text).toBe('socks, scarf');
});

test('a waiting change can be discarded on the Sync page', async ({ page }) => {
  const other = await otherDevice(page);
  const created = await other.post('notes', { name: 'Draft', category: other.category, text: 'x' });
  await page.goto(`/notes/${created.id}/edit`);
  await expect(page.getByLabel('Name').first()).toHaveValue('Draft');
  await page.goto('/sync');
  await page.goto(`/notes/${created.id}/edit`);
  await page.waitForLoadState('networkidle');

  await page.route('**/api/**', (route) => route.fulfill({ status: 503, body: 'down' }));
  await fill(page, 'Name', 'Renamed while the server was down');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(
    page.getByRole('main').getByRole('heading', { name: 'Renamed while the server was down' }),
  ).toBeVisible();

  await navigate(page, 'Sync');
  const item = page.locator('app-sync ion-item.pending');
  await expect(item).toContainText('Renamed while the server was down');
  await item.getByRole('button', { name: 'Discard' }).click();
  await page.locator('ion-alert').getByRole('button', { name: 'Discard' }).click();
  await expect(page.locator('app-sync')).toContainText('Nothing is waiting to be sent');

  await page.unrouteAll();
  await page.goto(`/notes/${created.id}`);
  await expect(page.getByRole('main').getByRole('heading', { name: 'Draft' })).toBeVisible();
  expect((await other.get(`notes/${created.id}`)).name).toBe('Draft');
});

test('a second tab shows changes made in the first one', async ({ page, context }) => {
  const second = await context.newPage();
  await second.goto('/notes');
  const list = second.locator('app-note-list');
  await expect(list.locator('app-empty-state')).toBeVisible();

  await page.goto('/notes/new');
  await fill(page, 'Name', 'Written in tab one');
  await page.locator('ion-select[formcontrolname="category"]').click();
  await page.getByRole('radio', { name: 'Work' }).click();
  await page.locator('ion-textarea[formcontrolname="text"] textarea').fill('hello');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(
    page.getByRole('main').getByRole('heading', { name: 'Written in tab one' }),
  ).toBeVisible();

  await expect(list.locator('app-swipe-item', { hasText: 'Written in tab one' })).toBeVisible();
});
