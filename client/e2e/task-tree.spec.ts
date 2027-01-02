import { Page, expect, test } from '@playwright/test';

import { API_URL, sessionToken, signUp } from './helpers';

interface Item {
  id: number;
  name: string;
  parent: number | null;
  status: string;
}

/** A category with these tasks (`name` or `name < parent`), opened. */
async function openCategory(page: Page, tasks: string[]) {
  await signUp(page);
  const headers = { 'X-Session-Token': await sessionToken(page) };
  const get = (path: string) =>
    page.request.get(`${API_URL}/api/${path}`, { headers }).then((r) => r.json());
  const [category] = (await get('categories/')).results;
  const ids: Record<string, number> = {};
  for (const [name, parent] of tasks.map((task) => task.split(' < '))) {
    const response = await page.request.post(`${API_URL}/api/tasks/`, {
      headers,
      data: { name, category: category.id, parent: parent ? ids[parent] : null },
    });
    expect(response.status()).toBe(201);
    ids[name] = (await response.json()).id;
  }
  await page.goto(`/categories/${category.id}`);
  return {
    url: `/categories/${category.id}`,
    ids,
    tasks: async (): Promise<Item[]> => (await get('tasks/?ordering=position')).results,
  };
}

/** The rows on the screen: a dash per level. */
const shown = (page: Page) =>
  page
    .locator('.ion-page:not(.ion-page-hidden) app-task-tree .row:not(.closing)')
    .evaluateAll((rows) =>
      rows
        .filter((row) => (row as HTMLElement).offsetHeight)
        .map(
          (row) =>
            '-'.repeat(Number((row as HTMLElement).dataset['depth'])) +
            row.querySelector('.name')?.textContent?.trim(),
        ),
    );

/**
 * Drags a task: by its handle with the mouse, or on the phone by holding a finger on its name
 * (or on the handle).
 */
async function drag(page: Page, name: string, right: number, down: number, byHandle = false) {
  const touch = test.info().project.name === 'mobile';
  const handle = page.getByRole('button', { name: `Move “${name}”` });
  const grip =
    touch && !byHandle
      ? page.locator('.ion-page:not(.ion-page-hidden) app-task-tree .name', { hasText: name })
      : handle;
  await grip.scrollIntoViewIfNeeded();
  const box = (await grip.boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const steps = [0.1, 0.25, 0.5, 0.75, 1].map((part) => ({
    x: from.x + right * part,
    y: from.y + down * part,
  }));
  // A finger can't leave the screen, and near its sides Android takes the gesture.
  const width = page.viewportSize()!.width;
  for (const { x } of [from, ...steps]) {
    expect(x).toBeGreaterThan(8);
    expect(x).toBeLessThan(width - 8);
  }
  if (touch) {
    const client = await page.context().newCDPSession(page);
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: typeof steps) =>
      client.send('Input.dispatchTouchEvent', { type, touchPoints: points });
    await send('touchStart', [from]);
    if (!byHandle) await expect(page.locator('.row.dragged')).toBeVisible();
    for (const step of steps) await send('touchMove', [step]);
    await send('touchEnd', []);
  } else {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (const step of steps) await page.mouse.move(step.x, step.y);
    await page.mouse.up();
  }
}

test('tasks are dragged into subtasks, out again and into another order', async ({ page }) => {
  const { url, ids, tasks } = await openCategory(page, ['Shop', 'Milk', 'Eggs', 'Call']);
  await expect.poll(() => shown(page)).toEqual(['Shop', 'Milk', 'Eggs', 'Call']);

  // To the right: a subtask of the one above.
  await drag(page, 'Milk', 40, 0);
  await expect.poll(() => shown(page)).toEqual(['Shop', '-Milk', 'Eggs', 'Call']);
  await drag(page, 'Eggs', 40, 0, true);
  await expect.poll(() => shown(page)).toEqual(['Shop', '-Milk', '-Eggs', 'Call']);
  await drag(page, 'Eggs', 40, 0);
  await expect.poll(() => shown(page)).toEqual(['Shop', '-Milk', '--Eggs', 'Call']);

  // To the left: a level up, one at a time.
  await drag(page, 'Eggs', -40, 0);
  await expect.poll(() => shown(page)).toEqual(['Shop', '-Milk', '-Eggs', 'Call']);

  // Up and down; a task takes its subtasks with it.
  const row = (await page.locator('app-task-tree .row').first().boundingBox())!.height;
  await drag(page, 'Eggs', 0, -row);
  await expect.poll(() => shown(page)).toEqual(['Shop', '-Eggs', '-Milk', 'Call']);
  await drag(page, 'Shop', 0, row);
  const order = ['Call', 'Shop', '-Eggs', '-Milk'];
  await expect.poll(() => shown(page)).toEqual(order);
  // The page neither went to the task nor opened the menu.
  await expect(page).toHaveURL(new RegExp(`${url}$`));

  // It is stored on the server.
  await expect
    .poll(async () => (await tasks()).map(({ name, parent }) => [name, parent]))
    .toEqual(
      expect.arrayContaining([
        ['Call', null],
        ['Shop', null],
        ['Eggs', ids['Shop']],
        ['Milk', ids['Shop']],
      ]),
    );
  await page.reload();
  await expect.poll(() => shown(page)).toEqual(order);

  // The Tasks page has the same order, and dragging too.
  await page.goto('/tasks');
  await expect.poll(() => shown(page)).toEqual(order);
  await drag(page, 'Shop', 40, 0);
  const nested = ['Call', '-Shop', '--Eggs', '--Milk'];
  await expect.poll(() => shown(page)).toEqual(nested);
  await drag(page, 'Shop', -40, 0);
  await expect.poll(() => shown(page)).toEqual(order);
  await expect(page).toHaveURL(/\/tasks$/);

  // Another sort order is remembered.
  const sort = page.locator('app-task-list .sort ion-select');
  await sort.click();
  await page.getByRole('radio', { name: 'Name' }).click();
  await expect(page.locator('app-task-tree')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('app-task-list h2')).toHaveText(['Call', 'Eggs', 'Milk', 'Shop']);

  // The page of a task has all its subtasks.
  await page.goto(`/tasks/${ids['Shop']}`);
  await expect.poll(() => shown(page)).toEqual(['Eggs', 'Milk']);
  await drag(page, 'Milk', 40, 0);
  await expect.poll(() => shown(page)).toEqual(['Eggs', '-Milk']);
});

