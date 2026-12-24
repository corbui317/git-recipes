import { expect, test, type Page } from '@playwright/test';
import { signIn } from './helpers';

const same = { 'sec-fetch-site': 'same-origin' };
async function makeRecipe(page: Page, title: string) {
  const res = await page.request.post('/api/recipes', { headers: same, data: {
    title, servings: 3, ingredients: [{ qty: 2, item: 'eggs' }, { text: 'a pinch', item: 'salt' }, { qty: 200, unit: 'g', item: 'flour' }], steps: [{ text: 'Whisk.' }, { text: 'Rest.' }, { text: 'Fry.' }],
  } });
  expect(res.ok(), await res.text()).toBe(true);
  return (await res.json()).id as number;
}
const current = (page: Page) => page.locator('li[aria-current=step]');
async function cook(page: Page, id: number, servings: string) {
  await page.goto(`/#/cook/${id}?servings=${servings}`);
  await page.getByRole('button', { name: 'Start cooking' }).click();
  await expect(current(page)).toContainText('Whisk.');
}

test('keys move and tick, and the place is kept over a reload', async ({ page }) => {
  await signIn(page);
  const id = await makeRecipe(page, 'Keys pancakes');
  await cook(page, id, '3');
  await expect(page.locator('nav')).toBeHidden();
  await page.keyboard.press('ArrowRight');
  await expect(current(page)).toContainText('Rest.');
  await expect(page.getByLabel('Step 1 done')).toBeChecked();
  await page.keyboard.press('ArrowLeft');
  await expect(current(page)).toContainText('Whisk.');
  await expect(page.getByLabel('Step 1 done')).toBeChecked();
  await page.keyboard.press(' ');
  await expect(page.getByLabel('Step 1 done')).not.toBeChecked();
  await page.keyboard.press(' ');
  await expect(current(page)).toContainText('Rest.');
  await page.getByLabel('Step 3 done').focus();
  await page.keyboard.press(' '); // the focused box only
  await expect(page.getByLabel('Step 3 done')).toBeChecked();
  await expect(page.getByLabel('Step 2 done')).not.toBeChecked();
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog')).toContainText('Shortcuts');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(current(page)).toContainText('Rest.');
  await page.getByText('eggs').click();

  await page.reload();
  await page.getByRole('button', { name: 'Carry on' }).click();
  await expect(current(page)).toContainText('Rest.');
  await expect(page.getByRole('checkbox', { name: /eggs/ })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(page.locator('nav')).toBeVisible(); // the Recipe page is up
  await page.goto(`/#/cook/${id}`);
  await page.getByRole('button', { name: 'Start again' }).click();
  await expect(page.getByLabel('How many servings?')).toBeVisible();
});

test('a change made while cooking is saved as a branch, then changed again, and logged on it', async ({ page }) => {
  await signIn(page);
  const id = await makeRecipe(page, 'Branch pancakes');
  await cook(page, id, '4');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('f');
  const eggs = page.getByLabel('Amount').first();
  await expect(eggs).toHaveValue('2.67');
  await eggs.fill('5');
  await eggs.press('f'); // typing, not a shortcut
  await eggs.fill('5');
  await page.reload();
  await page.getByRole('button', { name: 'Carry on' }).click();
  await expect(page.getByLabel('Amount').first()).toHaveValue('5');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Keep editing' })).toBeFocused();
  await page.keyboard.press('Enter'); // keeps the change
  await expect(page.getByLabel('Amount').first()).toHaveValue('5');
  await page.getByRole('button', { name: 'Save…' }).click();
  await expect(page.getByRole('button', { name: 'Save and carry on' })).toBeFocused();
  await expect(page.getByRole('radio', { name: /Save as a branch/ })).toBeChecked();
  await page.getByRole('button', { name: 'Save and carry on' }).click();
  await expect(page.getByText(/Branch: Cooked/)).toBeVisible();
  await expect(page).toHaveURL(/branch=\d+/);
  await expect(current(page)).toContainText('Rest.');
  await expect(page.getByLabel('Step 1 done')).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /5 eggs/ })).toBeVisible();

  await page.getByRole('button', { name: 'Change', exact: true }).click();
  await page.getByLabel('Step', { exact: true }).nth(2).fill('Fry gently.');
  await page.getByRole('button', { name: 'Save…' }).click();
  await expect(page.getByRole('radio')).toHaveCount(0);
  // someone else saves to the Branch first: told who, then save anyway
  const line = Number(new URL(page.url().replace('/#', '')).searchParams.get('branch'));
  const theirs = (await (await page.request.get(`/api/recipes/${id}?branch=${line}`)).json()).content;
  await page.request.put(`/api/recipes/${id}`, { headers: same, data: { content: theirs, note: 'theirs', branch: line } });
  await page.getByRole('button', { name: 'Save and carry on' }).click();
  await expect(page.getByRole('dialog')).toContainText('amy saved a newer version');
  await page.getByRole('button', { name: 'Save anyway' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const branch = Number(new URL(page.url().replace('/#', '')).searchParams.get('branch'));
  const versions = await (await page.request.get(`/api/recipes/${id}/versions?branch=${branch}`)).json();
  expect(versions).toHaveLength(4);
  const changes = await (await page.request.get(`/api/recipes/${id}/compare?from=${versions[3].id}&to=${versions[2].id}`)).json();
  expect(changes.changes).toHaveLength(1);
  expect(changes.changes[0].to.qty).toBe(3.75);

  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.getByPlaceholder(/how did it go/).fill('good');
  await page.getByRole('button', { name: 'Add to Cook log' }).click();
  await expect(page).toHaveURL(new RegExp(`/recipe/${id}`));
  const log = await (await page.request.get(`/api/recipes/${id}/cooklog`)).json();
  expect(log[0].versionId).toBe(versions[0].id);
});

