import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

// Sign in, make a recipe, sign out and back in, open the recipe.
test('sign in and open a recipe', async ({ page }) => {
  await signIn(page);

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
  await expect(page.getByRole('heading', { name: 'Good to see you' })).toBeVisible();
  await signIn(page);
  await page.getByRole('link', { name: /Pancakes/ }).click();
  await expect(page.getByText('200 g')).toBeVisible();
  await expect(page.getByText('Whisk everything together.')).toBeVisible();
});

// The first account (amy, above) is the Admin: walk the Settings categories, search the log, and make a token.
test('settings categories, activity log and tokens', async ({ page }) => {
  await signIn(page);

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

test('a failed opening load offers Retry, not sign-in', async ({ page }) => {
  await signIn(page);
  await page.route('**/api/me', (r) => r.fulfill({ status: 502, body: 'Bad Gateway' }));
  await page.reload();
  await expect(page.getByText("Can't reach the server")).toBeVisible();
  await expect(page.getByLabel('Password')).toHaveCount(0);
  await page.unroute('**/api/me');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
});

test('an expired session keeps what was typed, and the next page load asks to sign in', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/settings/categories');
  await page.getByLabel('New category').fill('Soups');
  await page.context().clearCookies();
  await page.getByRole('button', { name: 'Add category' }).click();
  await expect(page.getByRole('status')).toHaveText('login required');
  await expect(page.getByLabel('New category')).toHaveValue('Soups');
  await page.getByRole('link', { name: 'API tokens' }).click();
  await expect(page.getByRole('heading', { name: 'Good to see you' })).toBeVisible();
});

test('a failed search can be retried as typed', async ({ page }) => {
  await signIn(page);
  await page.route('**/api/recipes?q=*', (r) => r.fulfill({ status: 502, body: 'Bad Gateway' }));
  const box = page.getByRole('searchbox');
  await box.fill('pancakes');
  await expect(page.locator('#msg')).not.toBeEmpty();
  await page.unroute('**/api/recipes?q=*');
  await box.press('Enter');
  await expect(page.locator('#msg')).toBeEmpty();
});

// The phone browser's toolbar takes the first theme-color that applies: it must be the page's own background, whatever the Cook and the device say.
test('the browser toolbar follows the theme', async ({ page }) => {
  const toolbarIsPage = (color: string) => expect.poll(() => page.evaluate(() => {
    const meta = [...document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]')].find((m) => matchMedia(m.media).matches);
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = meta?.content ?? '';
    const toolbar = getComputedStyle(probe).color;
    probe.remove();
    return [toolbar, getComputedStyle(document.body).backgroundColor];
  })).toEqual([color, color]);
  const cream = 'rgb(248, 243, 234)', dark = 'rgb(26, 21, 17)';

  await page.emulateMedia({ colorScheme: 'dark' });
  await signIn(page);
  await page.goto('/#/settings/appearance');
  await page.getByLabel('Match device').check();
  await toolbarIsPage(dark);
  await page.getByLabel('Light').check();
  await toolbarIsPage(cream);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByLabel('Dark').check();
  await toolbarIsPage(dark);
  await page.reload();
  await toolbarIsPage(dark);
  await page.getByLabel('Match device').check();
  await toolbarIsPage(cream);
});
