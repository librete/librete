import { Browser, expect, Page, test } from '@playwright/test';

import { API_URL, fill, navigate, sessionToken, signUp } from './helpers';

/** A second person with their own device. */
async function someoneElse(browser: Browser, firstName: string) {
  const context = await browser.newContext({ baseURL: 'http://localhost:4200', locale: 'en-GB' });
  const page = await context.newPage();
  return { page, email: await signUp(page, firstName), close: () => context.close() };
}

async function api(page: Page) {
  const headers = { 'X-Session-Token': await sessionToken(page) };
  return {
    get: (path: string) =>
      page.request.get(`${API_URL}/api/${path}/`, { headers }).then((r) => r.json()),
    post: (path: string, data: object) =>
      page.request.post(`${API_URL}/api/${path}/`, { headers, data }).then((r) => r.json()),
  };
}

/** The app syncs when it comes back to the foreground. */
async function bringToForeground(page: Page) {
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}

/** Creates a category with a task and a note for `page`'s user; returns its id. */
async function createAllotment(page: Page): Promise<number> {
  const server = await api(page);
  const { id } = await server.post('categories', { name: 'Allotment' });
  await server.post('tasks', { name: 'Buy milk', category: id });
  await server.post('notes', { name: 'Door code', category: id, text: '- [ ] change it' });
  await page.goto(`/categories/${id}`);
  await expect(page.locator('app-people')).toContainText('Only you can see this category.');
  await expect(
    page.locator('app-category-detail').getByRole('link', { name: 'Edit' }),
  ).toBeVisible();
  return id;
}

async function invite(page: Page, recipient: string, role: 'Can view' | 'Can edit') {
  const form = page.locator('app-people form');
  await form.getByLabel('Email or username').fill(recipient);
  if (role === 'Can view') {
    await form.locator('ion-select').click();
    await page.locator('ion-popover').getByRole('radio', { name: role }).click();
    await expect(page.locator('ion-popover')).toHaveCount(0);
  }
  await form.getByRole('button', { name: 'Invite' }).click();
  await expect(page.locator('ion-toast', { hasText: 'Invitation sent' })).toBeVisible();
  await expect(page.locator('app-people .share')).toContainText('accepted yet');
}

async function accept(page: Page) {
  await page.goto('/home');
  const card = page.locator('app-home app-invitations-card');
  await expect(card).toContainText('Invitation to “Allotment”');
  await card.getByRole('button', { name: 'Accept' }).click();
  await expect(card.locator('ion-card')).toHaveCount(0);
}

// Two sign-ups per test.
test.describe.configure({ timeout: 90_000 });

test('two people work in a category shared by email', async ({ page, browser }) => {
  await signUp(page, 'Ann');
  const id = await createAllotment(page);
  const other = await someoneElse(browser, 'Ben');
  await invite(page, other.email, 'Can edit');
  await accept(other.page);

  // Ben sees the category, whose it is, and finishes its task.
  await other.page.goto(`/categories/${id}`);
  const detail = other.page.locator('app-category-detail');
  await expect(detail).toContainText('Shared by Ann.');
  await expect(detail.getByRole('link', { name: 'Edit' })).toHaveCount(0);
  await navigate(other.page, 'Tasks');
  await other.page.getByRole('checkbox', { name: /Buy milk/ }).click();
  await expect(other.page.locator('ion-toast', { hasText: 'Buy milk' })).toBeVisible();

  // It is finished for Ann too.
  await expect
    .poll(async () => (await (await api(page)).get('tasks')).results[0].status)
    .toBe('finished');
  await bringToForeground(page);
  await expect(
    page.locator('app-category-detail ion-item', { hasText: 'Buy milk' }).locator('ion-icon'),
  ).toHaveAttribute('name', 'checkmark-circle');

  // Ben leaves: the category and its items disappear from Ben's device, not from Ann's.
  await other.page.goto(`/categories/${id}`);
  await other.page.getByRole('button', { name: 'Leave' }).click();
  await other.page.locator('ion-alert').getByRole('button', { name: 'Leave' }).click();
  await expect(other.page).toHaveURL(/\/categories$/);
  const list = other.page.locator('app-category-list');
  await expect(list.locator('app-swipe-item').first()).toBeVisible();
  await expect(list.locator('app-swipe-item', { hasText: 'Allotment' })).toHaveCount(0);
  expect((await (await api(page)).get(`categories/${id}`)).tasks_count).toBe(1);
  await other.close();
});

test('someone invited by username can only view until the owner allows more', async ({
  page,
  browser,
}) => {
  await signUp(page, 'Ann');
  const id = await createAllotment(page);
  const other = await someoneElse(browser, 'Ben');
  const username = `ben${Date.now()}`;
  await navigate(other.page, 'Settings');
  await fill(other.page, 'Username', username);
  await other.page.locator('app-settings form').first().getByRole('button').click();
  await expect(other.page.locator('ion-toast', { hasText: 'Saved' })).toBeVisible();

  await invite(page, username, 'Can view');
  await accept(other.page);

  const { results } = await (await api(other.page)).get('notes');
  await other.page.goto(`/notes/${results[0].id}`);
  const note = other.page.locator('app-note-detail');
  await expect(note.locator('h1')).toHaveText('Door code');
  await expect(note.locator('app-markdown input[type=checkbox]')).toBeDisabled();
  await expect(note.getByRole('link', { name: 'Edit' })).toHaveCount(0);
  await expect(note.getByRole('button', { name: 'Delete' })).toHaveCount(0);

  await bringToForeground(page);
  await page.reload();
  const share = page.locator('app-people .share');
  await expect(share).not.toContainText('accepted yet');
  await share.locator('ion-select').click();
  await page.locator('ion-popover').getByRole('radio', { name: 'Can edit' }).click();
  await expect
    .poll(async () => (await (await api(other.page)).get(`categories/${id}`)).role)
    .toBe('editor');
  await bringToForeground(other.page);
  await expect(note.getByRole('link', { name: 'Edit' })).toBeVisible();

  // Removing access takes the category away.
  await share.getByRole('button', { name: 'Remove' }).click();
  await page.locator('ion-alert').getByRole('button', { name: 'Remove' }).click();
  await expect(share).toHaveCount(0);
  await bringToForeground(other.page);
  await expect(note.locator('h1')).toHaveCount(0);
  await other.close();
});
