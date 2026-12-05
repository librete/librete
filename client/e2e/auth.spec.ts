import { expect, test } from '@playwright/test';

import { fill, navigate, PASSWORD, signUp } from './helpers';

test('register, confirm email, sign out and sign in again', async ({ page }) => {
  const email = await signUp(page, 'Jane');
  await expect(page.getByRole('heading', { name: 'Hello, Jane!' })).toBeVisible();

  await navigate(page, 'Settings');
  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/sign-in/);

  // Protected pages redirect to sign-in.
  await page.goto('/tasks');
  await expect(page).toHaveURL(/sign-in/);

  await fill(page, 'Email', email);
  await fill(page, 'Password', 'wrong-password');
  await page.getByRole('button', { name: 'Sign in' }).last().click();
  await expect(page.getByText(/password you specified are not correct|not correct/i)).toBeVisible();

  await fill(page, 'Password', PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).last().click();
  await expect(page).toHaveURL(/home/);

  // The session survives a reload.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Hello, Jane!' })).toBeVisible();
});

test('sign-up form validates input', async ({ page }) => {
  await page.goto('/sign-up');
  await fill(page, 'Email', 'not-an-email');
  await fill(page, 'Password', 'short');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('Enter a valid email address.')).toBeVisible();
  await expect(page.getByText('Use at least 8 characters.')).toBeVisible();
  await expect(page).toHaveURL(/sign-up/);
});
