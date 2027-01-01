import { expect, Page, test } from '@playwright/test';

import { navigate, signUp } from './helpers';

/**
 * The page content fills the screen between the header and the tab bar (phones; wide screens
 * have none) and the "+" button sits at its bottom right.
 */
async function expectFullHeightList(page: Page, selector: string) {
  const viewport = page.viewportSize()!;
  const content = page.locator(`${selector} ion-content`);
  const fab = page.locator(`${selector} ion-fab-button`);
  const tabs = page.locator(`${selector} app-tab-bar`);
  await expect(fab).toBeVisible();
  await expect(tabs).toBeVisible({ visible: viewport.width < 992 });

  const tabsBox = await tabs.boundingBox();
  const bottom = tabsBox?.y ?? viewport.height;
  if (tabsBox) expect(tabsBox.y + tabsBox.height).toBeCloseTo(viewport.height, 0);
  const contentBox = (await content.boundingBox())!;
  expect(Math.abs(contentBox.y + contentBox.height - bottom)).toBeLessThan(2);

  const fabBox = (await fab.boundingBox())!;
  expect(bottom - (fabBox.y + fabBox.height)).toBeGreaterThan(0);
  expect(bottom - (fabBox.y + fabBox.height)).toBeLessThan(48);
  expect(viewport.width - (fabBox.x + fabBox.width)).toBeLessThan(48);
}

test('list pages fill the screen with the add button bottom right', async ({ page }) => {
  await signUp(page);
  for (const [menu, selector] of [
    ['Categories', 'app-category-list'],
    ['Events', 'app-event-list'],
    ['Notes', 'app-note-list'],
    ['Tasks', 'app-task-list'],
  ]) {
    await navigate(page, menu);
    await expectFullHeightList(page, selector);
  }
});

test('phones switch between the main sections with the tab bar', async ({ page }) => {
  test.skip(test.info().project.name !== 'mobile', 'Wide screens show the side menu instead.');
  await signUp(page);
  const tabs = page.locator('.ion-page:not(.ion-page-hidden) app-tab-bar').last();
  for (const [name, url] of [
    ['Calendar', /\/calendar$/],
    ['Tasks', /\/tasks$/],
    ['Home', /\/home$/],
  ] as const) {
    await tabs.getByRole('link', { name }).click();
    await expect(page).toHaveURL(url);
    await expect(tabs.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
  }
  // Tapping the section already shown scrolls it back to the top.
  await page.setViewportSize({ width: 412, height: 400 });
  const content = page.locator('app-home ion-content');
  const top = () =>
    content.evaluate(async (element: HTMLIonContentElement) => {
      return (await element.getScrollElement()).scrollTop;
    });
  await content.evaluate((element: HTMLIonContentElement) => element.scrollToBottom());
  expect(await top()).toBeGreaterThan(20);
  await tabs.getByRole('link', { name: 'Home' }).click();
  await expect.poll(top).toBe(0);
  await expect(page).toHaveURL(/\/home$/);
  // Forms get the whole screen.
  await page.goto('/tasks/new');
  await expect(page.locator('app-task-form')).toBeVisible();
  await expect(page.locator('app-tab-bar')).toHaveCount(0);
});

test('nothing scrolls sideways on the narrowest phones, also in Bulgarian', async ({ page }) => {
  test.skip(test.info().project.name !== 'mobile', 'About phones only.');
  test.slow(); // starts the app once per page
  await signUp(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await navigate(page, 'Settings');
  await page.locator('ion-segment-button', { hasText: 'Български' }).click();
  await expect(page.locator('app-settings ion-title')).toHaveText('Настройки');

  for (const path of ['settings', 'home', 'tasks', 'events', 'notes', 'categories', 'events/new']) {
    await page.goto(`/${path}`);
    const content = page.locator('.ion-page:not(.ion-page-hidden) ion-content').last();
    await expect(content).toBeVisible();
    await page.waitForLoadState('networkidle');
    const overflow = await content.evaluate(async (element: HTMLIonContentElement) => {
      const scroller = await element.getScrollElement();
      return scroller.scrollWidth - scroller.clientWidth;
    });
    expect(overflow, path).toBe(0);
  }
});

test('the icon of a detail page’s delete button isn’t cut off', async ({ page }) => {
  await signUp(page);
  await navigate(page, 'Categories');
  await page.locator('app-category-list app-swipe-item', { hasText: 'Home' }).click();
  const button = page.locator('app-category-detail .actions ion-button[color="danger"]');
  await button.scrollIntoViewIfNeeded();
  const buttonBox = (await button.boundingBox())!;
  const iconBox = (await button.locator('ion-icon').boundingBox())!;
  expect(iconBox.width).toBeGreaterThan(0);
  // The button hides what sticks out of it.
  expect(iconBox.x).toBeGreaterThanOrEqual(buttonBox.x);
});
