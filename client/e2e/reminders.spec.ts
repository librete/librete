import { expect, test } from '@playwright/test';

import { fill, navigate, signUp } from './helpers';

test.beforeEach(async ({ page }) => {
  await signUp(page);
});

test('choose reminders for an event', async ({ page }) => {
  await page.goto('/events/new');
  await fill(page, 'Name', 'Dentist');
  await page.locator('ion-select[formcontrolname="category"]').click();
  await page.getByRole('radio', { name: 'Personal' }).click();

  // New events start with the default reminder (15 minutes).
  const reminders = page.locator('ion-select[formcontrolname="reminders"]');
  await expect(reminders).toContainText('15 minutes before');
  await reminders.click();
  await page.locator('ion-alert').getByRole('checkbox', { name: '1 hour before' }).click();
  await page.locator('ion-alert').getByRole('button', { name: 'OK' }).click();
  await page.getByRole('button', { name: 'Save' }).click();

  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Dentist' })).toBeVisible();
  await expect(main.locator('.reminders')).toContainText('1 hour before, 15 minutes before');
});

test('default reminders apply to new events', async ({ page }) => {
  await navigate(page, 'Settings');
  const defaults = page.locator('ion-select.default-reminders');
  await expect(defaults).toContainText('15 minutes before');
  await defaults.click();
  const alert = page.locator('ion-alert');
  await alert.getByRole('checkbox', { name: '15 minutes before' }).click();
  await alert.getByRole('checkbox', { name: '1 day before' }).click();
  await alert.getByRole('button', { name: 'OK' }).click();
  await expect(page.locator('ion-toast', { hasText: 'Saved' })).toBeVisible();

  await page.goto('/events/new');
  await expect(page.locator('ion-select[formcontrolname="reminders"]')).toContainText(
    '1 day before',
  );
});
