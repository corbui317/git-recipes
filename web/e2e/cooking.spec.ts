import { expect, test, type Page, type Route } from '@playwright/test';
import { signIn } from './helpers';

const fail = (r: Route) => r.fulfill({ status: 502, json: { error: 'the server is down' } });

async function makeRecipe(page: Page, title: string) {
  const res = await page.request.post('/api/recipes', { headers: { 'sec-fetch-site': 'same-origin' }, data: { title, servings: 4, ingredients: [{ qty: 2, item: 'eggs' }], steps: [{ text: 'Whisk.' }] } });
  expect(res.ok(), await res.text()).toBe(true);
  return (await res.json()).id as number;
}

test('Cook mode takes a new Servings number', async ({ page }) => {
  await signIn(page);
  const id = await makeRecipe(page, 'Omelette');
  await page.goto(`/#/cook/${id}?servings=`); // what the Recipe page sends when its box is empty
  await expect(page.getByLabel('How many servings?')).toHaveValue('4');
  await page.goto('/#/');
  await page.goto(`/#/cook/${id}`);
  const box = page.getByLabel('How many servings?');
  await expect(box).toHaveValue('4');
  await box.press('ControlOrMeta+a');
  await box.press('Backspace');
  await expect(box).toHaveValue('');
  await box.pressSequentially('6');
  await expect(box).toHaveValue('6');
  await page.getByRole('button', { name: 'Start cooking' }).click();
  await expect(page.getByText('for 6')).toBeVisible();
});

test('Save works once per press and keeps what was typed after a failure', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/new');
  let answer = () => {}, posts = 0;
  const held = new Promise<void>((done) => { answer = done; });
  await page.route('**/api/recipes', async (r) => { if (r.request().method() !== 'POST') return r.continue(); posts++; await held; await fail(r); });
  await page.getByPlaceholder('Title', { exact: true }).fill('Toast');
  await page.getByLabel('Item').fill('bread');
  const save = page.getByRole('button', { name: 'Save' });
  await save.click();
  await expect(save).toBeDisabled();
  await page.getByPlaceholder('Title', { exact: true }).press('Enter');
  answer();
  await expect(page.locator('#msg')).toHaveText('the server is down');
  await expect(save).toBeEnabled();
  await expect(page.getByPlaceholder('Title', { exact: true })).toHaveValue('Toast');
  expect(posts).toBe(1);
});

test('search ignores a late older answer and shows a failed one', async ({ page }) => {
  await signIn(page);
  await makeRecipe(page, 'Apple pie');
  await makeRecipe(page, 'Apricot jam');
  await page.goto('/#/');
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route('**/api/recipes?q=Ap', async (r) => { await held; await r.continue(); });
  const search = page.getByPlaceholder(/Search titles/);
  const asked = page.waitForRequest('**/api/recipes?q=Ap');
  await search.fill('Ap');
  await asked;
  await search.fill('Apple');
  await expect(page.getByRole('link', { name: /Apricot jam/ })).toHaveCount(0);
  const late = page.waitForResponse('**/api/recipes?q=Ap');
  release();
  await (await late).finished();
  await expect(page.getByRole('link', { name: /Apple pie/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Apricot jam/ })).toHaveCount(0);

  await page.route('**/api/recipes?q=zz', fail);
  await search.fill('zz');
  await expect(page.locator('#msg')).toHaveText('the server is down');
});

test('a screen that cannot load says why', async ({ page }) => {
  await signIn(page);
  for (const path of ['cook/999999', 'edit/999999']) {
    await page.goto(`/#/${path}`);
    await expect(page.getByRole('status'), path).not.toHaveText('');
  }
  for (const [path, url] of [['shopping', '**/api/shopping'], ['', '**/api/categories']]) {
    await page.route(url, fail);
    await page.goto(`/#/${path}`);
    await expect(page.getByRole('status'), path || 'list').toHaveText('the server is down');
  }
});

test('the Shopping list and Import keep what was typed after a failure', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/shopping');
  await page.route('**/api/shopping/items', fail);
  await page.getByPlaceholder('Add an item').fill('oat milk');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.locator('#msg')).toHaveText('the server is down');
  await expect(page.getByPlaceholder('Add an item')).toHaveValue('oat milk');
  await page.unroute('**/api/shopping/items');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByPlaceholder('Add an item')).toHaveValue('');
  await expect(page.locator('#msg')).toHaveText('');

  await page.goto('/#/import');
  await page.route('**/api/import', fail);
  await page.getByPlaceholder('Address of a recipe page').fill('https://example.com/soup');
  await page.getByRole('button', { name: 'Import' }).click();
  await expect(page.locator('#msg')).toHaveText('the server is down');
  await expect(page.getByPlaceholder('Address of a recipe page')).toHaveValue('https://example.com/soup');
});
