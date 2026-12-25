import { expect, Page, test } from '@playwright/test';
import { account, apiAs, fillSignIn, linkedTeam, linkMailedTo, signIn } from './support';

const stamp = () => `${Date.now().toString(36)}${test.info().project.name[0]}`;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('from an empty academy to an enrolled child: sport, team, player, coach, parent', async ({ page, browser }) => {
  test.setTimeout(90_000); // four people on three devices
  const id = stamp();
  const [sport, team, child, email] = [`Padel ${id}`, `Juniors ${id}`, `Laila Samir ${id}`, `laila-${id}@titan.test`];
  await signIn(page, 'admin');

  await page.getByRole('link', { name: 'Sports' }).click();
  await button(page, 'Add a sport').click();
  await page.getByLabel('Sport name').fill(sport);
  await page.getByLabel('Youngest age (optional)').fill('6');
  await page.getByLabel('Oldest age (optional)').fill('5');
  await button(page, 'Add a sport').click();
  await expect(page.getByRole('alert')).toContainText('youngest first');
  await page.getByLabel('Oldest age (optional)').fill('14');
  await button(page, 'Add a sport').click();
  await expect(page.getByText('Ages 6 to 14')).toBeVisible();

  await page.goto('/teams/new');
  await page.getByLabel('Team name').fill(team);
  await button(page, 'Sport: Choose a sport.').click();
  await page.getByRole('radio', { name: sport }).click();
  await button(page, 'Add a team').click();
  await expect(page.getByRole('heading', { name: team })).toBeVisible();
  await button(page, 'Assign a coach').click();
  await page.getByLabel('Search by name, contact or qualification').fill(account('coach').email);
  await button(page, account('coach').fullName).or(page.getByRole('button', { name: account('coach').fullName })).first().click();
  await expect(button(page, 'Remove')).toBeVisible();
  const teamAddress = page.url();

  await page.goto('/players/new');
  await page.getByLabel('Full name').fill(child);
  await page.getByLabel('Date of birth').fill('31/02/2016');
  await button(page, 'Add a player').click();
  await expect(page.getByRole('alert')).toContainText('date of birth');
  // Arabic digits, as an Arabic keyboard types them.
  await page.getByLabel('Date of birth').fill('٢٤/١٢/٢٠١٦');
  await expect(page.getByText(/December 24, 2016|24 December 2016/)).toBeVisible();
  await page.getByLabel('Medical notes (optional)').fill('Carries an inhaler');
  await button(page, 'Add a player').click();
  await expect(page.getByRole('heading', { name: child })).toBeVisible();
  const childAddress = page.url();

  await page.goto('/people/new?role=parent');
  await page.getByLabel('Full name').fill('Samir Fathy');
  await page.getByLabel('Email').fill(email);
  await button(page, 'Add and send link').click();
  await expect(page.getByText(`${email} was added.`)).toBeVisible();
  await button(page, 'Link a player').click();
  await page.getByLabel('Search players by name').fill(child);
  await page.getByRole('button', { name: child }).click();
  await expect(page.getByRole('link', { name: child })).toBeVisible();

  await page.goto(teamAddress);
  await button(page, 'Add players').click();
  await page.getByLabel('Search players by name').fill(child);
  await page.getByRole('button', { name: child }).click();
  await expect(page.getByRole('link', { name: child })).toBeVisible();
  await button(page, 'Mark injured').click();
  await expect(page.getByText('Injured', { exact: true })).toBeVisible();

  // The parent, on another device.
  const parent = await (await browser.newContext()).newPage();
  await parent.goto(await linkMailedTo(email));
  await parent.getByLabel('New password').fill('a-long-new-password');
  await button(parent, 'Save password').click();
  await expect(parent.getByText('Your password is saved.')).toBeVisible();
  await fillSignIn(parent, 'titan', email, 'a-long-new-password');
  await parent.getByRole('link', { name: child }).click();
  await expect(parent.getByText('Carries an inhaler')).toBeVisible();
  await button(parent, 'Enrol in a sport').click();
  await button(parent, 'Sport: Choose a sport').click();
  await parent.getByRole('radio', { name: sport }).click();
  await button(parent, 'Enrol').click();
  await expect(parent.getByRole('alert')).toContainText('emergency contact');
  await parent.getByLabel('Emergency contact name').fill('Samir Fathy');
  await parent.getByLabel('Emergency contact phone').fill('+20 100 555 0101');
  await button(parent, 'Enrol').click();
  await expect(parent.getByText('+20 100 555 0101')).toBeVisible();
  // Another family's child does not exist for this parent.
  await parent.goto(`/players/${(await linkedTeam()).player}`);
  await expect(parent.getByRole('alert')).toHaveText('This was not found. It may have been removed.');
  await parent.context().close();

  // The coach sees the child; archiving takes them off every list and restoring brings them back.
  const coach = await (await browser.newContext()).newPage();
  await signIn(coach, 'coach');
  await coach.getByRole('link', { name: team }).click();
  await coach.getByRole('link', { name: child }).click();
  await expect(coach.getByText('Carries an inhaler')).toBeVisible();
  await expect(coach.getByRole('button', { name: /Edit|Enrol|Archive/ })).toHaveCount(0);
  await page.goto(childAddress);
  await button(page, 'Archive').click();
  await button(page, 'Archive').click();
  await expect(page.getByText('Archived')).toBeVisible();
  await coach.reload();
  await expect(coach.getByRole('alert')).toContainText('not found');
  await coach.goto(teamAddress);
  await expect(coach.getByText('No players yet.')).toBeVisible();
  await coach.context().close();
  await button(page, 'Restore').click();
  await expect(button(page, 'Edit').first()).toBeVisible();
});