test("someone else's recipe is forked mid-cook, on a phone with tabs", async ({ page, browser }) => {
  await signIn(page);
  const id = await makeRecipe(page, 'Shared pancakes');
  const invite = await (await page.request.post('/api/invites', { headers: same, data: {} })).json();
  const phone = await browser.newContext({ viewport: { width: 375, height: 700 }, hasTouch: true, isMobile: true });
  const bob = await phone.newPage();
  await bob.request.post('/api/signup', { headers: same, data: { name: 'bob', password: 'a long enough password', invite: invite.token } });
  await cook(bob, id, '3');
  await expect(bob.getByRole('button', { name: 'Keyboard shortcuts' })).toBeHidden();
  await expect(bob.getByRole('checkbox', { name: /eggs/ })).toBeHidden();
  await bob.getByRole('tab', { name: 'Ingredients' }).click();
  await bob.getByRole('checkbox', { name: /eggs/ }).check();
  await bob.getByRole('tab', { name: 'Steps' }).click();
  await bob.getByRole('button', { name: 'Next →' }).click();
  await bob.getByRole('button', { name: 'Fork', exact: true }).click();
  await bob.getByLabel('Step', { exact: true }).first().fill('Whisk well.');
  await bob.getByRole('button', { name: 'Save…' }).click();
  await bob.getByLabel('Fork title').fill('Bob pancakes');
  await bob.getByRole('button', { name: 'Save and carry on' }).click();
  await expect(bob.getByText('Your fork: Bob pancakes')).toBeVisible();
  await expect(bob).not.toHaveURL(new RegExp(`/cook/${id}$`));
  await expect(current(bob)).toContainText('Rest.');
  await expect(bob.getByLabel('Step 1 done')).toBeChecked();
  expect(await bob.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await bob.reload();
  await bob.getByRole('button', { name: 'Carry on' }).click();
  await expect(bob.getByText('Your fork: Bob pancakes')).toBeVisible();
  await phone.close();
});

test('removing the current Step keeps your position; with no Steps a phone opens on Ingredients', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 375, height: 700 });
  const id = await makeRecipe(page, 'Short pancakes');
  await cook(page, id, '3');
  await page.getByRole('button', { name: 'Next →' }).click();
  await page.getByRole('button', { name: 'Fork or branch' }).click();
  await page.getByRole('button', { name: 'Remove' }).nth(1).click(); // Rest, the current Step (the Ingredients tab is hidden)
  await page.getByRole('button', { name: 'Save…' }).click();
  await page.getByRole('button', { name: 'Save and carry on' }).click();
  await expect(current(page)).toContainText('Fry.');

  const res = await page.request.post('/api/recipes', { headers: same, data: { title: 'No steps', servings: 1, ingredients: [{ item: 'ice' }], steps: [] } });
  await page.goto(`/#/cook/${(await res.json()).id}`);
  await page.getByRole('button', { name: 'Start cooking' }).click();
  await expect(page.getByRole('checkbox', { name: 'ice' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Carry on' }).click();
  await expect(page.getByRole('checkbox', { name: 'ice' })).toBeVisible();
});
