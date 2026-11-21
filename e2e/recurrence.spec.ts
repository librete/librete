import { expect, Page, test } from '@playwright/test';

import { API_URL, fill, sessionToken, signUp } from './helpers';

/** Opens the calendar on a given month (the calendar keeps its view and date in Preferences). */
async function openMonth(page: Page, date: string) {
  await page.evaluate(
    (value) => localStorage.setItem('CapacitorStorage.calendar', value),
    JSON.stringify({ view: 'dayGridMonth', date }),
  );
  await page.goto('/calendar');
}

test.beforeEach(async ({ page }) => {
  await signUp(page);
});

test('a weekly event shows every week in the calendar', async ({ page }) => {
  await page.goto('/events/new');
  await fill(page, 'Name', 'Yoga');
  await page.locator('ion-select[formcontrolname="category"]').click();
  await page.getByRole('radio', { name: 'Personal' }).click();
  // Monday 6 May 2030
  await page.locator('ion-input[formcontrolname="start_date"] input').fill('2030-05-06T18:00');
  await page.locator('ion-input[formcontrolname="end_date"] input').fill('2030-05-06T19:00');
  await page.locator('app-repeat-picker ion-select').first().click();
  await page.getByRole('radio', { name: 'Every week on Mon' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/events\/\d+$/);

  await openMonth(page, '2030-05-01');
  const yoga = page.locator('full-calendar .entry-occurrence', { hasText: 'Yoga' });
  // Mondays 6, 13, 20, 27 May and 3 June (in the grid's last row).
  await expect(yoga).toHaveCount(5);

  // Opening one shows that occurrence.
  await yoga.nth(2).click();
  await expect(page).toHaveURL(/events\/\d+\?occurrence=2030-05-20T/);
});

test('a custom repetition ends after a number of times', async ({ page }) => {
  await page.goto('/events/new');
  await fill(page, 'Name', 'Course');
  await page.locator('ion-select[formcontrolname="category"]').click();
  await page.getByRole('radio', { name: 'Work' }).click();
  await page.locator('ion-input[formcontrolname="start_date"] input').fill('2030-05-07T09:00');
  await page.locator('ion-input[formcontrolname="end_date"] input').fill('2030-05-07T10:00');
  const picker = page.locator('app-repeat-picker');
  await picker.locator('ion-select').first().click();
  await page.getByRole('radio', { name: 'Custom…' }).click();
  // Every week on Tuesday (the start's day) and Thursday, three times.
  await picker.locator('label', { hasText: 'Thu' }).click();
  await picker.locator('ion-select', { hasText: 'Never' }).click();
  await page.getByRole('radio', { name: 'After a number of times' }).click();
  await picker.locator('ion-input', { hasText: 'Times' }).locator('input').fill('3');
  await expect(picker.locator('.summary')).toHaveText('Every week on Tue, Thu, 3 times');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/events\/\d+$/);

  await openMonth(page, '2030-05-01');
  await expect(page.locator('full-calendar .entry-occurrence', { hasText: 'Course' })).toHaveCount(
    3,
  );
});

test('repeating events are listed with their next date and on the home page', async ({ page }) => {
  // A daily series that started yesterday: its first occurrence is over.
  const headers = { 'X-Session-Token': await sessionToken(page) };
  const categories = await (
    await page.request.get(`${API_URL}/api/categories/`, { headers })
  ).json();
  const start = new Date();
  start.setDate(start.getDate() - 1);
  start.setHours(23, 0, 0, 0);
  const created = await page.request.post(`${API_URL}/api/events/`, {
    headers,
    data: {
      name: 'Stretching',
      category: categories.results[0].id,
      start_date: start.toISOString(),
      end_date: new Date(start.getTime() + 30 * 60_000).toISOString(),
      recurrence: 'FREQ=DAILY',
    },
  });
  expect(created.status()).toBe(201);
  // Made "on another device": load the app again instead of waiting for the next sync.
  await page.goto('/events');
  const list = page.getByRole('main');
  await expect(list.getByText('Repeating')).toBeVisible();
  const item = list.locator('app-swipe-item', { hasText: 'Stretching' });
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('Every day');
  await expect(item).toContainText('Next:');

  await page.goto('/home');
  await expect(page.locator('ion-card', { hasText: 'Upcoming events' })).toContainText(
    'Stretching',
  );
});
