import { expect, Page, test } from '@playwright/test';

import { API_URL, navigate, sessionToken, signUp } from './helpers';

/** Another device: the API used directly. */
async function otherDevice(page: Page) {
  const headers = { 'X-Session-Token': await sessionToken(page) };
  const categories = await (
    await page.request.get(`${API_URL}/api/categories/`, { headers })
  ).json();
  return {
    category: categories.results[0].id as number,
    post: (path: string, data: object) =>
      page.request.post(`${API_URL}/api/${path}/`, { headers, data }).then((r) => r.json()),
    patch: (path: string, data: object) =>
      page.request.patch(`${API_URL}/api/${path}/`, { headers, data }).then((r) => r.json()),
    get: (path: string) =>
      page.request.get(`${API_URL}/api/${path}/`, { headers }).then((r) => r.json()),
  };
}

test.beforeEach(async ({ page }) => {
  await signUp(page);
});

test('notes render Markdown and checklist boxes can be ticked', async ({ page }) => {
  const other = await otherDevice(page);
  const note = await other.post('notes', {
    name: 'Weekend',
    category: other.category,
    text: [
      '# Shopping',
      '',
      '- [ ] milk',
      '- [ ] eggs',
      '',
      'See **[the market](https://example.com)**',
      '',
      '<script>window.hacked = true</script>',
    ].join('\n'),
  });
  await page.goto(`/notes/${note.id}`);
  const body = page.getByRole('main').locator('app-markdown');
  await expect(body.getByRole('heading', { name: 'Shopping' })).toBeVisible();
  const link = body.getByRole('link', { name: 'the market' });
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(body).toContainText('<script>window.hacked = true</script>');
  expect(await page.evaluate(() => (window as { hacked?: boolean }).hacked)).toBeUndefined();

  await body.getByRole('checkbox', { name: 'eggs' }).check();
  await expect(page.getByRole('main')).toContainText('1 of 2 done');
  await expect
    .poll(async () => (await other.get(`notes/${note.id}`)).text)
    .toContain('- [ ] milk\n- [x] eggs');

  await page.reload();
  await expect(body.getByRole('checkbox', { name: 'eggs' })).toBeChecked();
  await expect(body.getByRole('checkbox', { name: 'milk' })).not.toBeChecked();
});

test('a new checklist with the formatting toolbar and preview', async ({ page }) => {
  await navigate(page, 'Notes');
  await page.locator('app-note-list').getByRole('link', { name: 'New checklist' }).click();
  await expect(page.getByLabel('Name').first()).toHaveValue('Checklist');
  // On phones Ionic adds a cloned input while focusing.
  const textarea = page.locator(
    'ion-textarea[formcontrolname="text"] textarea.native-textarea:not(.cloned-input)',
  );
  await expect(textarea).toHaveValue('- [ ] ');

  await textarea.fill('- [ ] milk\nbread');
  // Select "bread" and make it a checklist item.
  await textarea.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(11, 16));
  await page.getByRole('toolbar').getByRole('button', { name: 'Checklist' }).click();
  await expect(textarea).toHaveValue('- [ ] milk\n- [ ] bread');
  await page.locator('ion-select[formcontrolname="category"]').click();
  await page.getByRole('radio', { name: 'Home' }).click();

  await page.locator('ion-segment-button', { hasText: 'Preview' }).click();
  const preview = page.locator('app-note-form app-markdown');
  await expect(preview.getByRole('checkbox')).toHaveCount(2);
  await page.locator('ion-segment-button', { hasText: 'Edit' }).click();

  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/notes\/\d+$/);
  await expect(
    page.getByRole('main').locator('app-markdown').getByRole('checkbox', { name: 'bread' }),
  ).toBeVisible();
});
