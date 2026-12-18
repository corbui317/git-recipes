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

// The first account (amy, above) is the Admin: walk the Settings categories, search the log, and make a token.
test('settings categories, activity log and tokens', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Name').fill('amy');
  await page.getByLabel('Password').fill('a long enough password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();

  await page.goto('/#/settings');
  await expect(page).toHaveURL(/#\/settings\/profile$/);
  await page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/profile.png` : undefined });
  await page.getByRole('link', { name: 'Appearance' }).click();
  await page.getByLabel('Dark').check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.getByRole('link', { name: 'API tokens' }).click();
  await page.getByRole('button', { name: 'New token' }).click();
  await page.getByLabel('Token name').fill('script');
  await page.getByLabel('Recipes: see').check();
  await page.getByRole('button', { name: 'Make token' }).click();
  await expect(page.getByText("It won't be shown again")).toBeVisible();
  await expect(page.getByText('Recipes · See')).toBeVisible();
  await page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/tokens.png` : undefined });

  await page.getByRole('link', { name: 'Activity log' }).click();
  await expect(page.getByText('Signed up').first()).toBeVisible();
  await page.getByLabel('Search the log').fill('zzzz-nothing');
  await expect(page.getByText('Nothing matches.')).toBeVisible();
  await page.getByLabel('Search the log').fill('token');
  await page.getByText('Made an API token').click();
  await expect(page.getByText('token.create')).toBeVisible();
  await page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/log.png` : undefined });

  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/#/settings');
  await expect(page.getByRole('link', { name: 'Sign-in options' })).toBeVisible();
  await page.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/phone.png` : undefined });
  await page.getByRole('link', { name: 'Cooks' }).click();
  await expect(page.getByRole('link', { name: '‹ Settings' })).toBeVisible();
});
