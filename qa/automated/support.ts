import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, Page } from '@playwright/test';

export type Role = 'admin' | 'coach' | 'parent' | 'player';
export interface Account { fullName: string; role: Role; email: string; password: string }

const accounts: Account[] = JSON.parse(readFileSync(join(__dirname, '../../infra/tenants/titan/demo-accounts.json'), 'utf8'));
export const account = (role: Role) => accounts.find((a) => a.role === role)!;

export async function fillSignIn(page: Page, academy: string, identifier: string, password: string) {
  await page.getByLabel('Academy code').fill(academy);
  await page.getByLabel('Email or username').fill(identifier);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

export async function signIn(page: Page, who: Role | Account) {
  const { email, password, fullName } = typeof who === 'string' ? account(who) : who;
  await page.goto('/sign-in');
  await fillSignIn(page, 'titan', email, password);
  await expect(page.getByRole('heading', { name: fullName })).toBeVisible();
}

const mailbox = () => execFileSync('docker', ['port', 'tams-titan-mail-1', '8025'], { encoding: 'utf8' }).trim().split('\n')[0];

/** Subjects of the emails in the development mailbox that match, such as `to:x@titan.test subject:"Kit day"`. */
export async function mailsFor(query: string): Promise<string[]> {
  const found = await (await fetch(`http://${mailbox()}/api/v1/search?query=${encodeURIComponent(query)}`)).json();
  return (found.messages ?? []).map((m: { Subject: string }) => m.Subject);
}

/** Reads the link out of the newest invitation or reset email. Notifications go to the same address. */
export async function linkMailedTo(email: string): Promise<string> {
  const address = mailbox();
  let link = '';
  await expect.poll(async () => {
    const found = await (await fetch(`http://${address}/api/v1/search?query=${encodeURIComponent(`to:${email} set-password`)}`)).json();
    if (!found.messages?.length) return '';
    const mail = await (await fetch(`http://${address}/api/v1/message/${found.messages[0].ID}`)).json();
    link = mail.Text.match(/http\S+/)?.[0] ?? '';
    return link;
  }).toContain('/set-password');
  return link;
}

/** Calls the API as a test account, for setting up what a test looks at. */
export async function apiAs(role: Role) {
  const base = 'http://titan.tams.localhost:8100/v1';
  const { email, password } = account(role);
  const json = { 'Content-Type': 'application/json' };
  const { accessToken } = await (await fetch(`${base}/auth/login`, { method: 'POST', headers: json, body: JSON.stringify({ identifier: email, password, remember: false }) })).json();
  return async (method: string, path: string, body?: object) => {
    const response = await fetch(base + path, { method, headers: { ...json, Authorization: `Bearer ${accessToken}` }, body: body && JSON.stringify(body) });
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
    return text ? JSON.parse(text) : undefined;
  };
}

/** One team that links the four test accounts. Safe to run again: it only adds what is missing. */
export async function linkedTeam(): Promise<{ team: string; player: string; coach: string }> {
  const call = await apiAs('admin');
  const find = async (path: string, name: string, match: (r: { id: string; name?: string; fullName?: string; email?: string }) => boolean) =>
    (await call('GET', `${path}${path.includes('?') ? '&' : '?'}search=${encodeURIComponent(name)}`)).find(match)?.id as string | undefined;
  const make = async (path: string, name: string, body: object) =>
    (await find(path, name, (r) => r.name === name)) ?? (await call('POST', path, { name, ...body }).then((r) => r.id as string).catch(() => find(path, name, (r) => r.name === name))) as string;
  const sport = await make('/sports', 'Football', { minAge: 5, maxAge: 18, description: 'Two training sessions a week and league matches.' });
  await make('/sports', 'كرة السلة', { minAge: 8, maxAge: 16 });
  const team = await make('/teams', 'Under 16 Blue', { sportId: sport, minAge: 13, maxAge: 16 });
  const player = (await find('/players', account('player').fullName, (r) => r.fullName === account('player').fullName))!;
  const coach = (await find('/users?role=coach', account('coach').email, () => true))!;
  const parent = (await find('/users?role=parent', account('parent').email, (r) => r.email === account('parent').email))!;
  await call('PUT', `/teams/${team}/coaches/${coach}`);
  await call('PUT', `/teams/${team}/players/${player}`, { status: 'active' });
  await call('PUT', `/players/${player}/guardians/${parent}`);
  return { team, player, coach };
}

export const addDays = (day: string, count: number) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);

/** The linked team with a venue and three sessions in the coming week. Safe to run again: a session that is already there is refused as a clash. */
export async function linkedWeek() {
  const linked = await linkedTeam();
  const call = await apiAs('admin');
  const venues = async () => (await call('GET', '/venues?search=North%20pitch')).find((v: { name: string }) => v.name === 'North pitch')?.id as string | undefined;
  const venue = (await venues()) ?? (await call('POST', '/venues', { name: 'North pitch', address: 'Gate 2, Nile Street' }).then((v) => v.id as string).catch(venues))!;
  const { today } = await call('GET', '/events?view=next');
  for (const [days, type, from, to] of [[1, 'training', '17:00', '18:30'], [3, 'fitness', '16:00', '17:00'], [5, 'tactics', '19:00', '20:30']] as const) {
    await call('POST', '/events', { type, teamId: linked.team, coachId: linked.coach, venueId: venue, day: addDays(today, days), from, to })
      .catch((e: Error) => { if (!e.message.includes('409')) throw e; });
  }
  const { events } = await call('GET', `/events?view=next&teamId=${linked.team}`);
  return { ...linked, venue, today: today as string, event: events[0].id as string };
}

/**
 * A new team with the test family in it and a coach and venue of its own, so tests that run at once never want the same slot.
 * The coach joins as a real one does, through the emailed link. Call `done` at the end: it takes the team out of the family's lists.
 */
export async function freshTeam() {
  const { player } = await linkedTeam();
  const call = await apiAs('admin');
  const id = `my${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const coach: Account = { fullName: `Coach ${id}`, role: 'coach', email: `coach-${id}@titan.test`, password: `pitch-${id}` };
  const { id: coachId } = await call('POST', '/users', { fullName: coach.fullName, email: coach.email, role: 'coach' });
  const token = (await linkMailedTo(coach.email)).split('#')[1];
  await call('POST', '/auth/set-password', { token, password: coach.password });
  const [sport] = await call('GET', '/sports?search=Football');
  const name = `Juniors ${id}`;
  const { id: team } = await call('POST', '/teams', { name, sportId: sport.id });
  const { id: venue } = await call('POST', '/venues', { name: `Hall ${id}`, address: 'Gate 2, Nile Street' });
  await call('PUT', `/teams/${team}/coaches/${coachId}`);
  await call('PUT', `/teams/${team}/players/${player}`, { status: 'active' });
  const { today } = await call('GET', '/events?view=next');
  // A Tuesday, because the clocks change on the night to a Friday.
  const day = addDays(today, 60 + ((9 - new Date(`${addDays(today, 60)}T00:00:00Z`).getUTCDay()) % 7));
  const plan = (extra = {}) => ({ type: 'training', teamId: team, coachId, venueId: venue, day, from: '09:00', to: '10:00', ...extra });
  const done = async () => {
    await call('PUT', `/teams/${team}/archived`, { archived: true });
    await call('PUT', `/users/${coachId}/archived`, { archived: true });
    await call('PUT', `/venues/${venue}/archived`, { archived: true });
  };
  return { call, id, coach, team: team as string, name, day, plan, done };
}
