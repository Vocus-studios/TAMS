import { expect, Page, test } from '@playwright/test';
import { account, addDays, freshTeam, mailsFor, signIn } from './support';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
let done = async () => {};
test.afterEach(async () => { await done(); done = async () => {}; });
const fresh = async () => {
  const made = await freshTeam();
  done = made.done;
  const { today } = await made.call('GET', '/events?view=next');
  return { ...made, yesterday: addDays(today, -1) };
};
const asOther = async (page: Page, who: Parameters<typeof signIn>[1]) => {
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await signIn(page, who);
};

test('a coach takes attendance and locks it; the parent sees it only then; an administrator can open it again', async ({ page }) => {
  const { call, coach, plan, yesterday } = await fresh();
  const event = await call('POST', '/events', plan({ day: yesterday }));
  const player = account('player').fullName;
  await signIn(page, coach);
  await page.goto(`/calendar/${event.id}`);
  await page.getByRole('link', { name: 'Take attendance' }).click();
  await button(page, 'Mark the remaining player present').click();
  await expect(page.getByText('Every mark is saved.')).toBeVisible();
  await page.getByRole('radio', { name: 'Late' }).click();
  await expect(page.getByText('Every mark is saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Late' })).toBeChecked();

  // No connection: the press is taken back and the reason is shown.
  await page.route('**/attendance', (route) => (route.request().method() === 'PUT' ? route.abort() : route.continue()));
  await page.getByRole('radio', { name: 'Absent' }).click();
  await expect(page.getByRole('alert')).toContainText('Could not reach the academy');
  await expect(page.getByRole('radio', { name: 'Late' })).toBeChecked();
  await page.unroute('**/attendance');

  await asOther(page, 'parent');
  await page.goto(`/calendar/${event.id}`);
  await expect(page.getByText(coach.fullName)).toBeVisible();
  await expect(page.getByText(`${player}: Late`)).toHaveCount(0);
  await page.goto(`/attendance/${event.id}`);
  await expect(page).toHaveURL(/\/calendar$/);

  await asOther(page, coach);
  await page.goto(`/attendance/${event.id}`);
  await button(page, 'Lock the list').click();
  await button(page, 'Yes, lock it').click();
  await expect(page.getByText(`Locked by ${coach.fullName}.`)).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(0);
  await expect(button(page, 'Open the list again')).toHaveCount(0);

  await asOther(page, 'parent');
  await page.goto(`/calendar/${event.id}`);
  await expect(page.getByText(`${player}: Late`)).toBeVisible();

  await asOther(page, 'admin');
  await page.goto(`/attendance/${event.id}`);
  await button(page, 'Open the list again').click();
  await button(page, 'Yes, open it').click();
  await expect(page.getByRole('radio', { name: 'Late' })).toBeChecked();
});

test('a coach writes to the team; it reaches the parent in the app and by email, and the history says so', async ({ page }) => {
  const { id, coach, team, name } = await fresh();
  await signIn(page, coach);
  await page.goto(`/teams/${team}`);
  await button(page, 'Send a message').click();
  await button(page, 'Continue').click();
  await expect(page.getByRole('alert')).toHaveText('Enter a title and a message.');
  await expect(page.getByRole('checkbox', { name: new RegExp(name) })).toBeChecked();
  await page.getByLabel('Title').fill(`Kit day ${id}`);
  await page.getByLabel('Message', { exact: true }).fill('Bring both shirts.');
  await button(page, 'Continue').click();
  await expect(page.getByText('This goes to 2 people now. It cannot be taken back.')).toBeVisible();
  await button(page, 'Change it').click();
  await expect(page.getByLabel('Title')).toHaveValue(`Kit day ${id}`);
  await button(page, 'Continue').click();
  await button(page, 'Send').click();
  await expect(page.getByRole('heading', { name: `Kit day ${id}` })).toBeVisible();
  await expect(page.getByText('Opened in the app: 0')).toBeVisible();
  await expect.poll(() => mailsFor(`to:${account('parent').email} subject:"Kit day ${id}"`), { timeout: 20_000 }).toHaveLength(1);
  await page.reload();
  await expect(page.getByText('Sent to 2 of 2')).toBeVisible();

  await asOther(page, 'parent');
  await expect(page.getByText(/^\d+ new$/)).toBeVisible();
  // Leaving before this has arrived would leave the message unread.
  const read = page.waitForResponse((r) => r.url().endsWith('/notifications/read') && r.request().method() !== 'OPTIONS' && r.ok());
  await page.getByRole('link', { name: /Notifications/ }).click();
  await expect(page.getByText(`Kit day ${id}`)).toBeVisible();
  await read;
  await expect(page.getByText(`From ${coach.fullName}`)).toBeVisible();
  await expect(button(page, 'Send a message')).toHaveCount(0);
  for (const path of ['/notifications/new', '/notifications/sent', '/notifications/settings']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/(calendar|home)$/);
  }

  await asOther(page, 'admin');
  await page.goto('/notifications/sent');
  await page.getByRole('link', { name: new RegExp(`Kit day ${id}`) }).click();
  await expect(page.getByText('Opened in the app: 1')).toBeVisible();
  await expect(page.getByText(account('parent').fullName)).toBeVisible();
  await expect(page.getByText('Email: sent')).toHaveCount(2);
});

