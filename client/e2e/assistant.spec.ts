import { expect, Page, test } from '@playwright/test';

import { API_URL, fill, navigate, sessionToken, signUp } from './helpers';

/** The first answer loads the server's AI libraries, which takes seconds. */
const ANSWER = { timeout: 60_000 };
test.describe.configure({ timeout: 120_000 });

async function turnOn(page: Page) {
  await navigate(page, 'Settings');
  const section = page.locator('app-assistant-settings');
  await section.locator('ion-toggle').click();
  const dialog = page.locator('ion-alert');
  await expect(dialog).toContainText('Example AI');
  await dialog.getByRole('button', { name: 'Agree' }).click();
  await expect(section.locator('ion-toggle')).toHaveJSProperty('checked', true);
  await expect(page.locator('ion-alert')).toHaveCount(0);
}

async function ask(page: Page, text: string) {
  await page.locator('app-assistant textarea').fill(text);
  await page.getByRole('button', { name: 'Send' }).click();
}

async function list(page: Page, path: string) {
  const headers = { 'X-Session-Token': await sessionToken(page) };
  const response = await page.request.get(`${API_URL}/api/${path}`, { headers });
  return (await response.json()).results;
}

test('needs consent, then answers with suggestions that create items', async ({ page }) => {
  await signUp(page);
  await navigate(page, 'Assistant');
  const chat = page.locator('app-assistant');
  await expect(chat).toContainText('Turn on the assistant in the settings');
  await expect(chat.locator('textarea')).toHaveCount(0);

  // Declining the consent leaves it off.
  await navigate(page, 'Settings');
  const toggle = page.locator('app-assistant-settings ion-toggle');
  await toggle.click();
  await page.locator('ion-alert').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('ion-alert')).toHaveCount(0);
  await expect(toggle).toHaveJSProperty('checked', false);
  await turnOn(page);

  await navigate(page, 'Assistant');
  await ask(page, 'I plan to change the oil tomorrow');
  const answer = chat.locator('article.assistant');
  // Plain text: markup is shown, not rendered.
  await expect(answer).toContainText('Check the <b>oil filter</b> too.', ANSWER);
  await expect(answer).toContainText('Remembered: Car: 118,400 km');
  await expect(chat.locator('textarea')).toHaveValue('');

  const task = page.getByRole('region', { name: 'Buy an oil filter' });
  await expect(task).toContainText('Personal');
  await task.getByRole('button', { name: 'Accept' }).click();
  await expect(task.getByRole('status')).toHaveText('Accepted');
  const [created] = await list(page, 'tasks/');
  expect(created).toMatchObject({ name: 'Buy an oil filter', priority: 'high' });
  expect(new Date(created.end_date).getUTCFullYear()).toBe(2030);

  // Edited in the form before saving.
  const note = page.getByRole('region', { name: 'Oil change checklist' });
  await note.getByRole('button', { name: 'Edit' }).click();
  const name = page.locator('app-note-form ion-input[formcontrolname="name"] input');
  await expect(name).toHaveValue('Oil change checklist');
  await name.fill('Oil change');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/notes\/\d+$/);
  expect((await list(page, 'notes/')).map((item: { name: string }) => item.name)).toEqual([
    'Oil change',
  ]);
  await page.goto('/assistant');
  await expect(note.getByRole('status')).toHaveText('Accepted');

  // The remembered fact can be removed in the settings.
  await navigate(page, 'Settings');
  await page.getByRole('button', { name: 'Forget “Car: 118,400 km”' }).click();
  await expect(page.getByRole('button', { name: /^Forget/ })).toHaveCount(0);
  expect(await list(page, 'assistant/facts/')).toEqual([]);
});

test('finishes a task, dismisses, retries and clears', async ({ page }) => {
  await signUp(page);
  await page.goto('/tasks/new');
  await fill(page, 'Name', 'Clean the gutters');
  await page.locator('ion-select[formcontrolname="category"]').click();
  await page.getByRole('radio', { name: 'Personal' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/tasks\/\d+$/);
  await turnOn(page);

  await navigate(page, 'Assistant');
  const chat = page.locator('app-assistant');
  await ask(page, 'I finished the gutters');
  const cards = page.getByRole('region', { name: 'Clean the gutters' });
  await cards.getByRole('button', { name: 'Accept' }).click(ANSWER);
  await expect(cards.getByRole('status')).toHaveText('Accepted');
  const [task] = await list(page, 'tasks/');
  expect(task.status).toBe('finished');
  expect(task.finished_at).not.toBeNull();

  await ask(page, 'About the oil');
  const note = page.getByRole('region', { name: 'Oil change checklist' });
  await note.getByRole('button', { name: 'Dismiss' }).click(ANSWER);
  await expect(note.getByRole('status')).toHaveText('Dismissed');
  expect(await list(page, 'notes/')).toEqual([]);

  // Asking again replaces the message without an answer.
  await ask(page, 'Please fail');
  await expect(chat.locator('.failed')).toContainText('reached its limit', ANSWER);
  await chat.getByRole('button', { name: 'Try again' }).click();
  await expect(chat.getByRole('button', { name: 'Try again' })).toBeEnabled(ANSWER);
  await expect(chat.locator('article.user', { hasText: 'Please fail' })).toHaveCount(1);

  await chat.getByRole('button', { name: 'Delete conversation' }).click();
  await page.locator('ion-alert').getByRole('button', { name: 'Delete' }).click();
  await expect(chat).toContainText('Tell me what you’re planning');
  await expect(chat.locator('article')).toHaveCount(0);
});

test('reviews the day once, on the first visit of the home page, and on request', async ({
  page,
}) => {
  await signUp(page);
  await page.goto('/tasks/new');
  await fill(page, 'Name', 'Clean the gutters');
  await page.locator('ion-select[formcontrolname="category"]').click();
  await page.getByRole('radio', { name: 'Personal' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/tasks\/\d+$/);
  await turnOn(page);

  let started = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/assistant/runs/')) started++;
  });
  await navigate(page, 'Home');
  const card = page.locator('app-review-card');
  await expect(card).toContainText('A calm day.', ANSWER);
  await expect(card.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(card.getByRole('heading', { name: 'Later' })).toBeVisible();
  await expect(card.getByRole('heading', { name: 'This week' })).toHaveCount(0);

  await card.getByRole('button', { name: 'Accept' }).click();
  await expect(card.locator('app-proposal-card').getByRole('status')).toHaveText('Accepted');
  expect((await list(page, 'tasks/'))[0].priority).toBe('high');

  // Opened again the same day: the same review.
  await page.reload();
  await expect(card.locator('app-proposal-card').getByRole('status')).toHaveText('Accepted');
  expect(started).toBe(1);
  await card.getByRole('button', { name: 'Review now' }).click();
  await expect(card.getByRole('button', { name: 'Accept' })).toBeVisible(ANSWER);
  expect(started).toBe(2);

  await card.getByRole('link', { name: 'Clean the gutters before it rains.' }).click();
  await expect(page).toHaveURL(/tasks\/\d+$/);
  await page.getByRole('button', { name: 'Related suggestions' }).click();
  await expect(page).toHaveURL(/\/assistant$/);
  await expect(page.locator('app-assistant article.assistant')).toContainText('Hello!', ANSWER);
});
