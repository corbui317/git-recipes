import { expect, test } from '@playwright/test';

// What the page showed, in the CI log, when a step fails.
const seen: string[] = [];
test.beforeEach(async ({ page }) => {
  await page.exposeFunction('note', (m: string) => seen.push('page: ' + m));
  await page.addInitScript(() => {
    document.addEventListener('input', (e: any) => (window as any).note(`input event on ${e.target.name || e.target.placeholder} value=${JSON.stringify(e.target.value)} trusted=${e.isTrusted}`), true);
    new MutationObserver(() => { const t: any = document.querySelector('input[name=title]'); if (t && (window as any).__last !== t.value) { (window as any).__last = t.value; (window as any).note(`title now ${JSON.stringify(t.value)}`); } }).observe(document, { subtree: true, childList: true, attributes: true });
    setInterval(() => { const t: any = document.querySelector('input[name=title]'); if (t && (window as any).__last !== t.value) { (window as any).__last = t.value; (window as any).note(`title now ${JSON.stringify(t.value)} (poll)`); } }, 20);
  });
  page.on('response', (r) => seen.push(`${r.request().method()} ${r.url()} ${r.status()}`)); page.on('console', (m) => seen.push('console: ' + m.text())); page.on('framenavigated', (f) => seen.push('navigated: ' + f.url())); page.on('pageerror', (e) => seen.push('pageerror: ' + e.message)); });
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
