import { expect, test } from '@playwright/test';

// Load, sign up the first Cook, make a recipe, sign out and back in, open the recipe.
test('sign in and open a recipe', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Good to see you' })).toBeVisible();
  await page.getByLabel('Name').fill('amy');
  await page.getByLabel('Password').fill('a long enough password');
  await page.getByRole('button', { name: 'Create the first account' }).click();

  await page.getByRole('button', { name: 'New recipe' }).click();
  // exact: the list's search box also has "titles" in its placeholder, and is still on screen for a moment
  await page.getByPlaceholder('Title', { exact: true }).fill('Pancakes');
  await page.getByLabel('Amount').fill('200');
  await page.getByLabel('Unit').fill('g');
  await page.getByLabel('Item').fill('flour');
  await page.getByLabel('Step').fill('Whisk everything together.');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Pancakes' })).toBeVisible();

  await page.getByRole('button', { name: 'Log out' }).click();
  await page.getByLabel('Name').fill('amy');
  await page.getByLabel('Password').fill('a long enough password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('link', { name: /Pancakes/ }).click();
  await expect(page.getByText('200 g')).toBeVisible();
  await expect(page.getByText('Whisk everything together.')).toBeVisible();
});
