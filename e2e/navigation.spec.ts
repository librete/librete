import { expect, Page, test } from '@playwright/test';

import { fill, navigate, signUp } from './helpers';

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
