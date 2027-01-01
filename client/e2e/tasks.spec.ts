import { expect, test } from '@playwright/test';

import { API_URL, fill, sessionToken, signUp } from './helpers';

test('a task repeated from its completion is due one interval after the day it was finished', async ({
  page,
}) => {
  await signUp(page);
  await page.goto('/tasks/new');
  await fill(page, 'Name', 'Flush brake fluid');
  await page.locator('ion-select[formcontrolname="category"]').click();
  await page.getByRole('radio', { name: 'Personal' }).click();
  await page.locator('ion-input[formcontrolname="end_date"] input').fill('2026-05-04T18:00');

  // Counting from the completion is offered for plain intervals only.
  const repeat = page.locator('app-repeat-picker ion-select').first();
  const repeatFrom = page.locator('ion-select[formcontrolname="repeat_from"]');
  await repeat.click();
  await page.getByRole('radio', { name: 'Every weekday (Mon–Fri)' }).click();
  await expect(repeatFrom).toHaveCount(0);
  // The closing menu would swallow the next click.
  await expect(page.locator('ion-popover')).toHaveCount(0);
  await repeat.click();
  await page.getByRole('radio', { name: 'Every month', exact: true }).click();
  await expect(page.locator('ion-popover')).toHaveCount(0);
  await repeatFrom.click();
  await page.getByRole('radio', { name: 'The day I finish it' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/tasks\/\d+$/);
  const detail = page.locator('app-task-detail');
  await expect(detail.locator('.repeat')).toContainText('Counted from the day it’s finished');
  await expect(detail.locator('.finished-at')).toHaveCount(0);

  // Finished on another day than it is entered.
  await page.goto(`${page.url()}/edit`);
  await page.locator('ion-select[formcontrolname="status"]').click();
  await page.getByRole('radio', { name: 'Finished' }).click();
  const finishedAt = page.locator('ion-input[formcontrolname="finished_at"] input');
  await expect(finishedAt).not.toHaveValue('');
  await finishedAt.fill('2026-08-31T10:00');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/tasks\/\d+$/);
  await expect(detail.locator('.finished-at')).toContainText('31 August 2026');

  const headers = { 'X-Session-Token': await sessionToken(page) };
  const response = await page.request.get(`${API_URL}/api/tasks/?status=active`, { headers });
  const [next] = (await response.json()).results;
  // One month after 31 August.
  expect(new Date(next.end_date)).toEqual(new Date('2026-09-30T18:00'));
});

test('finishing a task with its checkbox records when, and reopening clears it', async ({
  page,
}) => {
  await signUp(page);
  await page.goto('/tasks/new');
  await fill(page, 'Name', 'Buy washer fluid');
  await page.locator('ion-select[formcontrolname="category"]').click();
  await page.getByRole('radio', { name: 'Personal' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/tasks\/\d+$/);

  const detail = page.locator('app-task-detail');
  const checkbox = detail.locator('ion-checkbox', { hasText: 'Finished' });
  await checkbox.click();
  await expect(detail.locator('.finished-at')).toContainText(String(new Date().getFullYear()));
  await checkbox.click();
  await expect(detail.locator('.finished-at')).toHaveCount(0);
});

test('a shopping list is typed and pasted without leaving the page', async ({ page }) => {
  await signUp(page);
  const headers = { 'X-Session-Token': await sessionToken(page) };
  const api = (path: string) =>
    page.request.get(`${API_URL}/api/${path}`, { headers }).then((r) => r.json());
  const { results } = await api('categories/');
  const home = results.find((category: { name: string }) => category.name === 'Home');

  // Tasks of a category, one after the other, with the keyboard only.
  await page.goto(`/categories/${home.id}`);
  const category = page.locator('app-category-detail');
  const task = category.locator('app-quick-list textarea:not(.cloned-input)');
  // "Add" leads to the field, not to the form.
  await category
    .locator('ion-list-header', { hasText: 'Tasks' })
    .getByRole('button', { name: 'Add' })
    .click();
  await expect(task).toBeFocused();
  // Without waiting: what is typed next must not end up in the previous name.
  for (const name of ['Purchases', 'Fix the tap tomorrow', 'Hang the lamp']) {
    await page.keyboard.type(name);
    await page.keyboard.press('Enter');
  }
  await expect(task).toHaveValue('');
  await expect(task).toBeFocused();
  const tasks = category.locator('ion-item[button]');
  await expect(tasks).toHaveText(['Purchases', 'Fix the tap tomorrow', 'Hang the lamp']);

  // Subtasks: a pasted list, then one added with the button.
  await tasks.filter({ hasText: 'Purchases' }).click();
  const detail = page.locator('app-task-detail');
  const subtask = detail.locator('app-quick-list textarea:not(.cloned-input)');
  await detail
    .locator('ion-list-header', { hasText: 'Subtasks' })
    .getByRole('button', { name: 'Add' })
    .click();
  await expect(subtask).toBeFocused();
  await subtask.fill('- Milk\n- Eggs\n\n- Bread');
  await subtask.press('Enter');
  await expect(subtask).toHaveValue('');
  await subtask.fill('Tea');
  await detail.locator('app-quick-list').getByRole('button', { name: 'Add' }).click();
  await expect(subtask).toBeFocused();
  const names = ['Milk', 'Eggs', 'Bread', 'Tea'];
  const subtasks = detail.locator('.items ion-item[button]');
  await expect(subtasks).toHaveText(names);

  // In the same order from the server.
  await page.reload();
  await expect(subtasks).toHaveText(names);
  const [parent, ...others] = (await api(`tasks/?category=${home.id}`)).results;
  expect(parent.name).toBe('Purchases');
  expect(
    others
      .filter((item: { parent: number | null }) => item.parent === parent.id)
      .map((item: { name: string }) => item.name),
  ).toEqual(names);
});

test('subtasks added offline to a new task are synced to it', async ({ page, context }) => {
  await signUp(page);
  const headers = { 'X-Session-Token': await sessionToken(page) };
  const api = (path: string) =>
    page.request.get(`${API_URL}/api/${path}`, { headers }).then((r) => r.json());
  const [{ id }] = (await api('categories/')).results;
  // Without a service worker (ng serve) lazy pages must be opened once while online.
  await page.goto('/tasks/new');
  await page.goto(`/categories/${id}`);
  await page.waitForLoadState('networkidle');

  await context.setOffline(true);
  const category = page.locator('app-category-detail');
  const task = category.locator('app-quick-list textarea:not(.cloned-input)');
  await task.fill('Purchases');
  await task.press('Enter');
  await category.locator('ion-item[button]', { hasText: 'Purchases' }).click();
  const subtask = page.locator('app-task-detail app-quick-list textarea:not(.cloned-input)');
  await subtask.fill('Milk\nEggs');
  await subtask.press('Enter');
  await expect(page.locator('.offline-banner')).toContainText('3 changes will sync');

  await context.setOffline(false);
  await expect(page.locator('ion-toast').last()).toContainText('3 offline changes synced');
  const tasks = (await api('tasks/')).results;
  expect(tasks.map((item: { name: string }) => item.name)).toEqual(['Purchases', 'Milk', 'Eggs']);
  expect(tasks.slice(1).every((item: { parent: number }) => item.parent === tasks[0].id)).toBe(
    true,
  );
});
