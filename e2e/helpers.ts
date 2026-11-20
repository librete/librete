import { expect, Page } from '@playwright/test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const mailDir = resolve('e2e/.mail');
export const PASSWORD = 'correct-horse-battery-staple';

let counter = 0;
export function uniqueEmail(): string {
  counter += 1;
  return `user-${Date.now()}-${counter}@example.com`;
}

/** Reads the newest code (ABCD-EFGH) emailed to `email` by the API. */
export async function readCode(email: string): Promise<string> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const files = readdirSync(mailDir)
      .map((name) => join(mailDir, name))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      // A file can hold several messages; use the last one addressed to `email`.
      const messages = content.split(/^-{20,}$/m).filter((m) => m.includes(`To: ${email}`));
      const match = messages.at(-1)?.match(/^\s*([A-Z0-9]{4}-[A-Z0-9]{4})\s*$/m);
      if (match) return match[1];
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`No code emailed to ${email}`);
}

/** Fills an Ionic input by its visible label. */
export async function fill(page: Page, label: string | RegExp, value: string) {
  await page.getByLabel(label).first().fill(value);
}

/** Registers a new account through the UI and confirms the email; ends on the home page. */
export async function signUp(page: Page, firstName = 'Jane'): Promise<string> {
  const email = uniqueEmail();
  await page.goto('/sign-up');
  await fill(page, 'Email', email);
  await fill(page, 'Password', PASSWORD);
  await fill(page, 'First name', firstName);
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page).toHaveURL(/verify-email/);
  await fill(page, 'Code', await readCode(email));
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page).toHaveURL(/\/home/);
  return email;
}

/** Opens a page from the side menu (works on phone and desktop layouts). */
export async function navigate(page: Page, name: string) {
  // Phone layout: the menu is a drawer (and detail pages have no menu button), so open it
  // directly. Right after a navigation the drawer is still closing while `isOpen()` reports
  // true, so first wait until it is closed, then open it (`open()` resolves once the
  // animation ends). On desktop the split pane always shows the menu.
  await page.evaluate(async () => {
    const menu = document.querySelector('ion-menu');
    if (!menu || menu.classList.contains('menu-pane-visible')) return;
    for (let i = 0; i < 50 && (await menu.isOpen()); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await menu.open();
  });
  await page.locator('ion-menu ion-item', { hasText: name }).first().click();
}

export const API_URL = 'http://127.0.0.1:8000';

/** The signed-in user's session token, read from the app's storage. */
export async function sessionToken(page: Page): Promise<string> {
  const raw = await page.evaluate(
    () => Object.entries(localStorage).find(([key]) => key.includes('session_token'))?.[1] ?? '',
  );
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === 'string' ? parsed : raw;
  } catch {
    return raw;
  }
}