test('a list is searched and filtered by the server, and is as it was left after going back', async ({ page }) => {
  await linkedTeam();
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Players', exact: true }).click();
  await button(page, 'Teams: All teams').click();
  await page.getByRole('radio', { name: 'Under 16 Blue' }).click();
  await page.getByLabel('Search players by name').fill('youssef');
  const found = page.getByRole('link', { name: account('player').fullName });
  await expect(found).toBeVisible();
  await expect(page).toHaveURL(/search=youssef/);
  await found.click();
  await expect(page.getByRole('heading', { name: account('player').fullName })).toBeVisible();
  await button(page, 'Back').click();
  await expect(page.getByLabel('Search players by name')).toHaveValue('youssef');
  await expect(button(page, 'Teams: Under 16 Blue (Football)')).toBeVisible();
  await page.getByLabel('Search players by name').fill('zzzz');
  await expect(page.getByText('Nothing matches. Try another search or filter.')).toBeVisible();
});

test('a sport in use says why it cannot be deleted', async ({ page }) => {
  await linkedTeam();
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Sports' }).click();
  await page.getByRole('link', { name: 'Football' }).click();
  await button(page, 'Delete').click();
  await button(page, 'Delete this sport').click();
  await expect(page.getByRole('alert')).toContainText('cannot be deleted. Archive it instead.');
});

test('a player sees their own page, and teammates by name only', async ({ page }) => {
  const { team, coach } = await linkedTeam();
  await signIn(page, 'player');
  await page.getByRole('link', { name: /^Under 16 Blue/ }).click();
  await expect(page.getByText(account('coach').fullName)).toBeVisible();
  await expect(page.getByText(account('coach').email)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Edit|Add|Assign|Remove/ })).toHaveCount(0);
  // Screens for administrators send everyone else home instead of showing controls that could only fail.
  for (const path of ['/players', '/players/new', '/teams', '/sports', `/people/${coach}`]) {
    await page.goto(path);
    await expect(page.getByRole('link', { name: /^Under 16 Blue/ })).toBeVisible();
    await expect(page).toHaveURL(/\/home$/);
  }
  const call = await apiAs('player');
  await expect(call('DELETE', `/teams/${team}/coaches/${coach}`)).rejects.toThrow(/403/);
});

test('two administrators edit the same player: the later save is refused, and Back closes the form', async ({ page, browser }) => {
  const call = await apiAs('admin');
  const { id } = await call('POST', '/players', { fullName: `Omar Ziad ${stamp()}`, dateOfBirth: '2014-02-03' });
  await signIn(page, 'admin');
  const other = await (await browser.newContext()).newPage();
  await signIn(other, 'admin');
  for (const tab of [page, other]) {
    await tab.goto(`/players/${id}`);
    await button(tab, 'Edit').first().click();
  }
  await other.getByLabel('Medical notes (optional)').fill('Severe nut allergy');
  await button(other, 'Save').click();
  await expect(other.getByText('Severe nut allergy')).toBeVisible();
  await other.context().close();
  await page.getByLabel('Phone (optional)').fill('0100000000');
  await button(page, 'Save').click();
  await expect(page.getByRole('alert')).toContainText('Someone else changed this while you were editing');
  await button(page, 'Back').click();
  await expect(page.getByText('Severe nut allergy')).toBeVisible();
});

test('the same player added twice is noticed, and a corrected email says what happened', async ({ page }) => {
  const id = stamp();
  const child = `Nada Hesham ${id}`;
  await (await apiAs('admin'))('POST', '/players', { fullName: child, dateOfBirth: '2014-02-03' });
  await signIn(page, 'admin');
  await page.goto('/players/new');
  await page.getByLabel('Full name').fill(child.toUpperCase());
  await page.getByLabel('Date of birth').fill('3/2/2014');
  await button(page, 'Add a player').click();
  await expect(page.getByRole('alert')).toContainText('already a player with this name');
  await page.getByRole('checkbox', { name: 'This is a different person' }).click();
  await button(page, 'Add a player').click();
  await expect(page.getByRole('heading', { name: child.toUpperCase() })).toBeVisible();

  await button(page, 'Give this player an account').click();
  await page.getByLabel('Email', { exact: true }).fill(`typo-${id}@titan.test`);
  await button(page, 'Add and send link').click();
  await expect(page.getByText('The link was sent.')).toBeVisible();
  await button(page, 'Edit').last().click();
  await expect(page.getByText('Changing the email signs them out')).toBeVisible();
  await page.getByLabel('Email', { exact: true }).fill(`right-${id}@titan.test`);
  await button(page, 'Save').click();
  await expect(page.getByText(`right-${id}@titan.test`)).toBeVisible();
  expect(await linkMailedTo(`right-${id}@titan.test`)).toContain('/set-password');
});
