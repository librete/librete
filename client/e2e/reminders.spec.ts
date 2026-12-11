import { expect, test } from '@playwright/test';

import { API_URL, fill, navigate, sessionToken, signUp } from './helpers';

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

test('a repeating task with reminders creates its next instance when finished', async ({
  page,
}) => {
  await page.goto('/tasks/new');
  await fill(page, 'Name', 'Water plants');
  await page.locator('ion-select[formcontrolname="category"]').click();
  await page.getByRole('radio', { name: 'Personal' }).click();
  // Repetition and reminders need a date.
  await expect(page.locator('app-repeat-picker')).toHaveCount(0);
  // Thursday 9 May 2030
  await page.locator('ion-input[formcontrolname="end_date"] input').fill('2030-05-09T18:00');
  await page.locator('app-repeat-picker ion-select').first().click();
  await page.getByRole('radio', { name: 'Every week on Thu' }).click();
  const reminders = page.locator('ion-select[formcontrolname="reminders"]');
  await reminders.click();
  const alert = page.locator('ion-alert');
  await alert.getByRole('checkbox', { name: 'At the due time' }).click();
  await alert.getByRole('checkbox', { name: '1 hour before' }).click();
  await alert.getByRole('button', { name: 'OK' }).click();
  await page.getByRole('button', { name: 'Save' }).click();

  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Water plants' })).toBeVisible();
  await expect(main.locator('.repeat')).toContainText('Every week on Thu');
  await expect(main.locator('.reminders')).toContainText('1 hour before, At the due time');

  await main.getByRole('checkbox', { name: 'Finished' }).click();
  const headers = { 'X-Session-Token': await sessionToken(page) };
  await expect
    .poll(async () => {
      const tasks = await page.request
        .get(`${API_URL}/api/tasks/?status=active`, { headers })
        .then((r) => r.json());
      return tasks.results.map((t: { end_date: string; reminders: number[] }) => [
        t.end_date,
        t.reminders,
      ]);
    })
    .toEqual([[expect.stringMatching(/^2030-05-16T/), [60, 0]]]);
});

test('default task reminders apply to new tasks', async ({ page }) => {
  await navigate(page, 'Settings');
  const defaults = page.locator('ion-select.default-task-reminders');
  await defaults.click();
  const alert = page.locator('ion-alert');
  await alert.getByRole('checkbox', { name: '1 day before' }).click();
  await alert.getByRole('button', { name: 'OK' }).click();
  await expect(page.locator('ion-toast', { hasText: 'Saved' })).toBeVisible();

  await page.goto('/tasks/new');
  await page.locator('ion-input[formcontrolname="end_date"] input').fill('2030-05-09T18:00');
  await expect(page.locator('ion-select[formcontrolname="reminders"]')).toContainText(
    '1 day before',
  );
});
