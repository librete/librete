import { expect, Page, test } from '@playwright/test';

import { navigate, signUp } from './helpers';

const LIGHT = 'rgb(255, 255, 255)';
const DARK = 'rgb(17, 24, 29)';

async function expectBackground(page: Page, color: string) {
  await expect(page.locator('body')).toHaveCSS('background-color', color);
}

test('follows the system until a theme is chosen, and remembers the choice', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await signUp(page);
  await expectBackground(page, DARK);
  await page.emulateMedia({ colorScheme: 'light' });
  await expectBackground(page, LIGHT);

  await navigate(page, 'Settings');
  await page.locator('ion-segment-button', { hasText: 'Dark' }).click();
  await expectBackground(page, DARK);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#11181d');

  await page.reload();
  await expectBackground(page, DARK);
  await page.locator('ion-segment-button', { hasText: 'Light' }).click();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectBackground(page, LIGHT);

  await page.locator('ion-segment-button', { hasText: 'System' }).click();
  await expectBackground(page, DARK);
});

test('a dark page is dark before the app has loaded', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('librete.theme', 'dark'));
  // Neither the app nor its stylesheet: only what index.html and theme.js do themselves.
  await page.route(/\/(main|styles).*\.(js|css)/, (route) => route.abort());
  await page.goto('/');
  await expect(page.locator('html')).toHaveClass(/ion-palette-dark/);
  await expectBackground(page, DARK);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#11181d');
});
