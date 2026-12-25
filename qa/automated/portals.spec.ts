import { expect, test } from '@playwright/test';
import { account, fillSignIn, linkMailedTo, Role, signIn } from './support';

const titles: Record<Role, string> = { admin: 'Administrator', coach: 'Coach', parent: 'Parent or guardian', player: 'Player' };

for (const role of Object.keys(titles) as Role[]) {
  test(`${role} lands in the ${role} portal`, async ({ page }) => {
    await signIn(page, role);
    await expect(page.getByText(`${titles[role]} at Titian Academy`)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Administrators' })).toHaveCount(role === 'admin' ? 1 : 0);
    await page.getByRole('button', { name: 'Sign out of this device' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in to your academy' })).toBeVisible();
  });
}

test('a reload keeps the session; signing out ends it', async ({ page }) => {
  await signIn(page, 'coach');
  await page.reload();
  await expect(page.getByRole('heading', { name: account('coach').fullName })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out of this device' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to your academy' })).toBeVisible();
  await page.goto('/home');
  await expect(page.getByRole('heading', { name: 'Sign in to your academy' })).toBeVisible();
});

test('"Remember me" decides whether a new tab is signed in', async ({ page, context }) => {
  await signIn(page, 'parent');
  const other = await context.newPage();
  await other.goto('/');
  await other.getByRole('banner').getByRole('button', { name: 'Sign in' }).click();
  await expect(other.getByRole('heading', { name: 'Sign in to your academy' })).toBeVisible();
  const { email, password, fullName } = account('parent');
  await other.getByRole('checkbox', { name: 'Remember me on this device' }).click();
  await fillSignIn(other, 'titan', email, password);
  await expect(other.getByRole('heading', { name: fullName })).toBeVisible();
  const third = await context.newPage();
  await third.goto('/');
  await expect(third.getByRole('heading', { name: fullName })).toBeVisible();
});

test('wrong details, a lockout and an unknown academy are each explained', async ({ page }) => {
  await page.goto('/sign-in');
  const ghost = `ghost-${Date.now()}-${test.info().project.name}@titan.test`;
  for (let i = 0; i < 5; i++) {
    const answered = page.waitForResponse((r) => r.url().endsWith('/login') && r.request().method() === 'POST');
    await fillSignIn(page, 'titan', ghost, 'not-the-password');
    expect((await answered).status()).toBe(401);
    await expect(page.getByRole('alert')).toHaveText('Those sign-in details are not right.');
  }
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Too many attempts. Try again in 15 minutes');
  await fillSignIn(page, 'nobody', ghost, 'not-the-password');
  await expect(page.getByRole('alert')).toContainText(/academy/i);
});

test('an admin adds a parent, who opens the email, sets a password and signs in', async ({ page, browser }) => {
  const email = `parent-${Date.now()}-${test.info().project.name}@titan.test`;
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Parents' }).click();
  await page.getByRole('button', { name: 'Add a parent' }).click();
  await page.getByLabel('Full name').fill('Hana Mostafa');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Add and send link' }).click();
  await expect(page.getByText(`${email} was added.`)).toBeVisible();

  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(await linkMailedTo(email));
  await visitor.getByLabel('New password').fill('a-long-new-password');
  await visitor.getByRole('button', { name: 'Save password' }).click();
  await expect(visitor.getByText('Your password is saved.')).toBeVisible();
  await expect(visitor.getByLabel('Academy code')).toHaveValue('titan');
  await fillSignIn(visitor, 'titan', email, 'a-long-new-password');
  await expect(visitor.getByRole('heading', { name: 'Hana Mostafa' })).toBeVisible();
  await visitor.context().close();
});

test('a dropped connection keeps the session and offers a retry', async ({ page }) => {
  await signIn(page, 'player');
  await page.route('**/v1/**', (route) => route.abort());
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Not connected' })).toBeVisible();
  await page.unroute('**/v1/**');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: account('player').fullName })).toBeVisible();
});

test('two tabs that both need new tokens stay signed in', async ({ page, context, browser }) => {
  // Two other sessions, so that each tab has a "Sign out" row to press.
  const elsewhere = await browser.newContext();
  for (let i = 0; i < 2; i++) await signIn(await elsewhere.newPage(), 'parent');
  await elsewhere.close();

  const { email, password, fullName } = account('parent');
  await page.goto('/sign-in');
  await page.getByRole('checkbox', { name: 'Remember me on this device' }).click();
  await fillSignIn(page, 'titan', email, password);
  await expect(page.getByRole('heading', { name: fullName })).toBeVisible();
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByRole('heading', { name: fullName })).toBeVisible();

  // Both tabs now hold the same tokens in memory. Refusing one request stands in for an expired access token.
  for (const tab of [page, other]) {
    await tab.getByRole('button', { name: 'Account and devices' }).click();
    let refused = false;
    await tab.route('**/v1/auth/sessions/*', (route) => {
      if (refused || route.request().method() !== 'DELETE') return route.continue();
      refused = true;
      return route.fulfill({ status: 401, json: { message: 'expired' }, headers: { 'Access-Control-Allow-Origin': '*' } });
    });
    const ended = tab.waitForResponse((r) => r.request().method() === 'DELETE' && r.status() !== 401);
    await tab.getByRole('button', { name: 'Sign out', exact: true }).first().click();
    expect((await ended).status()).toBe(204);
  }
  for (const tab of [page, other]) {
    await tab.goto('/');
    await expect(tab.getByRole('heading', { name: fullName })).toBeVisible();
  }
});

test('an academy code in a link cannot redirect a password to another server', async ({ page }) => {
  const contacted: string[] = [];
  page.on('request', (r) => contacted.push(new URL(r.url()).hostname));
  await page.goto('/set-password?academy=evil.example%2F#aaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  await page.getByLabel('New password').fill('a-long-new-password');
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByRole('alert')).toContainText('not a valid academy code');
  expect(contacted.filter((h) => h.includes('evil'))).toEqual([]);
});

test('an idle screen signs itself out and hides what was on it', async ({ page }) => {
  await page.clock.install();
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Coaches' }).click();
  await expect(page.getByText(account('coach').email)).toBeVisible();
  await page.clock.fastForward('31:00');
  await expect(page.getByRole('heading', { name: 'Sign in to your academy' })).toBeVisible();
  await expect(page.getByText('You were signed out after 30 minutes without activity.')).toBeVisible();
  await expect(page.getByText(account('coach').email)).toHaveCount(0);
});

test('an unreachable academy does not trap a signed-in person', async ({ page }) => {
  await signIn(page, 'player');
  await page.route('**/v1/**', (route) => route.abort());
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in to a different academy' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to your academy' })).toBeVisible();
});
