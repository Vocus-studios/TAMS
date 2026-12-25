import { expect, Page, test } from '@playwright/test';
import { account, addDays, apiAs, freshTeam, linkedTeam, linkedWeek } from './support';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const words = async (page: Page) => (await page.locator('body').innerText()).match(/[A-Za-z]{2,}/g) ?? [];

async function signInArabic(page: Page, role: 'admin' | 'coach' | 'parent' | 'player') {
  await page.goto('/sign-in');
  await page.getByLabel('رمز الأكاديمية').fill('titan');
  await page.getByLabel('البريد الإلكتروني أو اسم المستخدم').fill(account(role).email);
  await page.getByLabel('كلمة المرور', { exact: true }).fill(account(role).password);
  await button(page, 'تسجيل الدخول').click();
  await expect(page.getByRole('heading', { name: account(role).fullName })).toBeVisible();
}

test.describe('on an Arabic device', () => {
  test.use({ locale: 'ar-EG' });

  test('the app opens in Arabic, right to left, with no English left on its screens', async ({ page }) => {
    await page.goto('/sign-in');
    await expect(page.getByRole('heading', { name: 'الدخول إلى أكاديميتك' })).toBeVisible();
    expect(await page.evaluate(() => [document.documentElement.dir, document.documentElement.lang])).toEqual(['rtl', 'ar']);
    expect(await words(page)).toEqual(['English']);
    // The heading starts at the right edge of the form, and the password's "show" button sits at its left end.
    const heading = (await page.getByRole('heading').boundingBox())!;
    const field = (await page.getByLabel('كلمة المرور', { exact: true }).boundingBox())!;
    const show = (await button(page, 'إظهار كلمة المرور').boundingBox())!;
    expect(Math.abs(heading.x + heading.width - (field.x + field.width))).toBeLessThan(3);
    expect(show.x).toBeLessThan(field.x + 1);

    await signInArabic(page, 'admin');
    for (const path of ['/players', '/players/new', '/teams', '/sports/new', '/people/new?role=coach', '/people/new?role=parent']) {
      await page.goto(path);
      await expect(page.getByRole('heading').first()).toBeVisible();
      await expect(page.getByRole('progressbar')).toHaveCount(0);
      await expect(page.getByRole('alert')).toHaveCount(0);
      // Names that people typed stay as typed; every label, hint and button is Arabic.
      const labels = await page.evaluate(() => [...document.querySelectorAll('[role=heading], [role=button], [role=checkbox], label, input, textarea')]
        .map((e) => `${e.getAttribute('aria-label') ?? ''} ${e.textContent}`).join(' '));
      expect([path, labels.match(/[A-Za-z]{2,}/g)]).toEqual([path, null]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  });

  test('the academy answers in Arabic too', async ({ page }) => {
    await page.goto('/sign-in');
    await page.getByLabel('رمز الأكاديمية').fill('titan');
    await page.getByLabel('البريد الإلكتروني أو اسم المستخدم').fill(`ghost-${Date.now()}@titan.test`);
    await page.getByLabel('كلمة المرور', { exact: true }).fill('not-the-password');
    await button(page, 'تسجيل الدخول').click();
    await expect(page.getByRole('alert')).toHaveText('بيانات الدخول غير صحيحة.');
  });

  test('a parent reads their child\'s page and can switch to English and stay signed in', async ({ page }) => {
    await linkedTeam();
    await signInArabic(page, 'parent');
    await page.getByRole('link', { name: account('player').fullName }).click();
    await expect(page.getByText('14 مايو 2012')).toBeVisible();
    await page.goto('/account');
    await button(page, 'English').click();
    await expect(page.getByRole('heading', { name: 'Account and devices' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.dir)).toBe('ltr');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Account and devices' })).toBeVisible();
  });
});

// What people typed, and names of browsers and systems (node is this test's own helper), stay as they are.
const typed = new RegExp([...(['admin', 'coach', 'parent', 'player'] as const).map((r) => account(r).fullName), 'Titian Academy', 'Under 16 Blue', 'Football', 'Two training sessions a week and league matches',
  'North pitch', 'Gate 2, Nile Street', 'Kit day( on Sunday| \\w+)', 'Bring both shirts( and your boots)?', '(Juniors|Hall|Own hall|Coach|Padel|Laila Samir|Samir Fathy) \\w+', 'Chrome', 'Android', 'Linux', 'node', 'English', '\\S+@\\S+'].join('|'), 'g');
async function noEnglish(page: Page, where: string) {
  await expect(page.getByRole('heading').first()).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect([where, (await page.locator('body').innerText()).replace(typed, '').match(/[A-Za-z]{2,}/g)]).toEqual([where, null]);
}

test('the password screens have no English left in Arabic', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('tams.language', 'ar'));
  for (const path of ['/forgot-password', '/set-password', '/set-password?academy=titan#aaaaaaaaaaaaaaaaaaaaaaaa']) {
    await page.goto(path);
    await noEnglish(page, path);
  }
});

for (const role of ['admin', 'coach', 'parent', 'player'] as const) {
  test(`the ${role} portal and its detail pages have no English left in Arabic`, async ({ page }) => {
    const { team, player, coach, event, venue } = await linkedWeek();
    const calendar = ['/calendar', '/calendar?view=day', '/calendar?view=month', `/calendar/${event}`];
    const staff = ['/notifications', `/notifications/new?teamId=${team}`, '/notifications/sent'];
    if (role === 'admin' || role === 'coach') {
      const message = crypto.randomUUID();
      await (await apiAs('admin'))('POST', '/notifications', { id: message, teamIds: [team], title: 'إحضار الزي', text: 'أحضروا القميصين.' });
      staff.push(`/notifications/sent/${message}`);
    }
    const paths = {
      admin: ['/home', ...calendar, '/calendar/new', ...staff, '/notifications/settings', '/venues', '/venues/new', `/venues/${venue}`, `/teams/${team}`, `/people/${coach}`, `/players/${player}`],
      coach: ['/home', ...calendar, '/calendar/new', ...staff, `/teams/${team}`, `/players/${player}`],
      parent: ['/home', '/notifications', ...calendar, `/teams/${team}`, `/players/${player}`],
      player: ['/home', '/notifications', '/account'],
    }[role];
    await page.addInitScript(() => localStorage.setItem('tams.language', 'ar'));
    await signInArabic(page, role);
    for (const path of paths) {
      await page.goto(path);
      await noEnglish(page, path);
    }
    if (role === 'admin') {
      await button(page, 'تعديل').first().click();
      await noEnglish(page, 'editing a player');
    }
    await page.goto('/home');
    await button(page, 'تسجيل الخروج من هذا الجهاز').click();
    await expect(page.getByRole('heading', { name: 'الدخول إلى أكاديميتك' })).toBeVisible();
  });
}

test('a weekly session, its form and a clash are all in Arabic', async ({ page }) => {
  const { id, day, coach, call, plan, done } = await freshTeam();
  const event = await call('POST', '/events', plan({ repeatUntil: addDays(day, 14) }));
  await page.addInitScript(() => localStorage.setItem('tams.language', 'ar'));
  await signInArabic(page, 'admin');
  const names = new RegExp(`(Juniors|Hall) ${id}|${coach.fullName}|${account('admin').fullName}|Football|Gate 2, Nile Street`, 'g');
  const english = async () => (await page.locator('body').innerText()).replace(names, '').match(/[A-Za-z]{2,}/g);
  await page.goto(`/calendar/${event.id}`);
  await expect(page.getByText('عدد الحصص بعد هذه: 2')).toBeVisible();
  await button(page, 'إلغاء هذه الحصة والحصص التالية (2)').click();
  expect(await english()).toBeNull();
  await button(page, 'إبقاء').click();
  await button(page, 'تعديل').click();
  await expect(page.getByText('يبقى ما عُدّل على حصة وحدها كما هو.')).toBeVisible();
  // Moving a whole week without the others lands on the next one.
  await page.getByLabel('التاريخ').fill(addDays(day, 7).split('-').reverse().join('/'));
  await button(page, 'حفظ').click();
  await expect(page.getByRole('alert')).toContainText('الفريق والمدرب والمكان في حجز آخر');
  expect(await english()).toBeNull();
  await page.screenshot({ path: `${__dirname}/../ux/shots/${test.info().project.name}-ar-clash.png`, fullPage: true });
  await done();
});

test('attendance, from marking to the final list, is all in Arabic', async ({ page }) => {
  const { id, call, coach, plan, done } = await freshTeam();
  const { today } = await call('GET', '/events?view=next');
  const event = await call('POST', '/events', plan({ day: addDays(today, -1) }));
  await page.addInitScript(() => localStorage.setItem('tams.language', 'ar'));
  await signInArabic(page, 'admin');
  const names = new RegExp(`(Juniors|Hall) ${id}|${coach.fullName}|${account('player').fullName}|${account('admin').fullName}|Football|Gate 2, Nile Street`, 'g');
  const english = async () => (await page.locator('body').innerText()).replace(names, '').match(/[A-Za-z]{2,}/g);
  await page.goto(`/attendance/${event.id}`);
  await page.getByRole('radio', { name: 'متأخر' }).click();
  await expect(page.getByText('حُفظ كل ما سجّلته.')).toBeVisible();
  await button(page, 'اعتماد القائمة').click();
  expect(await english()).toBeNull();
  await button(page, 'نعم، اعتماد القائمة').click();
  await expect(page.getByText('هذه القائمة نهائية.')).toBeVisible();
  expect(await english()).toBeNull();
  await done();
});

test('on an English device, Arabic is one press away on the first screen', async ({ page }) => {
  await page.goto('/sign-in');
  await button(page, 'العربية').click();
  await expect(page.getByRole('heading', { name: 'الدخول إلى أكاديميتك' })).toBeVisible();
});
