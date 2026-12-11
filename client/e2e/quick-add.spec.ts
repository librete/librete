import { expect, Page, test } from '@playwright/test';

import { API_URL, navigate, sessionToken, signUp } from './helpers';

/** The API as another client sees it. */
async function api(page: Page) {
  const headers = { 'X-Session-Token': await sessionToken(page) };
  return {
    get: (path: string) =>
      page.request.get(`${API_URL}/api/${path}/`, { headers }).then((r) => r.json()),
    post: (path: string, data: object) =>
      page.request.post(`${API_URL}/api/${path}/`, { headers, data }).then((r) => r.json()),
  };
}

/** The quick add field of a page (`app-home`, `app-task-list`, ...). */
function quickAdd(page: Page, host = 'app-home') {
  const root = page.locator(`${host} app-quick-add`);
  return {
    root,
    input: root.locator('ion-input.quick-add-input input'),
    preview: root.locator('.preview'),
    add: root.locator('.preview .actions ion-button').last(),
  };
}

/** Tomorrow at `hour`:00 on this machine (the browser uses the same time zone). */
function tomorrowAt(hour: number): number {
  const date = new Date();
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1, hour).getTime();
}

test.beforeEach(async ({ page }) => {
  await signUp(page);
});

test('quick add an event in English', async ({ page }) => {
  const quick = quickAdd(page);
  await quick.input.fill('Dentist tomorrow 15:00 @NDK #personal');
  await expect(quick.preview).toContainText('Dentist');
  await expect(quick.preview.locator('ion-segment-button.segment-button-checked')).toHaveText(
    'Event',
  );
  await expect(quick.preview.locator('ion-chip', { hasText: 'NDK' })).toBeVisible();
  await expect(quick.preview.locator('ion-chip', { hasText: 'Personal' })).toBeVisible();
  await quick.add.click();
  await expect(page.locator('ion-toast', { hasText: 'Saved' })).toBeVisible();
  await expect(quick.input).toHaveValue('');

  await expect(page.locator('ion-card', { hasText: 'Upcoming events' })).toContainText('Dentist');
  const client = await api(page);
  const categories = await client.get('categories');
  const personal = categories.results.find((c: { name: string }) => c.name === 'Personal');
  const [event] = (await client.get('events')).results;
  expect(event).toMatchObject({ name: 'Dentist', location: 'NDK', category: personal.id });
  expect(new Date(event.start_date).getTime()).toBe(tomorrowAt(15));
  expect(new Date(event.end_date).getTime()).toBe(tomorrowAt(16));
});

test('quick add a task with a priority on the tasks list', async ({ page }) => {
  await navigate(page, 'Tasks');
  const quick = quickAdd(page, 'app-task-list');
  await quick.input.fill('Buy paint by Friday !high');
  await expect(quick.preview.locator('ion-chip', { hasText: 'High' })).toBeVisible();
  await expect(quick.preview.locator('ion-chip', { hasText: /^Due / })).toBeVisible();
  await quick.input.press('Enter');

  const item = page.locator('app-task-list app-swipe-item', { hasText: 'Buy paint' });
  await expect(item).toBeVisible();
  await expect(item.locator('ion-badge')).toHaveText('High');
  await expect
    .poll(async () => (await (await api(page)).get('tasks')).results[0]?.priority)
    .toBe('high');
});

test('quick add a repeating task', async ({ page }) => {
  await navigate(page, 'Tasks');
  const quick = quickAdd(page, 'app-task-list');
  await quick.input.fill('Water plants every Thursday');
  await expect(quick.preview.locator('ion-chip', { hasText: 'Every week on Thu' })).toBeVisible();
  await quick.input.press('Enter');

  await expect(
    page.locator('app-task-list app-swipe-item', { hasText: 'Water plants' }),
  ).toBeVisible();
  await expect
    .poll(async () => (await (await api(page)).get('tasks')).results[0]?.repeat)
    .toBe('FREQ=WEEKLY;BYDAY=TH');
});

test('quick add a note and switch the type in the preview', async ({ page }) => {
  const quick = quickAdd(page);
  await quick.input.fill('Note: books to read #work');
  await expect(quick.preview.locator('ion-segment-button.segment-button-checked')).toHaveText(
    'Note',
  );
  await quick.add.click();
  await expect(page.locator('ion-toast', { hasText: 'Saved' })).toBeVisible();

  // A line that looks like a task can be saved as an event instead.
  await quick.input.fill('Call the plumber');
  await expect(quick.preview.locator('ion-segment-button.segment-button-checked')).toHaveText(
    'Task',
  );
  await quick.preview.locator('ion-segment-button', { hasText: 'Event' }).click();
  await expect(quick.preview.locator('ion-segment-button.segment-button-checked')).toHaveText(
    'Event',
  );
  await quick.add.click();

  await navigate(page, 'Notes');
  await expect(
    page.locator('app-note-list app-swipe-item', { hasText: 'books to read' }),
  ).toBeVisible();
  const client = await api(page);
  await expect
    .poll(async () => (await client.get('events')).results.map((e: { name: string }) => e.name))
    .toEqual(['Call the plumber']);
});

test('quick add an event in Bulgarian', async ({ page }) => {
  const client = await api(page);
  const personal = await client.post('categories', { name: 'Лични', description: '' });
  await navigate(page, 'Settings');
  await page.locator('ion-segment-button', { hasText: 'Български' }).click();
  await expect(page.locator('ion-title', { hasText: 'Настройки' }).first()).toBeVisible();

  await navigate(page, 'Начало');
  const quick = quickAdd(page);
  await quick.input.fill('Зъболекар утре в 15 @НДК #лични');
  await expect(quick.preview).toContainText('Зъболекар');
  await expect(quick.preview.locator('ion-chip', { hasText: 'НДК' })).toBeVisible();
  await expect(quick.preview.locator('ion-chip', { hasText: 'Лични' })).toBeVisible();
  await quick.add.click();

  await expect.poll(async () => (await client.get('events')).results.length).toBe(1);
  const [event] = (await client.get('events')).results;
  expect(event).toMatchObject({ name: 'Зъболекар', location: 'НДК', category: personal.id });
  expect(new Date(event.start_date).getTime()).toBe(tomorrowAt(15));
});

test('the Quick add shortcut focuses the field', async ({ page }) => {
  await page.goto('/home?quick=1');
  await expect(quickAdd(page).input).toBeFocused();
});
