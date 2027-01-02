import { expect, test } from '@playwright/test';

import { API_URL, fill, navigate, sessionToken, signUp } from './helpers';

test.beforeEach(async ({ page }) => {
  await signUp(page);
});

test('new users get default categories', async ({ page }) => {
  await navigate(page, 'Categories');
  const main = page.getByRole('main'); // the side menu has a "Home" too
  for (const name of ['Personal', 'Work', 'Home']) {
    await expect(main.locator('ion-item', { hasText: name })).toBeVisible();
  }
});

test('create an event and see it on the home page', async ({ page }) => {
  await navigate(page, 'Events');
  await page.locator('ion-fab-button').click();
  await expect(page).toHaveURL(/events\/new/);

  await fill(page, 'Name', 'Team dinner');
  await page.locator('ion-select[formcontrolname="category"]').click();
  await page.getByRole('radio', { name: 'Work' }).click();
  await fill(page, 'Location', 'Sofia');
  await page.getByRole('button', { name: 'Save' }).click();

  await expect(page).toHaveURL(/events\/\d+$/);
  await expect(page.getByRole('heading', { name: 'Team dinner' })).toBeVisible();
  await expect(page.getByText('Sofia')).toBeVisible();

  await navigate(page, 'Home');
  await expect(page.locator('ion-card', { hasText: 'Upcoming events' })).toContainText(
    'Team dinner',
  );
});

test('event end before start is rejected', async ({ page }) => {
  await page.goto('/events/new');
  await fill(page, 'Name', 'Backwards');
  await page.locator('ion-input[formcontrolname="start_date"] input').fill('2030-05-01T18:00');
  await page.locator('ion-input[formcontrolname="end_date"] input').fill('2030-05-01T17:00');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('The end cannot be before the start.')).toBeVisible();
  await expect(page).toHaveURL(/events\/new/);
});

