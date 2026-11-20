import { expect, test } from '@playwright/test';

import { fill, navigate, signUp } from './helpers';

test.beforeEach(async ({ page }) => {
  await signUp(page);
});

test('new users get default categories', async ({ page }) => {
  await navigate(page, 'Categories');
  for (const name of ['Personal', 'Work', 'Home']) {
    await expect(page.locator('ion-item', { hasText: name }).first()).toBeVisible();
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
    .locator('ion-list-header', { hasText: 'Subtasks' })
    .getByRole('link', { name: 'Add' })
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
