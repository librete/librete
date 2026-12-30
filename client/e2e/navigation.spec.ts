import { expect, Page, test } from '@playwright/test';

import { API_URL, fill, navigate, sessionToken, signUp } from './helpers';

/** The visible page's toolbar button: the back button or the menu button. */
const visiblePage = (page: Page) => page.locator('.ion-page:not(.ion-page-hidden)').last();

test('back from a new subtask leads to its parent, then to the task list', async ({ page }) => {
  await signUp(page);
  await navigate(page, 'Tasks');
  await page.locator('ion-fab-button').click();
  await fill(page, 'Name', 'Renovate kitchen');
  await page.locator('ion-select[formcontrolname="category"]').click();
  await page.getByRole('radio', { name: 'Home' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Renovate kitchen' })).toBeVisible();

  await page
    .locator('ion-list-header', { hasText: 'Subtasks' })
    .getByRole('link', { name: 'Add' })
    .click();
  await fill(page, 'Name', 'Buy paint');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Buy paint' })).toBeVisible();

  await visiblePage(page).locator('ion-back-button').click();
  await expect(page).toHaveURL(/\/tasks\/\d+$/);
  await expect(visiblePage(page).getByRole('heading', { name: 'Renovate kitchen' })).toBeVisible();

  await visiblePage(page).locator('ion-back-button').click();
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(visiblePage(page)).toHaveJSProperty('localName', 'app-task-list');
  if (test.info().project.name === 'mobile') {
    // The split pane hides the menu button on wide screens.
    await expect(visiblePage(page).locator('ion-menu-button')).toBeVisible();
  }
});

/** A category with one item of each kind, one task being the subtask of the other. */
async function seed(page: Page) {
  const headers = { 'X-Session-Token': await sessionToken(page) };
  const post = async (path: string, data: object) =>
    (await page.request.post(`${API_URL}/api/${path}/`, { headers, data })).json();
  const category = (await post('categories', { name: 'Garden', description: '' })).id;
  const parent = (await post('tasks', { name: 'Plant trees', category })).id;
  await post('tasks', { name: 'Buy trees', category, parent });
  await post('notes', { name: 'Seeds', text: 'Seeds', category });
  await post('events', {
    name: 'Plant fair',
    category,
    start_date: '2030-05-01T09:00:00Z',
    end_date: '2030-05-01T10:00:00Z',
  });
}

async function deleteShown(page: Page) {
  await visiblePage(page).locator('ion-button', { hasText: 'Delete' }).click();
  await page.locator('ion-alert').getByRole('button', { name: 'Delete' }).click();
}

test('deleting an item opened from its category leads back to the category', async ({ page }) => {
  await signUp(page);
  await seed(page);
  await page.goto('/categories');
  await visiblePage(page).getByText('Garden').click();
  await expect(visiblePage(page).getByRole('heading', { name: 'Garden' })).toBeVisible();

  for (const name of ['Plant fair', 'Seeds', 'Buy trees', 'Plant trees']) {
    await visiblePage(page).locator('ion-item', { hasText: name }).click();
    await expect(visiblePage(page).getByRole('heading', { name })).toBeVisible();
    await deleteShown(page);
    await expect(page).toHaveURL(/\/categories\/\d+$/);
    await expect(visiblePage(page).getByRole('heading', { name: 'Garden' })).toBeVisible();
    await expect(visiblePage(page).locator('ion-item', { hasText: name })).toHaveCount(0);
  }
});

test('deleting an item opened directly leads to the list', async ({ page }) => {
  await signUp(page);
  await seed(page);
  await page.goto('/tasks');
  await visiblePage(page).getByRole('heading', { name: 'Plant trees' }).click();
  await expect(page).toHaveURL(/\/tasks\/\d+$/);
  await page.reload();
  await expect(visiblePage(page).getByRole('heading', { name: 'Plant trees' })).toBeVisible();
  await deleteShown(page);
  await expect(page).toHaveURL(/\/tasks$/);
});

test('a category deletes its completed tasks after the chosen number of days', async ({ page }) => {
  await signUp(page);
  await seed(page);
  await page.goto('/categories');
  await visiblePage(page).getByText('Garden').click();
  await visiblePage(page).getByRole('link', { name: 'Edit' }).click();
  await visiblePage(page).locator('ion-toggle').click();
  const days = visiblePage(page).locator(
    'ion-input[formcontrolname="delete_finished_after"] input',
  );
  await expect(days).toHaveValue('30');
  await days.fill('14');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(
    visiblePage(page).getByText('Completed tasks are deleted after 14 days'),
  ).toBeVisible();

  const headers = { 'X-Session-Token': await sessionToken(page) };
  const { results } = await (
    await page.request.get(`${API_URL}/api/categories/`, { headers })
  ).json();
  const garden = results.find((category: { name: string }) => category.name === 'Garden');
  expect(garden.delete_finished_after).toBe(14);
});