test('tasks: create, add a subtask, finish', async ({ page }) => {
  await navigate(page, 'Tasks');
  await page.locator('ion-fab-button').click();
  await fill(page, 'Name', 'Renovate kitchen');
  await page.locator('ion-select[formcontrolname="category"]').click();
  await page.getByRole('radio', { name: 'Home' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Renovate kitchen' })).toBeVisible();

  // Add a subtask from the detail page; parent and category are preselected.
  await page
    .locator('app-task-detail')
    .getByRole('link', { name: 'Add with date and details' })
    .click();
  await fill(page, 'Name', 'Buy paint');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Buy paint' })).toBeVisible();
  await expect(page.locator('ion-item', { hasText: 'Renovate kitchen' })).toBeVisible();

  await navigate(page, 'Tasks');
  const item = page.locator('ion-item', { hasText: 'Buy paint' });
  await item.locator('ion-checkbox').click();
  await expect(page.getByText('“Buy paint” finished')).toBeVisible();
  await expect(item).toHaveCount(0); // hidden from the "Active" filter

  await page.locator('ion-segment-button', { hasText: 'Finished' }).click();
  await expect(page.locator('ion-item', { hasText: 'Buy paint' })).toBeVisible();
});

test('home: finish a task without leaving the page', async ({ page }) => {
  await navigate(page, 'Tasks');
  await page.locator('ion-fab-button').click();
  await fill(page, 'Name', 'Water the plants');
  await page.locator('ion-select[formcontrolname="category"]').click();
  await page.getByRole('radio', { name: 'Home' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Water the plants' })).toBeVisible();

  await navigate(page, 'Home');
  const item = page.locator('app-home ion-item', { hasText: 'Water the plants' });
  // Also a tap just beside the circle, instead of opening the task.
  await item.locator('ion-checkbox').click({ position: { x: 4, y: 20 } });
  await expect(page.getByText('“Water the plants” finished')).toBeVisible();
  await expect(item).toHaveCount(0);
  await expect(page).toHaveURL(/\/home/); // the tap didn't also open the task

  await navigate(page, 'Tasks');
  await page.locator('app-task-list ion-segment-button', { hasText: 'Finished' }).click();
  await expect(
    page.locator('app-task-list ion-item', { hasText: 'Water the plants' }),
  ).toBeVisible();
});

test('tasks are grouped by due date and overdue ones stand out', async ({ page }) => {
  const headers = { 'X-Session-Token': await sessionToken(page) };
  const [category] = (
    await (await page.request.get(`${API_URL}/api/categories/`, { headers })).json()
  ).results;
  const inDays = (days: number, hours: number, minutes = 0) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    date.setHours(hours, minutes, 0, 0);
    return date.toISOString();
  };
  for (const [name, end_date, start_date] of [
    ['Someday', null, null],
    ['Book holiday', inDays(20, 12), null],
    ['Call the bank', inDays(3, 12), null],
    ['Water plants', inDays(0, 23, 59), null],
    ['Pay rent', inDays(-2, 18), null],
    ['Send invoice', null, inDays(-1, 9)], // a start date only counts as the due date
  ]) {
    const response = await page.request.post(`${API_URL}/api/tasks/`, {
      headers,
      data: { name, category: category.id, end_date, start_date, description: '' },
    });
    expect(response.status()).toBe(201);
  }

  await page.goto('/tasks'); // a fresh start loads the tasks created above
  const main = page.getByRole('main');
  await main.locator('ion-select').click();
  await page.getByRole('radio', { name: 'Due date' }).click();
  await expect(page.locator('ion-popover')).toHaveCount(0);
  await expect(main.locator('ion-item-divider, app-swipe-item h2')).toHaveText([
    'Overdue',
    'Pay rent',
    'Send invoice',
    'Today',
    'Water plants',
    'Next 7 days',
    'Call the bank',
    'Later',
    'Book holiday',
    'No due date',
    'Someday',
  ]);
  await expect(main.locator('app-swipe-item', { hasText: 'Pay rent' }).locator('.due')).toHaveClass(
    /overdue/,
  );
  await expect(
    main.locator('app-swipe-item', { hasText: 'Water plants' }).locator('.due'),
  ).not.toHaveClass(/overdue/);

  // Other sort orders list the tasks without headings.
  await main.locator('ion-select').click();
  await page.getByRole('radio', { name: 'Name' }).click();
  await expect(main.locator('ion-item-divider')).toHaveCount(0);

  await navigate(page, 'Home');
  const openTasks = page.locator('ion-card', { hasText: 'Open tasks' });
  await expect(openTasks.locator('ion-item').first()).toContainText('Pay rent');
  await expect(openTasks.locator('ion-item', { hasText: 'Pay rent' })).toContainText('Overdue');
  await expect(openTasks.locator('ion-item', { hasText: 'Water plants' })).not.toContainText(
    'Overdue',
  );
});

test('notes: create, search and delete', async ({ page }) => {
  for (const [name, text] of [
    ['Shopping', 'milk, eggs'],
    ['Books', 'Dune'],
  ]) {
    await page.goto('/notes/new');
    await fill(page, 'Name', name);
    await page.locator('ion-select[formcontrolname="category"]').click();
    await page.getByRole('radio', { name: 'Personal' }).click();
    await page.locator('ion-textarea[formcontrolname="text"] textarea').fill(text);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('heading', { name })).toBeVisible();
  }

  await navigate(page, 'Notes');
  await page.locator('ion-searchbar input').fill('eggs');
  await expect(page.locator('ion-item', { hasText: 'Shopping' })).toBeVisible();
  await expect(page.locator('ion-item', { hasText: 'Books' })).toHaveCount(0);

  await page.locator('ion-item', { hasText: 'Shopping' }).click();
  await page.getByRole('button', { name: 'Delete' }).last().click();
  await page.locator('ion-alert').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/notes$/);
  await expect(page.getByText('Note deleted')).toBeVisible();
});

test('deleting a category deletes its items', async ({ page }) => {
  await page.goto('/notes/new');
  await fill(page, 'Name', 'Work note');
  await page.locator('ion-select[formcontrolname="category"]').click();
  await page.getByRole('radio', { name: 'Work' }).click();
  await page.locator('ion-textarea[formcontrolname="text"] textarea').fill('text');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Work note' })).toBeVisible();

  await navigate(page, 'Categories');
  await page.locator('ion-item', { hasText: 'Work' }).first().click();
  await expect(page.locator('ion-item', { hasText: 'Work note' })).toBeVisible();
  await page.getByRole('button', { name: 'Delete' }).last().click();
  await expect(page.locator('ion-alert')).toContainText('1 note');
  await page.locator('ion-alert').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/categories$/);

  await navigate(page, 'Notes');
  await expect(page.getByText('No notes yet.')).toBeVisible();
});