test('a moved session tells the family the new and the old time, and leads them to it', async ({ page }) => {
  const { call, name, plan } = await fresh();
  const event = await call('POST', '/events', plan());
  await call('PUT', `/events/${event.id}`, plan({ version: 1, from: '11:00', to: '12:00' }));
  await signIn(page, 'parent');
  await page.goto('/notifications');
  await expect(page.getByText(`Session changed: ${name}`)).toBeVisible();
  await expect(page.getByText(/11:00.AM to 12:00.PM[\s\S]*Before: .*9:00.AM to 10:00.AM/).first()).toBeVisible();
  await button(page, 'Open the session').first().click();
  await expect(page.getByRole('heading', { name: 'Training' })).toBeVisible();
});

test('an administrator switches a reminder off and on again', async ({ page }) => {
  await signIn(page, 'admin');
  await page.goto('/notifications');
  await button(page, 'Reminders').click();
  const hour = page.getByRole('checkbox', { name: '1 hour before' });
  const before = await hour.isChecked();
  await hour.click();
  await expect(hour).toBeChecked({ checked: !before });
  await page.reload();
  await expect(hour).toBeChecked({ checked: !before });
  await hour.click();
  await expect(hour).toBeChecked({ checked: before });
});

test('two people with the list open: the second is told, sees the other mark, and can go on', async ({ page }) => {
  const { call, coach, plan, yesterday } = await fresh();
  const event = await call('POST', '/events', plan({ day: yesterday }));
  const { players } = await call('GET', `/events/${event.id}/attendance`);
  const meanwhile = (seen: string | null, status: string) => call('PUT', `/events/${event.id}/attendance`, { marks: [{ playerId: players[0].id, seen, status }] });
  await signIn(page, coach);
  await page.goto(`/attendance/${event.id}`);
  await expect(button(page, 'Mark the remaining player present')).toBeVisible();
  await meanwhile(null, 'absent');
  await button(page, 'Mark the remaining player present').click();
  await expect(page.getByRole('alert')).toContainText('Someone else marked one of these players');
  await expect(page.getByRole('radio', { name: 'Absent' })).toBeChecked();

  await meanwhile('absent', 'excused');
  await button(page, 'Lock the list').click();
  await button(page, 'Yes, lock it').click();
  await expect(page.getByRole('alert').last()).toContainText('Check it again');
  await expect(page.getByRole('radio', { name: 'Excused' })).toBeChecked();
  await button(page, 'Yes, lock it').click();
  await expect(page.getByText(`Locked by ${coach.fullName}.`)).toBeVisible();
});

test('the link in an email leads to the session after signing in, and only to pages of the app', async ({ page }) => {
  const { call, plan } = await fresh();
  const event = await call('POST', '/events', plan());
  const { email, password } = account('parent');
  const enter = async () => {
    await page.getByLabel('Email or username').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await button(page, 'Sign in').click();
  };
  await page.goto(`/calendar/${event.id}?academy=titan`);
  await expect(page.getByLabel('Academy code')).toHaveValue('titan');
  await enter();
  await expect(page).toHaveURL(new RegExp(`/calendar/${event.id}`));
  await expect(page.getByRole('heading', { name: 'Training' })).toBeVisible();
  for (const next of ['https://example.com', '//example.com', '/players/1']) {
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    await page.goto(`/sign-in?academy=titan&next=${encodeURIComponent(next)}`);
    await enter();
    await expect(page).toHaveURL(/localhost:8081\/home$/);
  }
});
