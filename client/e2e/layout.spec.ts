import { expect, Page, test } from '@playwright/test';

import { navigate, signUp } from './helpers';

/** The page content fills the screen below the header and the "+" button sits bottom right. */
async function expectFullHeightList(page: Page, selector: string) {
  const viewport = page.viewportSize()!;
  const content = page.locator(`${selector} ion-content`);
  const fab = page.locator(`${selector} ion-fab-button`);
  await expect(fab).toBeVisible();

  const contentBox = (await content.boundingBox())!;
  expect(contentBox.y + contentBox.height).toBeGreaterThan(viewport.height - 2);

  const fabBox = (await fab.boundingBox())!;
  expect(viewport.height - (fabBox.y + fabBox.height)).toBeLessThan(48);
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
