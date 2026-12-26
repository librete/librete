import { expect, test } from '@playwright/test';

import { signUp } from './helpers';

test.beforeEach(async ({ page }) => {
  await signUp(page);
});

test('a shared link becomes a note', async ({ page }) => {
  await page.goto('/share?title=Banitsa%20recipe&text=https%3A%2F%2Fexample.com%2Fbanitsa');
  await expect(page.getByLabel('Name').first()).toHaveValue('Banitsa recipe');
  await expect(page.locator('ion-textarea textarea').first()).toHaveValue(
    'https://example.com/banitsa',
  );
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/notes\/\d+$/);
  await expect(page.getByRole('heading', { name: 'Banitsa recipe' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'https://example.com/banitsa' })).toBeVisible();
});

test('shared text becomes a task or an event', async ({ page }) => {
  const kind = (name: string) => page.locator('ion-segment-button', { hasText: name });

  await page.goto('/share?text=Buy%20cheese');
  await kind('Task').click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/tasks\/\d+$/);
  await expect(page.getByRole('heading', { name: 'Buy cheese' })).toBeVisible();

  await page.goto('/share?text=Concert%20in%20the%20park');
  await kind('Event').click();
  await expect(page.locator('input[type="datetime-local"]')).not.toHaveValue(''); // next hour
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/events\/\d+$/);
  await expect(page.getByRole('heading', { name: 'Concert in the park' })).toBeVisible();
});
