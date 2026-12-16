import { expect, test } from '@playwright/test';

// What the page showed, in the CI log, when a step fails.
const seen: string[] = [];
test.beforeEach(({ page }) => { page.on('response', (r) => seen.push(`${r.request().method()} ${r.url()} ${r.status()}`)); page.on('console', (m) => seen.push('console: ' + m.text())); page.on('framenavigated', (f) => seen.push('navigated: ' + f.url())); page.on('pageerror', (e) => seen.push('pageerror: ' + e.message)); });
test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus) return;
  const form = await page.evaluate(() => [...document.querySelectorAll('form#f input, form#f textarea')].map((e: any) => `${e.name || e.getAttribute('aria-label')}=${JSON.stringify(e.value)} ${e.validationMessage}`)).catch(() => []);
  console.log('PAGE AT FAILURE:', form.join('\n'), '\n' + seen.join('\n'), page.url(), '\n' + (await page.locator('body').innerText()));
});

// Load, sign up the first Cook, make a recipe, sign out and back in, open the recipe.
test('sign in and open a recipe', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Good to see you' })).toBeVisible();
  await page.getByLabel('Name').fill('amy');
  await page.getByLabel('Password').fill('a long enough password');
  await page.getByRole('button', { name: 'Create the first account' }).click();

  await page.getByRole('button', { name: 'New recipe' }).click();
  await page.getByPlaceholder('Title').fill('Pancakes');
  await expect(page.getByPlaceholder('Title')).toHaveValue('Pancakes');
  await page.getByLabel('Amount').fill('200');
  await page.getByLabel('Unit').fill('g');
  await page.getByLabel('Item').fill('flour');
  await page.getByLabel('Step').fill('Whisk everything together.');
  await expect(page.getByPlaceholder('Title')).toHaveValue('Pancakes');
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