test('finishing a task finishes and hides its subtasks', async ({ page }) => {
  const { tasks } = await openCategory(page, ['Shop', 'Milk < Shop', 'Fat-free < Milk', 'Call']);
  const all = ['Shop', '-Milk', '--Fat-free', 'Call'];
  await expect.poll(() => shown(page)).toEqual(all);
  const shop = page.getByRole('checkbox', { name: /“Shop”/ });
  await shop.click();
  await expect.poll(() => shown(page)).toEqual(['Shop', 'Call']);
  const statuses = async () =>
    Object.fromEntries((await tasks()).map(({ name, status }) => [name, status]));
  expect(await statuses()).toEqual({
    Shop: 'finished',
    Milk: 'finished',
    'Fat-free': 'finished',
    Call: 'active',
  });

  // Opened, they are crossed out.
  await page.getByRole('button', { name: 'Subtasks of “Shop”' }).click();
  await expect.poll(() => shown(page)).toEqual(['Shop', '-Milk', 'Call']);
  await expect(page.locator('.row.closing')).toHaveCount(0);
  await expect(page.locator('app-task-tree .name', { hasText: 'Milk' })).toHaveCSS(
    'text-decoration-line',
    'line-through',
  );

  // Reopened by mistake or not, everything is back.
  await shop.click();
  await expect.poll(() => shown(page)).toEqual(all);
  expect(new Set(Object.values(await statuses()))).toEqual(new Set(['active']));
});

test('subtasks are hidden one by one or all at once, and stay so', async ({ page }) => {
  await openCategory(page, ['Shop', 'Milk < Shop', 'Fat-free < Milk', 'Trip', 'Tent < Trip']);
  await expect.poll(() => shown(page)).toEqual(['Shop', '-Milk', '--Fat-free', 'Trip', '-Tent']);
  await page.getByRole('button', { name: 'Subtasks of “Milk”' }).click();
  const some = ['Shop', '-Milk', 'Trip', '-Tent'];
  await expect.poll(() => shown(page)).toEqual(some);
  await page.reload();
  await expect.poll(() => shown(page)).toEqual(some);

  await page.getByRole('button', { name: 'Hide subtasks' }).click();
  await expect.poll(() => shown(page)).toEqual(['Shop', 'Trip']);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Show subtasks' })).toBeVisible();
  await expect.poll(() => shown(page)).toEqual(['Shop', 'Trip']);
  await page.getByRole('button', { name: 'Show subtasks' }).click();
  await expect.poll(() => shown(page)).toEqual(some);
});

test('on the phone, moving a finger over tasks still scrolls and swipes', async ({ page }) => {
  test.skip(test.info().project.name !== 'mobile', 'touch only');
  const names = Array.from({ length: 25 }, (_, index) => `Task ${index}`);
  await openCategory(page, names);
  await page.goto('/tasks');
  const list = page.locator('app-task-list');
  const name = list.locator('.name', { hasText: /^Task 5$/ });
  await expect(name).toBeVisible();
  const client = await page.context().newCDPSession(page);
  const swipe = async (x: number, y: number) => {
    const box = (await name.boundingBox())!;
    const from = { x: 250, y: box.y + box.height / 2 };
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
    for (const part of [0.1, 0.25, 0.5, 0.75, 1]) {
      const touchPoints = [{ x: from.x + x * part, y: from.y + y * part }];
      await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints });
      await page.waitForTimeout(16);
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };

  const before = (await name.boundingBox())!.y;
  await swipe(0, -150);
  await expect.poll(async () => before - (await name.boundingBox())!.y).toBeGreaterThan(80);
  await swipe(-150, 0);
  const row = list.locator('.row', { has: page.getByText('Task 5', { exact: true }) });
  await row.locator('ion-item-option[color="danger"]').click();
  await page.locator('ion-alert').getByRole('button', { name: 'Delete' }).click();
  await expect(name).toHaveCount(0);
  await expect(page).toHaveURL(/\/tasks$/);
});
