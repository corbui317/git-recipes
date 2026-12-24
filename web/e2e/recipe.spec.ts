import { expect, test, type Page } from '@playwright/test';
import { signIn } from './helpers';

// Calls the api from the page, so the session cookie and origin are the browser's own.
const post = (page: Page, path: string, body: unknown = {}) =>
  page.evaluate(async ([path, body]) => (await fetch('/api' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).json(), [path, JSON.stringify(body)]);

const makeRecipe = async (page: Page, title: string) =>
  (await post(page, '/recipes', { title, servings: 4, ingredients: [{ quantity: 200, unit: 'g', item: 'flour' }], steps: [{ text: 'Mix.' }] })).id as number;

test('the Original opens fresh after its Fork', async ({ page }) => {
  await signIn(page);
  const original = await makeRecipe(page, 'Flatbread');
  const fork = (await post(page, `/recipes/${original}/fork`)).id;
  await page.goto(`/#/recipe/${fork}`);
  await page.getByLabel('Servings').fill('8');
  await page.getByRole('button', { name: /^#1 / }).click();
  await expect(page.getByRole('button', { name: 'View this version' })).toBeVisible();

  await page.getByRole('link', { name: 'Flatbread' }).click();
  await expect(page).toHaveURL(new RegExp(`recipe/${original}$`));
  await expect(page.getByLabel('Servings')).toHaveValue('4');
  await expect(page.getByRole('button', { name: 'View this version' })).toHaveCount(0);
});

test('incoming changes close with their Branch, and throwing one away asks first', async ({ page }) => {
  await signIn(page);
  const id = await makeRecipe(page, 'Dumplings');
  const one = (await post(page, `/recipes/${id}/branches`, { name: 'one' })).id;
  const two = (await post(page, `/recipes/${id}/branches`, { name: 'two' })).id;
  await page.goto(`/#/recipe/${id}?branch=${one}&tab=branches`);
  await page.getByRole('button', { name: 'Merge branch' }).click();
  await expect(page.getByRole('heading', { name: 'Incoming changes' })).toBeVisible();

  await page.getByLabel('Servings').fill('8');
  await page.getByRole('combobox').selectOption(String(two));
  await expect(page).toHaveURL(new RegExp(`branch=${two}`));
  await expect(page.getByRole('heading', { name: 'Incoming changes' })).toHaveCount(0);
  await expect(page.getByLabel('Servings')).toHaveValue('4');

  const throwAway = page.getByRole('button', { name: 'Throw away branch' });
  page.once('dialog', (d) => { expect(d.message()).toContain('Versions and Cook log entries'); d.dismiss(); });
  await throwAway.click();
  await expect(page.locator('#br')).toHaveValue(String(two));
  page.once('dialog', (d) => d.accept());
  await throwAway.click();
  await expect(page).toHaveURL(new RegExp(`recipe/${id}$`));
});

test('a missing recipe shows the error', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/recipe/999999');
  await expect(page.getByRole('status')).toHaveText(/not found/i);
});

test('a save beaten by another keeps what was typed and offers Save anyway', async ({ page }) => {
  await signIn(page);
  const id = await makeRecipe(page, 'Scones');
  await page.goto(`/#/edit/${id}`);
  await page.getByPlaceholder('Title').fill('My scones');
  await page.getByPlaceholder('Change note').fill('rename');
  // someone else saves while the editor is open
  await page.evaluate(async (id) => fetch(`/api/recipes/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ note: 'first', content: { title: 'Their scones', servings: 4, ingredients: [], steps: [] } }) }), id);

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('amy saved a newer version')).toBeVisible();
  await expect(page.getByPlaceholder('Title')).toHaveValue('My scones');
  await page.getByRole('button', { name: 'Save anyway' }).click();
  await expect(page.getByRole('heading', { name: 'My scones' })).toBeVisible();
});

test('a shared link opens only that recipe without an account, and stops when turned off', async ({ page, browser }) => {
  await signIn(page);
  const id = await makeRecipe(page, 'Focaccia');
  await page.goto(`/#/recipe/${id}`);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await page.getByRole('button', { name: 'Make a link' }).click();
  const link = await page.getByLabel('Copy this').inputValue();
  await expect(page.getByRole('link', { name: 'Email' })).toHaveAttribute('href', /^mailto:\?subject=Focaccia&body=http/);
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download JSON' }).click();
  expect((await saved).suggestedFilename()).toBe('focaccia.json');

  const guest = await (await browser.newContext()).newPage();
  await guest.goto(link);
  await expect(guest.getByRole('heading', { name: 'Focaccia' })).toBeVisible();
  await expect(guest.getByText('Mix.')).toBeVisible();
  await expect(guest.getByRole('navigation')).toHaveCount(0);

  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Turn off link' }).click();
  await expect(page.getByRole('button', { name: 'Make a link' })).toBeVisible();
  await guest.reload();
  await expect(guest.getByRole('status')).toHaveText(/turned off/);
});
