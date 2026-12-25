import { expect, Page, test } from '@playwright/test';
import { addDays, freshTeam, linkedWeek, signIn } from './support';

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const typed = (day: string) => day.split('-').reverse().join('/');
const choose = async (page: Page, select: RegExp, option: string) => {
  await button(page, select).click();
  await page.getByRole('radio', { name: option }).click();
};

let done = async () => {};
test.afterEach(async () => { await done(); done = async () => {}; });
const fresh = async () => { const made = await freshTeam(); done = made.done; return made; };

test('an administrator adds a venue and a weekly session, is told about a clash, moves the series and cancels one', async ({ page }) => {
  const { id, name, day, team, coach, call } = await fresh();
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Venues' }).click();
  await button(page, 'Add a venue').click();
  await page.getByLabel('Venue name').fill(`Own hall ${id}`);
  await page.getByLabel('Address (optional)').fill('Gate 2, Nile Street');
  await button(page, 'Add a venue').click();
  await expect(page.getByRole('heading', { name: `Own hall ${id}` })).toBeVisible();

  const fill = async (from: string, to: string, until = '') => {
    await page.goto('/calendar/new');
    await choose(page, /^Team: /, name);
    await expect(button(page, `Coach: ${coach.fullName}`)).toBeVisible(); // the only one, so already chosen
    await choose(page, /^Venue: /, `Own hall ${id}`);
    await page.getByLabel('Date', { exact: true }).fill(typed(day));
    await page.getByLabel('Starts').fill(from);
    await page.getByLabel('Ends').fill(to);
    if (until) await page.getByLabel('Repeat every week until (optional)').fill(until);
    await button(page, 'Add a session').click();
  };
  await fill('5:15 pm', '18:30', typed(addDays(day, 14)));
  await expect(page.getByRole('heading', { name: 'Training' })).toBeVisible();
  await expect(page.getByText('5:15 PM to 6:30 PM')).toBeVisible();
  await expect(page.getByText('Repeats weekly. 2 more sessions after this one.')).toBeVisible();

  await fill('18:00', '19:00');
  await expect(page.getByRole('alert')).toContainText('overlaps something already booked');
  await expect(page.getByRole('alert')).toContainText(`5:15 PM to 6:30 PM: the team and the coach and the venue are busy with ${name}.`);

  await page.goto(`/calendar?view=day&day=${day}&teamId=${team}`);
  await page.getByRole('link', { name: /5:15 PM to 6:30 PM/ }).click();
  await button(page, 'Edit').click();
  await page.getByLabel('Starts').fill('16:00');
  await page.getByRole('checkbox', { name: 'Also change the 2 sessions after this one' }).click();
  await button(page, 'Save').click();
  await expect(page.getByText('4:00 PM to 6:30 PM')).toBeVisible();
  const { events } = await call('GET', `/events?view=day&day=${addDays(day, 14)}&teamId=${team}`);
  expect(events).toMatchObject([{ from: '16:00', to: '18:30' }]);

  await button(page, 'Cancel this session').click();
  await button(page, 'Keep').click();
  await button(page, 'Cancel this session').click();
  await button(page, 'Yes, cancel').click();
  await expect(page.getByText('Cancelled')).toBeVisible();
  await expect(button(page, 'Edit')).toHaveCount(0);

  await page.goto(`/calendar?view=week&day=${addDays(day, 7)}&teamId=${team}`);
  await page.getByRole('link', { name: /4:00 PM to 6:30 PM/ }).click();
  await button(page, 'Cancel this and the one after it').click();
  await expect(page.getByText('are told at once. These 2 sessions stay in the calendar')).toBeVisible();
  await button(page, 'Yes, cancel them all').click();
  // Exact, because the question before it also says "marked as cancelled".
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
  expect((await call('GET', `/events?view=day&day=${addDays(day, 14)}&teamId=${team}`)).events).toMatchObject([{ cancelled: true }]);
});

