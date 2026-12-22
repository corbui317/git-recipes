import { expect, type Page } from '@playwright/test';

// Signs in as the one test Cook, making that account first if this spec is the first to run.
export async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('Name').fill('amy');
  await page.getByLabel('Password').fill('a long enough password');
  await page.getByRole('button', { name: /^(Create the first account|Log in)$/ }).click();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
}
