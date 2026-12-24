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
