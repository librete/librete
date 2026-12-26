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

/** The button of a confirmation dialog. */
const confirm = (page: Page, name: string) =>
  page.locator('ion-alert').getByRole('button', { name }).click();

/** Creates a category with a task and a note for `page`'s user; returns its id. */
async function createAllotment(page: Page): Promise<number> {
  const server = await api(page);
  const { id } = await server.post('categories', { name: 'Allotment' });
  await server.post('tasks', { name: 'Buy milk', category: id });
  await server.post('events', {
    name: 'Barbecue',
    category: id,
    start_date: '2035-05-01T10:00:00Z',
    end_date: '2035-05-01T11:00:00Z',
  });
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

  // Ben doesn't want its reminders; that is kept, and only Ben's choice.
  await other.page.goto(`/categories/${id}`);
  const reminders = other.page.getByRole('switch', { name: 'Remind me about this category' });
  await expect(reminders).toBeChecked();
  await other.page.locator('app-people ion-toggle').click();
  await expect
    .poll(async () => (await (await api(other.page)).get(`categories/${id}`)).muted)
    .toBe(true);
  await other.page.reload();
  await expect(reminders).not.toBeChecked();
  expect((await (await api(page)).get(`categories/${id}`)).muted).toBe(false);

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

  // Nothing that would change a task or an event is offered.
  const server = await api(other.page);
  const [task] = (await server.get('tasks')).results;
  await other.page.goto('/tasks');
  await expect(other.page.getByRole('checkbox', { name: /Buy milk/ })).toBeDisabled();
  await other.page.goto(`/tasks/${task.id}`);
  await expect(other.page.locator('app-task-detail h1')).toHaveText('Buy milk');
  await expect(other.page.locator('app-task-detail ion-checkbox').first()).toHaveClass(
    /checkbox-disabled/,
  );
  const [event] = (await server.get('events')).results;
  const changes = (tag: string) =>
    other.page
      .locator(tag)
      .locator('a[href$="/edit"], a[href*="/new"], ion-button[color="danger"], ion-item-options');
  await expect(changes('app-task-detail')).toHaveCount(0);
  await other.page.goto(`/events/${event.id}`);
  await expect(other.page.locator('app-event-detail h1')).toHaveText('Barbecue');
  await expect(changes('app-event-detail')).toHaveCount(0);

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

test('invitations can be refused, withdrawn and declined', async ({ page, browser }) => {
  await signUp(page, 'Ann');
  const id = await createAllotment(page);
  const other = await someoneElse(browser, 'Ben');
  const people = page.locator('app-people');

  await people.getByLabel('Email or username').fill('nobody.has.this.name');
  await people.getByRole('button', { name: 'Invite' }).click();
  await expect(people.locator('app-form-error').first()).not.toBeEmpty();
  await expect(people.locator('.share')).toHaveCount(0);

  // Withdrawn while Ben is looking at it: answering fails and it goes away.
  await invite(page, other.email, 'Can edit');
  await other.page.goto('/home');
  const card = other.page.locator('app-home app-invitations-card ion-card');
  await expect(card).toBeVisible();
  await people.locator('.share').getByRole('button', { name: 'Remove' }).click();
  await confirm(page, 'Remove');
  await expect(people.locator('.share')).toHaveCount(0);
  await card.getByRole('button', { name: 'Accept' }).click();
  await expect(card).toHaveCount(0);

  await invite(page, other.email, 'Can edit');
  await bringToForeground(other.page);
  await card.getByRole('button', { name: 'Decline' }).click();
  await expect(card).toHaveCount(0);
  await page.goto(`/categories/${id}`);
  await expect(people).toContainText('Only you can see this category.');
  expect(
    (await (await api(other.page)).get('categories')).results.map((c: { id: number }) => c.id),
  ).not.toContain(id);
  await other.close();
});

test('an edit made offline survives losing access meanwhile', async ({ page, browser }) => {
  await signUp(page, 'Ann');
  await createAllotment(page);
  const other = await someoneElse(browser, 'Ben');
  await invite(page, other.email, 'Can edit');
  await accept(other.page);
  const server = await api(other.page);
  const [note] = (await server.get('notes')).results;
  await other.page.goto(`/notes/${note.id}/edit`);
  await expect(other.page.getByLabel('Name').first()).toHaveValue('Door code');

  await other.page.route('**/api/**', (route) => route.fulfill({ status: 503, body: 'down' }));
  await fill(other.page, 'Name', 'New door code');
  await other.page.getByRole('button', { name: 'Save' }).click();
  await expect(other.page.locator('app-note-detail h1')).toHaveText('New door code');

  await page.reload();
  await page.locator('app-people .share').getByRole('button', { name: 'Remove' }).click();
  await confirm(page, 'Remove');
  await expect(page.locator('app-people .share')).toHaveCount(0);

  await other.page.unrouteAll();
  await navigate(other.page, 'Sync');
  await other.page.getByRole('button', { name: 'Sync now' }).click();
  const conflict = other.page.locator('app-sync ion-card.conflict');
  await expect(conflict).toContainText('no longer shared with you');
  // The button is disabled until the sync has taken the category and the note away.
  await conflict.getByRole('button', { name: 'Restore' }).click();
  await expect(conflict).toHaveCount(0);

  await expect
    .poll(async () => (await server.get('notes')).results.map((n: { name: string }) => n.name))
    .toEqual(['New door code']);
  expect((await server.get('notes')).results[0].category).not.toBe(note.category);
  // Ann's note is as it was.
  expect((await (await api(page)).get(`notes/${note.id}`)).name).toBe('Door code');
  await other.close();
});