test('a parent sees where and when, and can change nothing; the coach plans for their own team', async ({ page, browser }) => {
  const { day, coach, call, plan } = await fresh();
  const event = await call('POST', '/events', plan({ type: 'fitness' }));
  await signIn(page, 'parent');
  await button(page, 'Open the calendar').click();
  await expect(page.getByRole('heading', { name: 'Calendar' })).toBeVisible();
  await expect(button(page, 'Add a session')).toHaveCount(0);
  await expect(button(page, 'Filter')).toHaveCount(0);
  await page.goto(`/calendar?view=day&day=${day}`);
  await page.locator(`a[href="/calendar/${event.id}"]`).click();
  await expect(page.getByText('Gate 2, Nile Street')).toBeVisible();
  await expect(page.getByText(coach.fullName)).toBeVisible();
  for (const name of ['Edit', 'Cancel this session']) await expect(button(page, name)).toHaveCount(0);
  await page.goto('/calendar/new');
  await expect(page).toHaveURL(/\/calendar$/);

  const other = await (await browser.newContext()).newPage();
  await signIn(other, coach);
  await other.goto(`/calendar/${event.id}`);
  await button(other, 'Cancel this session').click();
  await button(other, 'Yes, cancel').click();
  await expect(other.getByText('Cancelled')).toBeVisible();
  await other.context().close();
  await page.goto(`/calendar/${event.id}`);
  await expect(page.getByText('Cancelled')).toBeVisible();
});

test('day, week and month show the same sessions, and a filter stays visible', async ({ page }) => {
  const { day, name, coach, call, plan } = await fresh();
  await call('POST', '/events', plan({ type: 'trial', from: '23:00', to: '00:30' }));
  await signIn(page, coach);
  await page.goto(`/calendar?view=month&day=${day}`);
  await button(page, 'Filter').click();
  await choose(page, /^Team: /, name);
  await button(page, 'Hide filter').click();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  const cell = page.getByRole('button', { name: /, 1 session$/ });
  await expect(cell).toHaveCount(1);
  await cell.click();
  await expect(page).toHaveURL(new RegExp(`day=${day}`));
  await expect(page.getByRole('link', { name: /11:00 PM to 12:30 AM/ })).toBeVisible();
  await page.getByRole('radio', { name: 'Week' }).click();
  await expect(page.getByRole('link', { name: /11:00 PM to 12:30 AM/ })).toBeVisible();
  await button(page, 'Next').click();
  await expect(page.getByText('No sessions here.')).toBeVisible();
  await button(page, 'Previous').click();
  await page.getByRole('link', { name: /11:00 PM to 12:30 AM/ }).click();
  await expect(page.getByText('12:30 AM, the next day')).toBeVisible();
  await button(page, 'Back').click();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  await button(page, 'Clear filter').click();
  await expect(button(page, 'Filter')).toBeVisible();
});

test('the home screen of a coach and a family opens with the coming week', async ({ page }) => {
  const { event } = await linkedWeek();
  for (const role of ['coach', 'parent', 'player'] as const) {
    await signIn(page, role);
    await expect(page.getByRole('heading', { name: 'Next 7 days' })).toBeVisible();
    await page.locator(`a[href="/calendar/${event}"]`).click();
    await expect(page.getByText('Gate 2, Nile Street')).toBeVisible();
    await page.goto('/home');
    await button(page, 'Sign out of this device').click();
    await expect(page.getByRole('heading', { name: 'Sign in to your academy' })).toBeVisible();
  }
});

test('the month shows cancelled sessions, quick presses all count, and coming back to the app brings news', async ({ page }) => {
  const { day, team, coach, call, plan } = await fresh();
  const event = await call('POST', '/events', plan());
  await signIn(page, coach);
  await page.goto(`/calendar?view=month&day=${day}&teamId=${team}`);
  await expect(page.getByRole('button', { name: /, 1 session$/ })).toBeVisible();
  await expect(button(page, 'Change filter')).toBeVisible();

  await call('PUT', `/events/${event.id}/cancelled`, { version: 1 });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('button', { name: /, no sessions, 1 cancelled$/ })).toBeVisible();

  // A slow connection: four presses move four weeks, and the old week is never shown as the new one.
  await page.goto(`/calendar?view=week&day=${day}&teamId=${team}`);
  await expect(page.getByText('Cancelled')).toBeVisible();
  await page.route('**/v1/events?**', async (route) => { await new Promise((r) => setTimeout(r, 700)); await route.continue(); });
  for (let i = 0; i < 4; i++) await button(page, 'Next').click();
  await expect(page.getByText('Cancelled')).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`day=${addDays(day, 28)}`));
  await expect(page.getByText('No sessions here.')).toBeVisible();

  await page.unroute('**/v1/events?**');
  await call('PUT', `/teams/${team}/archived`, { archived: true });
  await page.reload();
  await expect(page.getByText('The filter uses a team or coach that is no longer active.')).toBeVisible();
});