test('switch the language to Bulgarian', async ({ page }) => {
  await navigate(page, 'Settings');
  await page.locator('ion-segment-button', { hasText: 'Български' }).click();
  await expect(page.locator('ion-title', { hasText: 'Настройки' }).first()).toBeVisible();

  await page.reload();
  await expect(page.locator('ion-title', { hasText: 'Настройки' }).first()).toBeVisible();
});

test('offline: banner, cached data, no error toasts', async ({ page, context }) => {
  // Without a service worker (ng serve) lazy pages must be opened once while online.
  await navigate(page, 'Categories');
  await expect(page.getByRole('main').getByRole('heading', { name: 'Work' })).toBeVisible();
  await page.waitForLoadState('networkidle');

  await context.setOffline(true);
  const banner = page.locator('.offline-banner');
  await expect(banner).toContainText('You’re offline');

  // Pages backed by loaded data still work; failed loads stay silent.
  await navigate(page, 'Home');
  await navigate(page, 'Categories');
  await expect(page.getByRole('main').getByRole('heading', { name: 'Work' })).toBeVisible();
  await expect(page.locator('ion-toast')).toHaveCount(0);

  await context.setOffline(false);
  await expect(banner).toHaveCount(0);
});

test('notes load page by page and search on the server', async ({ page }) => {
  const headers = { 'X-Session-Token': await sessionToken(page) };
  const categories = await (
    await page.request.get(`${API_URL}/api/categories/`, { headers })
  ).json();
  const category = categories.results[0].id;
  for (let i = 1; i <= 30; i++) {
    const name = `Bulk note ${String(i).padStart(2, '0')}`;
    const response = await page.request.post(`${API_URL}/api/notes/`, {
      headers,
      data: { name, category, text: `text ${i}` },
    });
    expect(response.ok()).toBe(true);
  }

  await navigate(page, 'Notes');
  const items = page.locator('app-note-list app-swipe-item');
  await expect(items).toHaveCount(25);
  await expect(items.first()).toContainText('Bulk note 30'); // newest first

  await page
    .locator('app-note-list ion-content')
    .evaluate((content: HTMLIonContentElement) => content.scrollToBottom(0));
  await expect(items).toHaveCount(30);

  await page.locator('app-note-list ion-searchbar input').fill('Bulk note 07');
  await expect(items).toHaveCount(1);
  await expect(items).toContainText('Bulk note 07');
});

test('offline edits are queued and synced when back online', async ({ page, context }) => {
  const headers = { 'X-Session-Token': await sessionToken(page) };
  const categories = await (
    await page.request.get(`${API_URL}/api/categories/`, { headers })
  ).json();
  const existing = await (
    await page.request.post(`${API_URL}/api/notes/`, {
      headers,
      data: { name: 'Existing note', category: categories.results[0].id, text: 'x' },
    })
  ).json();

  // Without a service worker (ng serve) lazy pages must be opened once while online.
  for (const url of [`/notes/${existing.id}`, '/notes/new', '/categories/new']) {
    await page.goto(url);
    await expect(page.locator('ion-title').last()).toBeVisible();
  }
  await page.goto(`/categories/${categories.results[0].id}`);
  await expect(page.getByRole('main').getByRole('heading', { name: 'Personal' })).toBeVisible();
  await page.goto('/categories/new');
  await expect(page.getByLabel('Name').first()).toBeVisible();
  // The router preloads every page's code in the background; let it finish.
  await page.waitForLoadState('networkidle');

  await context.setOffline(true);
  const banner = page.locator('.offline-banner');

  // A new category, saved on the device.
  await fill(page, 'Name', 'Trip');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('ion-toast')).toContainText('Saved on this device');
  await expect(page.getByRole('main').getByRole('heading', { name: 'Trip' })).toBeVisible();
  await expect(banner).toContainText('1 change will sync');

  // A note inside the new category (which has only a temporary id so far).
  await page
    .locator('ion-list-header', { hasText: 'Notes' })
    .getByRole('link', { name: 'Add' })
    .click();
  await fill(page, 'Name', 'Packing list');
  await page.locator('ion-textarea[formcontrolname="text"] textarea').fill('socks');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('main').getByRole('heading', { name: 'Packing list' })).toBeVisible();
  await expect(page.getByRole('main').locator('ion-chip')).toContainText('Trip');
  await expect(banner).toContainText('2 changes will sync');

  await context.setOffline(false);
  await expect(page.locator('ion-toast').last()).toContainText('2 offline changes synced');
  await expect(banner).toHaveCount(0);

  // On the server: the note belongs to the category's real id.
  const notes = await (
    await page.request.get(`${API_URL}/api/notes/?search=Packing`, { headers })
  ).json();
  const trip = (
    await (await page.request.get(`${API_URL}/api/categories/?search=Trip`, { headers })).json()
  ).results[0];
  expect(trip.name).toBe('Trip');
  expect(notes.results).toHaveLength(1);
  expect(notes.results[0].category).toBe(trip.id);

  // The page opened with the temporary id keeps working after the sync.
  await expect(page.getByRole('main').getByRole('heading', { name: 'Packing list' })).toBeVisible();
});

