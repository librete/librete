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

test('quick add an event and a task that repeat every year on a date', async ({ page }) => {
  const client = await api(page);
  const isDay = (value: string, month: number, day: number) => {
    const date = new Date(value);
    return date.getMonth() === month - 1 && date.getDate() === day;
  };

  const home = quickAdd(page);
  await home.input.fill('Send cards every year on December 15');
  await expect(home.preview.locator('ion-chip', { hasText: 'Every year' })).toBeVisible();
  await home.input.press('Enter');
  await expect.poll(async () => (await client.get('events')).results.length).toBe(1);
  const [event] = (await client.get('events')).results;
  expect(event).toMatchObject({ name: 'Send cards', recurrence: 'FREQ=YEARLY' });
  expect(isDay(event.start_date, 12, 15)).toBe(true);

  await navigate(page, 'Tasks');
  const tasks = quickAdd(page, 'app-task-list');
  await tasks.input.fill('Buy gifts 25.12 every year');
  await expect(tasks.preview.locator('ion-chip', { hasText: 'Every year' })).toBeVisible();
  await tasks.input.press('Enter');
  await expect.poll(async () => (await client.get('tasks')).results.length).toBe(1);
  const [task] = (await client.get('tasks')).results;
  expect(task).toMatchObject({ name: 'Buy gifts', repeat: 'FREQ=YEARLY' });
  expect(isDay(task.start_date, 12, 25)).toBe(true);
});

test('removing the date puts its words back into the name', async ({ page }) => {
  const quick = quickAdd(page);
  await quick.input.fill('Gift every year on 25.12');
  await expect(quick.preview.locator('.title')).toHaveText('Gift');
  await quick.preview.locator('ion-chip').first().click();
  await quick.preview.locator('ion-button', { hasText: 'Remove date' }).click();
  await expect(quick.preview.locator('.title')).toHaveText('Gift every year on 25.12');
  await expect(quick.preview.locator('ion-chip.repeat')).toHaveCount(0);

  await quick.preview.locator('ion-button', { hasText: 'Use the date in the text' }).click();
  await expect(quick.preview.locator('.title')).toHaveText('Gift');
  await quick.preview.locator('ion-button', { hasText: 'Remove date' }).click();
  await quick.add.click();

  const client = await api(page);
  await expect.poll(async () => (await client.get('tasks')).results.length).toBe(1);
  const [task] = (await client.get('tasks')).results;
  expect(task).toMatchObject({
    name: 'Gift every year on 25.12',
    start_date: null,
    end_date: null,
    repeat: null,
  });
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

test('quick add a yearly task in Bulgarian', async ({ page }) => {
  const client = await api(page);
  await navigate(page, 'Settings');
  await page.locator('ion-segment-button', { hasText: 'Български' }).click();
  await expect(page.locator('ion-title', { hasText: 'Настройки' }).first()).toBeVisible();

  await navigate(page, 'Задачи');
  const quick = quickAdd(page, 'app-task-list');
  await quick.input.fill('Подарък всеки декември 15');
  await expect(quick.preview.locator('ion-chip', { hasText: 'Всяка година' })).toBeVisible();
  await quick.input.press('Enter');
  await expect.poll(async () => (await client.get('tasks')).results.length).toBe(1);
  const [task] = (await client.get('tasks')).results;
  expect(task).toMatchObject({ name: 'Подарък', repeat: 'FREQ=YEARLY' });
  const start = new Date(task.start_date);
  expect([start.getMonth(), start.getDate()]).toEqual([11, 15]);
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
