import { expect, test } from '@playwright/test';
import { addDays, freshTeam, linkedTeam, linkedWeek, Role, signIn } from './support';

// Pictures for the UX/UI review: qa/ux/shots/<project>-<screen>.png
const shot = (screen: string) => `${__dirname}/../ux/shots/${test.info().project.name}-${screen}.png`;

async function noSidewaysScroll(page: import('@playwright/test').Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

/** Everything pressable is at least 48 high, so it can be hit with a thumb. */
async function easyToPress(page: import('@playwright/test').Page) {
  const small = await page.evaluate(() => [...document.querySelectorAll('a, [role=button], [role=checkbox], [role=radio], button')]
    .map((e) => ({ what: e.getAttribute('aria-label') ?? e.textContent, high: Math.round(e.getBoundingClientRect().height) })).filter((e) => e.high < 48));
  expect(small).toEqual([]);
}

async function photoLoaded(page: import('@playwright/test').Page) {
  await expect.poll(() => page.evaluate(() => [...document.images].some((i) => i.complete && i.naturalWidth > 1000))).toBe(true);
  await page.waitForTimeout(1100); // the window opens
}

test('sign-in', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/sign-in');
  await photoLoaded(page);
  await noSidewaysScroll(page);
  await page.screenshot({ path: shot('sign-in') });
  expect(errors).toEqual([]);
});

for (const role of ['admin', 'coach', 'parent', 'player'] as Role[]) {
  test(`${role} portal`, async ({ page }) => {
    await signIn(page, role);
    await photoLoaded(page);
    await noSidewaysScroll(page);
    await easyToPress(page);
    await page.screenshot({ path: shot(role) });
  });
}

/** Every kind of screen, in both languages. */
for (const language of ['en', 'ar'] as const) {
  test(`calendar screens, ${language}`, async ({ page }) => {
    const { event, venue, today } = await linkedWeek();
    await signIn(page, 'admin');
    await page.evaluate((l) => localStorage.setItem('tams.language', l), language);
    const screens = { week: `/calendar?view=week&day=${today}`, day: '/calendar?view=day', month: `/calendar?view=month&day=${today}`, event: `/calendar/${event}`, 'event-new': '/calendar/new', venues: '/venues', venue: `/venues/${venue}` };
    for (const [name, path] of Object.entries(screens)) {
      await page.goto(path);
      await expect(page.getByRole('heading').first()).toBeVisible();
      await expect(page.getByRole('progressbar')).toHaveCount(0);
      await noSidewaysScroll(page);
      await easyToPress(page);
      await page.screenshot({ path: shot(`${language}-${name}`) });
    }
  });

  test(`attendance and notification screens, ${language}`, async ({ page }) => {
    const { call, team, plan, done } = await freshTeam();
    const { today } = await call('GET', '/events?view=next');
    const past = await call('POST', '/events', plan({ day: addDays(today, -1) }));
    const message = crypto.randomUUID();
    await call('POST', '/notifications', { id: message, teamIds: [team], title: 'Kit day on Sunday', text: 'Bring both shirts and your boots.' });
    await signIn(page, 'admin');
    await page.evaluate((l) => localStorage.setItem('tams.language', l), language);
    const screens = { attendance: `/attendance/${past.id}`, 'message-new': `/notifications/new?teamId=${team}`, sent: '/notifications/sent', 'sent-one': `/notifications/sent/${message}`, reminders: '/notifications/settings' };
    const look = async (name: string, path: string) => {
      await page.goto(path);
      await expect(page.getByRole('heading').first()).toBeVisible();
      await expect(page.getByRole('progressbar')).toHaveCount(0);
      await noSidewaysScroll(page);
      await easyToPress(page);
      await page.screenshot({ path: shot(`${language}-${name}`) });
    };
    for (const [name, path] of Object.entries(screens)) await look(name, path);
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    await signIn(page, 'parent');
    await page.evaluate((l) => localStorage.setItem('tams.language', l), language);
    await look('inbox', '/notifications');
    await done();
  });

  test(`management screens, ${language}`, async ({ page }) => {
    const { team, player, coach } = await linkedTeam();
    await signIn(page, 'admin');
    await page.evaluate((l) => localStorage.setItem('tams.language', l), language);
    const screens = { home: '/home', players: '/players', player: `/players/${player}`, 'player-new': '/players/new', team: `/teams/${team}`, sports: '/sports', coach: `/people/${coach}` };
    for (const [name, path] of Object.entries(screens)) {
      await page.goto(path);
      await expect(page.getByRole('heading').first()).toBeVisible();
      await expect(page.getByRole('progressbar')).toHaveCount(0);
      if (name === 'home') await photoLoaded(page);
      await noSidewaysScroll(page);
      await easyToPress(page);
      await page.screenshot({ path: shot(`${language}-${name}`) });
    }
  });
}

test('sign-in, ar', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('tams.language', 'ar'));
  await page.goto('/sign-in');
  await photoLoaded(page);
  await noSidewaysScroll(page);
  await page.screenshot({ path: shot('ar-sign-in') });
});

test('parent, ar', async ({ page }) => {
  await linkedTeam();
  await signIn(page, 'parent');
  await page.evaluate(() => localStorage.setItem('tams.language', 'ar'));
  await page.goto('/home');
  await photoLoaded(page);
  await page.screenshot({ path: shot('ar-parent') });
});