test('server down: saves are kept on the device and synced when it is back', async ({ page }) => {
  const headers = { 'X-Session-Token': await sessionToken(page) };
  await page.goto('/notes/new');
  await expect(page.getByLabel('Name').first()).toBeVisible();
  await page.waitForLoadState('networkidle');

  // The proxy is up but the API behind it is down.
  await page.route('**/api/**', (route) => route.fulfill({ status: 503, body: 'down' }));
  await page.route('**/_allauth/**', (route) => route.fulfill({ status: 503, body: 'down' }));

  await fill(page, 'Name', 'Written during the outage');
  await page.locator('ion-select[formcontrolname="category"]').click();
  await page.getByRole('radio', { name: 'Work' }).click();
  await page.locator('ion-textarea[formcontrolname="text"] textarea').fill('kept on the device');
  await page.getByRole('button', { name: 'Save' }).click();

  await expect(page.locator('ion-toast', { hasText: 'Saved on this device' })).toBeVisible();
  const banner = page.locator('.offline-banner');
  await expect(banner).toContainText('Server unavailable');
  await expect(banner).toContainText('1 change will sync');
  await expect(
    page.getByRole('main').getByRole('heading', { name: 'Written during the outage' }),
  ).toBeVisible();

  // The server is back; "Retry" checks right away instead of waiting for the backoff.
  await page.unrouteAll();
  await banner.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('ion-toast', { hasText: '1 offline change synced' })).toBeVisible();
  await expect(banner).toHaveCount(0);

  const notes = await (
    await page.request.get(`${API_URL}/api/notes/?search=outage`, { headers })
  ).json();
  expect(notes.results.map((n: { name: string }) => n.name)).toEqual(['Written during the outage']);
});

test('cold start with the server down shows the data stored on the device', async ({ page }) => {
  // Create a note and open the lists once, so they are stored on the device.
  await page.goto('/notes/new');
  await fill(page, 'Name', 'Stored note');
  await page.locator('ion-select[formcontrolname="category"]').click();
  await page.getByRole('radio', { name: 'Home' }).click();
  await page.locator('ion-textarea[formcontrolname="text"] textarea').fill('stored');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('main').getByRole('heading', { name: 'Stored note' })).toBeVisible();
  await navigate(page, 'Categories');
  await expect(page.getByRole('main').getByRole('heading', { name: 'Work' })).toBeVisible();
  await page.waitForLoadState('networkidle');

  // The API goes down and the app is restarted.
  await page.route('**/api/**', (route) => route.fulfill({ status: 503, body: 'down' }));
  await page.route('**/_allauth/**', (route) => route.fulfill({ status: 503, body: 'down' }));
  await page.reload();

  // Still signed in, with the categories and notes from the device.
  await expect(page.locator('.offline-banner')).toContainText('Server unavailable');
  await expect(page.getByRole('main').getByRole('heading', { name: 'Work' })).toBeVisible();
  await navigate(page, 'Notes');
  const notes = page.locator('app-note-list');
  await expect(notes.locator('.local-notice')).toContainText('stored on this device');
  await expect(notes.locator('app-swipe-item', { hasText: 'Stored note' })).toBeVisible();
  await page.unrouteAll();
});
