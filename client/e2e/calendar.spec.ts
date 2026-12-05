import { expect, Page, test } from '@playwright/test';

import { API_URL, fill, navigate, sessionToken, signUp } from './helpers';

const pad = (value: number) => String(value).padStart(2, '0');
/** "YYYY-MM-DD" of a local date. */
const day = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Today at the given local hour. */
function todayAt(hour: number): Date {
  const date = new Date();
  date.setHours(hour, 0, 0, 0);
  return date;
}

/** Talks to the API directly (setting up data as another device would). */
async function api(page: Page) {
  const headers = { 'X-Session-Token': await sessionToken(page) };
  const categories = await (
    await page.request.get(`${API_URL}/api/categories/`, { headers })
  ).json();
  const work = categories.results.find((c: { name: string }) => c.name === 'Work');
  return {
    work: work.id as number,
    createEvent: async (name: string, start: Date, hours = 1) =>
      (
        await page.request.post(`${API_URL}/api/events/`, {
          headers,
          data: {
            name,
            category: work.id,
            start_date: start.toISOString(),
            end_date: new Date(start.getTime() + hours * 3_600_000).toISOString(),
          },
        })
      ).json(),
    get: async (path: string) =>
      (await page.request.get(`${API_URL}/api/${path}/`, { headers })).json(),
  };
}

async function showView(page: Page, name: 'Month' | 'Week' | 'Day' | 'Agenda') {
  await page.locator('app-calendar ion-segment-button', { hasText: name }).click();
}

/** The centre of today's column at the given time (day/week views). */
async function slotPoint(page: Page, time: string) {
  const calendar = page.locator('full-calendar');
  const slot = calendar.locator(`[data-time="${time}"]`).first();
  await slot.scrollIntoViewIfNeeded();
  const row = (await slot.boundingBox())!;
  const column = (await calendar
    .locator(`[role="cell"][data-date="${day(new Date())}"]`)
    .last()
    .boundingBox())!;
  return { x: column.x + column.width / 2, y: row.y + row.height / 2 };
}

test.beforeEach(async ({ page }) => {
  await signUp(page);
});

test('calendar: tap an empty slot to create an event there', async ({ page }) => {
  await navigate(page, 'Calendar');
  await expect(page).toHaveURL(/\/calendar/);
  await showView(page, 'Day');
  const point = await slotPoint(page, '14:00:00');
  await page.mouse.click(point.x, point.y + 2);

  await expect(page).toHaveURL(/events\/new\?start=/);
  const date = day(new Date());
  await expect(page.locator('ion-input[formcontrolname="start_date"] input')).toHaveValue(
    `${date}T14:00`,
  );
  await expect(page.locator('ion-input[formcontrolname="end_date"] input')).toHaveValue(
    `${date}T15:00`,
  );
  await fill(page, 'Name', 'Dentist');
  await page.locator('ion-select[formcontrolname="category"]').click();
  await page.getByRole('radio', { name: 'Personal' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('main').getByRole('heading', { name: 'Dentist' })).toBeVisible();

  // Back on the calendar (it remembers the day view), the new event is there.
  await page.goto('/calendar');
  await expect(page.locator('app-calendar ion-segment-button.segment-button-checked')).toHaveText(
    'Day',
  );
  const entry = page.locator('full-calendar .entry-event', { hasText: 'Dentist' });
  await expect(entry).toBeVisible();

  // Tapping it opens the event.
  await entry.click();
  await expect(page).toHaveURL(/events\/\d+$/);
  await expect(page.getByRole('main').getByRole('heading', { name: 'Dentist' })).toBeVisible();
});

test('calendar: drag an event to reschedule it', async ({ page }) => {
  const server = await api(page);
  const created = await server.createEvent('Standup', todayAt(10));

  await page.goto('/calendar');
  await showView(page, 'Day');
  const entry = page.locator('full-calendar .entry-event', { hasText: 'Standup' });
  await expect(entry).toBeVisible();

  const from = await slotPoint(page, '10:00:00');
  const to = await slotPoint(page, '13:00:00');
  const box = (await entry.boundingBox())!;
  const start = { x: box.x + box.width / 2, y: box.y + 8 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (let step = 1; step <= 10; step++) {
    await page.mouse.move(start.x, start.y + ((to.y - from.y) * step) / 10);
  }
  await page.mouse.up();

  await expect(page.locator('ion-toast', { hasText: 'Saved' })).toBeVisible();
  await expect
    .poll(async () => {
      const event = await server.get(`events/${created.id}`);
      return [new Date(event.start_date).getHours(), new Date(event.end_date).getHours()];
    })
    .toEqual([13, 14]);
});

test('calendar: offline, it shows the events stored on the device', async ({ page }) => {
  const server = await api(page);
  await server.createEvent('Planning', todayAt(9));
  await page.goto('/calendar');
  await showView(page, 'Agenda');
  await expect(page.locator('full-calendar .entry-event', { hasText: 'Planning' })).toBeVisible();
  await page.waitForLoadState('networkidle');

  // The API goes down and the app is restarted.
  await page.route('**/api/**', (route) => route.fulfill({ status: 503, body: 'down' }));
  await page.route('**/_allauth/**', (route) => route.fulfill({ status: 503, body: 'down' }));
  await page.reload();

  await expect(page.locator('.offline-banner')).toContainText('Server unavailable');
  await expect(page.locator('app-calendar .local-notice')).toContainText('stored on this device');
  await expect(page.locator('full-calendar .entry-event', { hasText: 'Planning' })).toBeVisible();
  await page.unrouteAll();
});

test('category colours show in lists and in the calendar', async ({ page }) => {
  const server = await api(page);
  // Ongoing, so it is both in the upcoming events and in today's agenda.
  await server.createEvent('Review', new Date(Date.now() - 30 * 60_000), 2);

  await page.goto(`/categories/${server.work}/edit`);
  await expect(page.getByLabel('Name').first()).toHaveValue('Work');
  await page.getByRole('radio', { name: 'Red', exact: true }).check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('main').getByRole('heading', { name: 'Work' })).toBeVisible();
  await expect
    .poll(async () => (await server.get(`categories/${server.work}`)).color)
    .toBe('#d32f2f');

  await navigate(page, 'Categories');
  const row = page
    .locator('app-category-list app-swipe-item', { hasText: 'Work' })
    .locator('ion-item');
  await expect(row).toHaveClass(/colored/);
  await expect(row).toHaveCSS('--category-color', '#d32f2f');

  await navigate(page, 'Events');
  const eventRow = page.locator('app-event-list app-swipe-item', { hasText: 'Review' });
  await expect(eventRow.locator('ion-item')).toHaveCSS('--category-color', '#d32f2f');

  await navigate(page, 'Calendar');
  await showView(page, 'Agenda');
  // Near midnight the event spans two days and the agenda shows it twice.
  const entry = page.locator('full-calendar .entry-event', { hasText: 'Review' }).first();
  await expect(entry).toHaveCSS('--fc-event-color', '#d32f2f');
});
