import { expect, test } from '@playwright/test';

import { navigate, signUp } from './helpers';

const FILE = {
  name: 'work.ics',
  mimeType: 'text/calendar',
  buffer: Buffer.from(
    [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Example//Calendar//EN',
      'BEGIN:VEVENT',
      'UID:conference@example.com',
      'SUMMARY:Conference',
      'LOCATION:Plovdiv',
      'DTSTART:20350502T070000Z',
      'DTEND:20350502T150000Z',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:standup@example.com',
      'SUMMARY:Stand-up',
      'DTSTART:20350507T070000Z',
      'DTEND:20350507T071500Z',
      'RRULE:FREQ=WEEKLY;BYDAY=MO',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:cancelled@example.com',
      'SUMMARY:Cancelled party',
      'DTSTART:20350503T070000Z',
      'STATUS:CANCELLED',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'),
  ),
};

test('import a calendar file after checking its events', async ({ page }) => {
  await signUp(page);
  await navigate(page, 'Settings');
  await page.locator('app-settings ion-button', { hasText: 'Choose a file' }).click();
  await expect(page).toHaveURL(/\/import$/);

  const main = page.locator('app-import');
  const file = main.locator('input[type="file"]');
  await file.setInputFiles({
    name: 'letter.ics',
    mimeType: 'text/calendar',
    buffer: Buffer.from('Hello'),
  });
  await expect(main.getByRole('alert')).toContainText('not a valid calendar');

  await file.setInputFiles(FILE);
  await expect(main.getByText('2 new events')).toBeVisible();
  await expect(main.locator('ion-item', { hasText: 'Cancelled party' })).toContainText(
    'Can’t be imported',
  );
  await main.getByRole('button', { name: 'Import 2 events' }).click();

  await expect(page).toHaveURL(/\/events$/);
  await expect(page.getByText('2 events imported')).toBeVisible();
  const events = page.locator('app-event-list');
  await expect(events.locator('ion-item', { hasText: 'Conference' })).toContainText('Plovdiv');
  await expect(events.locator('ion-item', { hasText: 'Stand-up' })).toBeVisible();

  // The same file again: nothing is added twice.
  await page.goto('/import');
  await file.setInputFiles(FILE);
  await expect(main.getByText('There is nothing new')).toBeVisible();
  await expect(main.getByRole('button', { name: /^Import/ })).toHaveCount(0);
});
