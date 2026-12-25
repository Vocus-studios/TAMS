import { expect, Page, test } from '@playwright/test';

/** The public website: no account needed. */
const sports = ['Swimming', 'Running', 'Football', 'Basketball', 'Volleyball', 'Tennis', 'Fitness'];
const open = async (page: Page) => {
  await page.goto('/');
  await expect(page.locator('.wheel')).toBeVisible();
};
/** A point on the wheel, clockwise from the top in sevenths, `far` out of the middle (the rim is 0.5). */
const on = async (page: Page, seventh: number, far = 0.33) => {
  const box = (await page.locator('.wheel').boundingBox())!;
  const a = (seventh / 7) * 2 * Math.PI - Math.PI / 2;
  return { x: box.x + box.width * (0.5 + far * Math.cos(a)), y: box.y + box.height * (0.5 + far * Math.sin(a)) };
};
const now = (page: Page) => page.locator('.site-now-name');
const inView = (page: Page, sport: string) => expect(page.getByRole('heading', { name: sport, level: 2 })).toBeInViewport();

test('going around the wheel shows each sport, and letting go opens the one it is on', async ({ page }) => {
  await open(page);
  const start = await on(page, 0);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (const [i, sport] of sports.entries()) {
    const to = await on(page, i);
    await page.mouse.move(to.x, to.y);
    await expect(now(page)).toHaveText(sport);
  }
  const tennis = await on(page, 5);
  await page.mouse.move(tennis.x, tennis.y);
  await page.mouse.up();
  await inView(page, 'Tennis');
  await expect(page.locator('.site-enter')).toHaveCount(0);
});

test('letting go in the middle or outside opens nothing', async ({ page }) => {
  await open(page);
  for (const far of [0.02, 0.56]) {
    const [from, to] = [await on(page, 2), await on(page, 0, far)];
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y);
    await page.mouse.up();
    await page.waitForTimeout(300);
    await expect(page.locator('.site-enter')).toHaveCount(0);
    expect(await page.locator('.site').evaluate((el) => el.scrollTop)).toBe(0);
  }
});

test('with the keyboard, and with less movement', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await page.getByRole('button', { name: 'Volleyball' }).focus();
  await expect(now(page)).toHaveText('Volleyball');
  await page.keyboard.press('Enter');
  await inView(page, 'Volleyball');
});

test('sign in leads to the system with the academy filled in, and nothing scrolls sideways', async ({ page }) => {
  for (const language of ['ar', 'en']) {
    await page.goto('/');
    await page.evaluate((l) => localStorage.setItem('tams.language', l), language);
    for (const width of [320, 390, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      await open(page);
      expect(await page.locator('.site').evaluate((el) => el.scrollWidth - el.clientWidth), `${language} ${width}`).toBe(0);
    }
  }
  await page.getByRole('banner').getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByLabel('Academy code')).toHaveValue('demo');
});
