import { randomUUID } from 'node:crypto';
import { createServer, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { sql } from 'kysely';
import { Academy, startAcademy } from './harness';
import { helpers, Person } from './squad';

/** Stands in for Expo's push service: records what arrives and answers as told. */
const expo = { sent: [] as { to: string; title: string; body: string; ttl?: number }[], answer: new Map<string, string>(), receipts: new Map<string, string>(), down: false, /** A phone of another Expo project: any request that contains it is refused whole. */ mixed: undefined as string | undefined };
let service: Server;
let a: Academy;
let h: Awaited<ReturnType<typeof helpers>>;
beforeAll(async () => {
  service = createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    const body = JSON.parse(text);
    if (expo.down) { response.writeHead(503).end(); return; }
    if (request.url === '/send' && expo.mixed && body.some((m: { to: string }) => m.to === expo.mixed) && body.length > 0) { response.writeHead(400).end('{}'); return; }
    const error = (code: string) => ({ status: 'error', message: code, details: { error: code } });
    const data = request.url === '/send'
      ? body.map((m: { to: string; title: string; body: string }) => { const code = expo.answer.get(m.to); if (!code) expo.sent.push(m); return code ? error(code) : { status: 'ok', id: `ticket-${m.to}` }; })
      : Object.fromEntries(body.ids.filter((id: string) => expo.receipts.has(id)).map((id: string) => [id, expo.receipts.get(id) === 'ok' ? { status: 'ok' } : error(expo.receipts.get(id)!)]));
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data }));
  }).listen(0, '127.0.0.1');
  await new Promise((r) => service.once('listening', r));
  a = await startAcademy('titan', { pushUrl: `http://127.0.0.1:${(service.address() as AddressInfo).port}` });
  h = await helpers(a);
});
afterAll(async () => { await a.close(); service.close(); });
beforeEach(async () => {
  // Each test starts with nothing left to send.
  await a.courier.run();
  a.letters.length = 0; expo.sent.length = 0; expo.answer.clear(); expo.receipts.clear(); expo.down = false; expo.mixed = undefined; a.mail.down = false; a.mail.login = false; a.mail.refuses = undefined;
});

const to = (person: { email: string }) => a.letters.filter((l) => l.to === person.email);
const inbox = async (who: Person, language = 'en') => (await h.as(who, 'get', '/v1/me/notifications').set('Accept-Language', language).expect(200)).body as
  { items: { id: string; kind: string; title: string; text: string; from: string | null; read: boolean; eventId: string | null }[]; more: boolean };
const change = async (event: string, body: object, who = h.admin) => h.as(who, 'put', `/v1/events/${event}`, { version: (await h.event(event)).version, ...body });
const message = (who: Person, teamIds: string[], extra = {}) => h.as(who, 'post', '/v1/notifications', { id: randomUUID(), teamIds, title: 'Kit day', text: 'Bring both shirts.', ...extra });
const later = () => sql`UPDATE deliveries SET due_at = now() WHERE due_at IS NOT NULL`.execute(a.db);
const deliveries = (who: { id: string }) => a.db.selectFrom('deliveries').select(['channel', 'status', 'attempts', 'error']).where('user_id', '=', who.id).orderBy('id').execute();
/** A phone that stays signed in. */
async function phone(who: { email: string }, remember = true) {
  const { body } = await a.login(who.email, undefined, remember).expect(200);
  const token = `ExponentPushToken[${randomUUID().slice(0, 12)}]`;
  const session = { ...who, id: '', accessToken: body.accessToken as string, refreshToken: '' } as Person;
  await h.as(session, 'put', '/v1/me/push', { token }).expect(204);
  return { token, session };
}

describe('changes and cancellations', () => {
  test('a moved session is told to players, parents and its coach, with the old time, but not to whoever moved it', async () => {
    const [s, stranger] = [await h.squad(), await h.squad()];
    const event = await h.book(s);
    await a.courier.run();
    expect(a.letters).toEqual([]);
    await change(event, h.plan(s, { from: '18:00', to: '19:30' }), s.coach).then((r) => expect(r.status).toBe(200));
    await a.courier.run();
    for (const who of [s.parent, s.player]) {
      expect(to(who)).toHaveLength(1);
      expect(to(who)[0]!.text).toMatch(/6:00.PM to 7:30.PM[\s\S]*Before: .*5:00.PM to 6:30.PM[\s\S]*من[\s\S]*الموعد السابق/);
      expect((await inbox(who)).items).toMatchObject([{ kind: 'changed', title: `Session changed: ${s.name}`, read: false, eventId: event }]);
    }
    for (const who of [s.coach, stranger.parent, stranger.player, stranger.coach, h.admin]) expect(to(who)).toEqual([]);
    expect((await inbox(s.coach)).items).toEqual([]);
    await change(event, h.plan(s, { from: '18:00', to: '19:30' }));
    await a.courier.run();
    expect(to(s.parent)).toHaveLength(1);
  });

  test('a refused change is told to nobody', async () => {
    const s = await h.squad();
    const event = await h.book(s);
    await h.book(s, { from: '19:00', to: '20:00' });
    expect((await change(event, h.plan(s, { from: '19:30', to: '20:30' }))).status).toBe(409);
    await a.courier.run();
    expect(a.letters).toEqual([]);
  });

  test('a whole series is one message, each for its team; the past concerns nobody', async () => {
    const [s, other] = [await h.squad(), await h.squad()];
    const event = await h.book(s, { repeatUntil: new Date(Date.parse(h.day) + 21 * 86_400_000).toISOString().slice(0, 10) });
    const { laterStamp } = await h.event(event);
    await h.as(h.admin, 'put', `/v1/events/${event}/cancelled`, { version: 1, following: true, laterStamp }).expect(204);
    await a.courier.run();
    expect(to(s.parent)).toHaveLength(1);
    expect(to(s.parent)[0]!.text).toMatch(/3 more sessions are cancelled too/);
    expect(to(s.coach)).toHaveLength(1);

    const moving = await h.book(s);
    await h.as(h.admin, 'put', `/v1/teams/${other.team}/coaches/${s.coach.id}`).expect(204);
    expect((await change(moving, h.plan(s, { teamId: other.team }))).status).toBe(200);
    expect((await inbox(s.parent)).items[0]).toMatchObject({ kind: 'cancelled', title: `Session cancelled: ${s.name}`, eventId: null });
    expect((await inbox(other.parent)).items[0]).toMatchObject({ kind: 'changed', title: `Session changed: ${other.name}`, eventId: moving });

    await a.courier.run();
    a.letters.length = 0;
    const old = await h.book(s, { from: '08:00', to: '09:00' });
    await h.shift(old, -300);
    const { day, from, to: end } = await h.event(old);
    expect((await change(old, h.plan(s, { day, from, to: end, type: 'tactics' }))).status).toBe(200);
    await a.courier.run();
    expect(a.letters).toEqual([]);
  });

  test('archiving a team tells it once that its sessions are off', async () => {
    const s = await h.squad();
    await h.book(s); await h.book(s, { from: '10:00', to: '11:00' });
    await h.as(h.admin, 'put', `/v1/teams/${s.team}/archived`, { archived: true }).expect(204);
    await a.courier.run();
    expect(to(s.parent)).toHaveLength(1);
    expect(to(s.parent)[0]!.text).toMatch(/1 more session is cancelled too/);
  });
});

describe('reminders', () => {
  test('a day and an hour before, once each, to families only, also with two couriers at once', async () => {
    const s = await h.squad();
    const event = await h.book(s);
    await a.courier.run();
    expect(a.letters).toEqual([]);
    await h.shift(event, 23 * 60);
    await Promise.all([a.courier.run(), a.courier.run(), a.courier.run()]);
    await a.courier.run();
    expect(to(s.parent)).toHaveLength(1);
    expect(to(s.player)).toHaveLength(1);
    expect(to(s.coach)).toEqual([]);
    expect(to(s.parent)[0]!.subject).toContain(`Reminder: ${s.name}`);
    // The time is part of what was reminded of, so the same event in an hour is a new reminder.
    await h.shift(event, 55);
    await a.courier.run(); await a.courier.run();
    expect(to(s.parent)).toHaveLength(2);
  });

  test('a late start does not send both; a cancelled or past session sends none', async () => {
    const s = await h.squad();
    const [soon, off, past] = [await h.book(s), await h.book(s, { from: '10:00', to: '11:00' }), await h.book(s, { from: '12:00', to: '13:00' })];
    await a.db.updateTable('events').set({ cancelled_at: new Date() }).where('id', '=', off).execute();
    await h.shift(soon, 90); await h.shift(off, 50); await h.shift(past, -10, 30);
    await a.courier.run();
    expect(a.letters).toEqual([]);
    await h.shift(soon, 45);
    await a.courier.run();
    expect(to(s.parent)).toHaveLength(1);
  });

  test('moving a session within the day is told once, and the hour reminder follows the new time', async () => {
    const s = await h.squad();
    const event = await h.book(s);
    const clock = (at: Date) => ({ day: at.toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }), time: at.toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' }) });
    await h.shift(event, 28 * 60);
    const target = clock(new Date(Date.now() + 20 * 3_600_000));
    const end = clock(new Date(Date.now() + 21 * 3_600_000));
    expect((await change(event, h.plan(s, { day: target.day, from: target.time, to: end.time }))).status).toBe(200);
    await a.courier.run();
    expect(to(s.parent).map((l) => l.subject)).toEqual([expect.stringContaining('Session changed')]);
    await h.shift(event, 58);
    await a.courier.run();
    expect(to(s.parent)).toHaveLength(2);
  });

  test('one that was written but not sent is dropped when the session is cancelled or has begun', async () => {
    const [s, late] = [await h.squad(), await h.squad()];
    const [event, second] = [await h.book(s), await h.book(late)];
    await h.shift(event, 50); await h.shift(second, 40);
    a.mail.down = true;
    await a.courier.run();
    a.mail.down = false;
    await h.as(h.admin, 'put', `/v1/events/${event}/cancelled`, { version: 1 }).expect(204);
    await a.db.updateTable('notifications').set({ expires_at: new Date(Date.now() - 1000) }).where('event_id', '=', second).execute();
    await later();
    await a.courier.run();
    expect(to(s.parent).map((l) => l.subject)).toEqual([expect.stringContaining('Session cancelled')]);
    expect(to(late.parent)).toEqual([]);
    expect((await deliveries(late.parent)).map((d) => d.status)).toEqual(['failed']);
  });

  test('an administrator can switch each one off', async () => {
    const s = await h.squad();
    await h.as(s.coach, 'put', '/v1/settings/notifications', { remindDay: false, remindHour: true }).expect(403);
    await h.as(h.admin, 'put', '/v1/settings/notifications', { remindDay: false, remindHour: true }).expect(204);
    const event = await h.book(s);
    await h.shift(event, 600);
    await a.courier.run();
    expect(a.letters).toEqual([]);
    await h.shift(event, 50);
    await a.courier.run();
    expect(to(s.parent)).toHaveLength(1);
    await h.as(h.admin, 'put', '/v1/settings/notifications', { remindDay: true, remindHour: true }).expect(204);
    expect((await h.as(h.admin, 'get', '/v1/settings/notifications').expect(200)).body).toEqual({ remindDay: true, remindHour: true });
  });
});

describe('what is no longer true is not sent', () => {
  /** Everything written so far waits for another try, while what follows goes out at once. */
  const stuck = async () => { a.mail.down = true; await a.courier.run(); a.mail.down = false; };

  test('nobody hears of a change after the cancellation, or of the first of two moves after the second', async () => {
    const [s, twice] = [await h.squad(), await h.squad()];
    const [event, moved] = [await h.book(s), await h.book(twice)];
    await change(event, h.plan(s, { from: '18:00', to: '19:00' }));
    await change(moved, h.plan(twice, { from: '18:00', to: '19:00' }));
    await stuck();
    await h.as(h.admin, 'put', `/v1/events/${event}/cancelled`, { version: 2 }).expect(204);
    await change(moved, h.plan(twice, { from: '20:00', to: '21:00' }));
    await a.courier.run(); await later(); await a.courier.run();
    expect(to(s.parent).map((l) => l.subject)).toEqual([expect.stringContaining('Session cancelled')]);
    expect(to(twice.parent).map((l) => l.text)).toEqual([expect.stringMatching(/8:00.PM to 9:00.PM/)]);
  });

  test('a waiting reminder is dropped when the session went to another team or another place', async () => {
    const [s, other, venue] = [await h.squad(), await h.squad(), await h.squad()];
    const hall = await h.made('/v1/venues', { name: h.unique('Pitch') });
    await h.as(h.admin, 'put', `/v1/teams/${other.team}/coaches/${s.coach.id}`).expect(204);
    const [event, elsewhere] = [await h.book(s), await h.book(venue)];
    await h.shift(event, 300); await h.shift(elsewhere, 300);
    await stuck();
    const same = async (id: string) => { const { day, from, to: end } = await h.event(id); return { day, from, to: end }; };
    expect((await change(event, h.plan(s, { ...(await same(event)), teamId: other.team }))).status).toBe(200);
    expect((await change(elsewhere, h.plan(venue, { ...(await same(elsewhere)), venueId: hall }))).status).toBe(200);
    await a.courier.run(); await later(); await a.courier.run();
    expect(to(s.parent).map((l) => l.subject)).toEqual([expect.stringContaining('Session cancelled')]);
    expect(to(venue.parent).map((l) => l.subject)).toEqual([expect.stringContaining('Session changed')]);
  });

  test('a change to many sessions is still told when the first of them moved again, without the old time', async () => {
    const s = await h.squad();
    const event = await h.book(s, { repeatUntil: new Date(Date.parse(h.day) + 14 * 86_400_000).toISOString().slice(0, 10) });
    const { laterStamp } = await h.event(event);
    await change(event, h.plan(s, { from: '18:00', to: '19:00', following: true, laterStamp }));
    await stuck();
    await change(event, h.plan(s, { from: '20:00', to: '21:00' }));
    await a.courier.run(); await later(); await a.courier.run();
    expect(to(s.parent)).toHaveLength(2);
    const late = to(s.parent)[1]!;
    expect(late.subject).toContain('Sessions changed');
    expect(late.text).not.toMatch(/6:00/);
  });
});

describe('delivery', () => {
  test('a refused mail login loses nothing', async () => {
    const s = await h.squad();
    a.mail.login = true;
    await message(h.admin, [s.team]).expect(201);
    await a.courier.run();
    expect((await deliveries(s.parent))[0]).toMatchObject({ status: 'waiting', error: 'smtp 535' });
    a.mail.login = false;
    await later(); await a.courier.run();
    expect(to(s.parent)).toHaveLength(1);
  });

  test('one phone the push service refuses does not stop the others', async () => {
    const people = [await h.squad(), await h.squad(), await h.squad()];
    const phones = [];
    for (const s of people) phones.push(await phone(s.parent));
    expo.mixed = phones[1]!.token;
    await message(h.admin, people.map((s) => s.team)).expect(201);
    await a.courier.run();
    expect(expo.sent.map((m) => m.to).sort()).toEqual([phones[0]!.token, phones[2]!.token].sort());
    expect(to(people[1]!.parent)).toHaveLength(1);
  });

  test('registering a phone and signing out at the same moment: never an error', async () => {
    const s = await h.squad();
    for (let i = 0; i < 12; i++) {
      const { session, token } = await phone(s.parent);
      const [set, out] = await Promise.all([h.as(session, 'put', '/v1/me/push', { token }), h.as(session, 'post', '/v1/auth/logout')]);
      expect(out.status).toBe(204);
      expect([204, 401]).toContain(set.status);
    }
  });

  test('a slow mail server holds up neither reminders nor phones', async () => {
    // With its own clock running, as in production.
    const b = await startAcademy('rival', { pushUrl: a.config.pushUrl, courierSeconds: 0.05 });
    let answer = () => {};
    b.mail.until = new Promise((r) => { answer = r; });
    try {
      const g = await helpers(b);
      const [s, second] = [await g.squad(), await g.squad()];
      const { body } = await b.login(s.player.email, undefined, true).expect(200);
      await g.as({ ...s.player, accessToken: body.accessToken }, 'put', '/v1/me/push', { token: 'ExpoPushToken[slow-mail]' }).expect(204);
      const event = await g.book(second);
      const waitFor = async (what: () => Promise<boolean> | boolean) => { for (let i = 0; i < 100 && !(await what()); i++) await new Promise((r) => setTimeout(r, 50)); return what(); };
      const send = () => g.as(g.admin, 'post', '/v1/notifications', { id: randomUUID(), teamIds: [s.team], title: 'Kit day', text: 'Now.' }).expect(201);
      await send();
      expect(await waitFor(async () => (await b.db.selectFrom('deliveries').select('id').where('channel', '=', 'email').where('attempts', '>', 0).execute()).length > 0)).toBe(true);
      await send();
      await g.shift(event, 50);
      expect(await waitFor(() => expo.sent.filter((m) => m.to === 'ExpoPushToken[slow-mail]').length === 2)).toBe(true);
      expect(await waitFor(async () => (await b.db.selectFrom('notifications').select('id').where('kind', '=', 'reminder').execute()).length === 1)).toBe(true);
      expect(b.letters).toEqual([]);
    } finally { b.mail.until = undefined; answer(); await b.close(); }
  });

  test('the email leads somewhere this person may go, with the academy in the link', async () => {
    const s = await h.squad();
    const event = await h.book(s);
    await change(event, h.plan(s, { type: 'fitness' }));
    await a.courier.run();
    expect(to(s.parent)[0]!.text).toContain(`http://app.test/calendar/${event}?academy=titan`);
    expect(to(s.parent)[0]!.text).toMatch(/It was Training/);
    await h.as(h.admin, 'put', `/v1/teams/${s.team}/archived`, { archived: true }).expect(204);
    await a.courier.run();
    expect(to(s.parent)[1]!.text).toContain('http://app.test/notifications?academy=titan');
  });


  test('a mail server that is down is tried again until it works, then no more', async () => {
    const s = await h.squad();
    a.mail.down = true;
    await message(h.admin, [s.team]).expect(201);
    await a.courier.run();
    expect(await deliveries(s.parent)).toEqual([{ channel: 'email', status: 'waiting', attempts: 1, error: 'mail server unreachable' }]);
    await a.courier.run();
    expect((await deliveries(s.parent))[0]!.attempts).toBe(1);
    a.mail.down = false;
    await later(); await a.courier.run(); await later(); await a.courier.run();
    expect(to(s.parent)).toHaveLength(1);
    expect(await deliveries(s.parent)).toEqual([{ channel: 'email', status: 'sent', attempts: 2, error: null }]);
  });

  test('while one courier waits for a slow mail server, another does not send the same again', async () => {
    const s = await h.squad();
    await message(h.admin, [s.team]).expect(201);
    let answer = () => {};
    a.mail.until = new Promise((r) => { answer = r; });
    const first = a.courier.run();
    while ((await deliveries(s.parent))[0]!.attempts === 0) await new Promise((r) => setTimeout(r, 20));
    const second = a.courier.run();
    await new Promise((r) => setTimeout(r, 300));
    a.mail.until = undefined;
    answer();
    await Promise.all([first, second]);
    expect(to(s.parent)).toHaveLength(1);
  });

  test('gives up after a day, or at once when the address does not exist, and the history says so', async () => {
    const s = await h.squad();
    a.mail.refuses = s.player.email;
    await message(h.admin, [s.team]).expect(201);
    await a.courier.run();
    expect(await deliveries(s.player)).toEqual([{ channel: 'email', status: 'failed', attempts: 1, error: 'smtp 550' }]);
    const { items: [latest] } = (await h.as(h.admin, 'get', '/v1/notifications').expect(200)).body;
    expect(latest).toMatchObject({ kind: 'message', people: 3, reached: 2, failed: 1, waiting: 0, read: 0, teams: [s.name], by: 'Test admin' });
    const { recipients } = (await h.as(h.admin, 'get', `/v1/notifications/${latest.id}`).expect(200)).body;
    expect(recipients.find((r: { id: string }) => r.id === s.player.id)).toMatchObject({ read: false, deliveries: [{ channel: 'email', status: 'failed' }] });
    a.mail.down = true;
    await message(h.admin, [s.team]).expect(201);
    for (let i = 0; i < 10; i++) { await a.courier.run(); await later(); }
    expect((await deliveries(s.parent)).at(-1)).toMatchObject({ status: 'waiting', attempts: 10 });
    await sql`UPDATE deliveries SET attempts = 26 WHERE status = 'waiting'`.execute(a.db);
    for (let i = 0; i < 3; i++) { await a.courier.run(); await later(); }
    expect((await deliveries(s.parent)).at(-1)).toMatchObject({ status: 'failed', error: 'mail server unreachable' });
  });

  test('a phone gets a push in its language instead of an email, and it is followed up to the receipt', async () => {
    const s = await h.squad();
    const { token, session } = await phone(s.parent);
    await h.as(session, 'put', '/v1/me/language', { language: 'ar' }).expect(204);
    const event = await h.book(s);
    await h.as(h.admin, 'put', `/v1/events/${event}/cancelled`, { version: 1 }).expect(204);
    await a.courier.run();
    expect(to(s.parent)).toEqual([]);
    expect(expo.sent).toMatchObject([{ to: token, title: expect.stringMatching(/^إلغاء حصة/) }]);
    // No child's name leaves for Apple or Google.
    expect(JSON.stringify(expo.sent)).not.toMatch(/Child/);
    expect((await deliveries(s.parent))[0]!.status).toBe('sent');
    expo.receipts.set(`ticket-${token}`, 'ok');
    await later(); await a.courier.run();
    expect((await deliveries(s.parent))[0]!.status).toBe('delivered');
    await h.as(h.admin, 'put', `/v1/teams/${s.team}/archived`, { archived: true }).expect(204);
  });

  test('when no phone can be reached an email takes over, and a dead phone is forgotten', async () => {
    const s = await h.squad();
    const [first, second] = [await phone(s.parent), await phone(s.parent)];
    expo.answer.set(first.token, 'DeviceNotRegistered');
    await message(h.admin, [s.team]).expect(201);
    await a.courier.run();
    expect(expo.sent.map((m) => m.to)).toEqual([second.token]);
    expect(to(s.parent)).toEqual([]);
    expect(await a.db.selectFrom('push_devices').select('token').where('token', '=', first.token).execute()).toEqual([]);
    // Now the other one turns out dead only in the receipt.
    expo.receipts.set(`ticket-${second.token}`, 'DeviceNotRegistered');
    await later(); await a.courier.run(); await a.courier.run();
    expect(to(s.parent)).toHaveLength(1);

    await phone(s.parent);
    expo.down = true;
    await message(h.admin, [s.team]).expect(201);
    for (let i = 0; i < 4; i++) { await a.courier.run(); await later(); }
    expect(to(s.parent)).toHaveLength(2);
  });

  test('a phone that does not stay signed in, or was not used for a month, gets no push', async () => {
    const s = await h.squad();
    await phone(s.parent, false);
    const { session } = await phone(s.player);
    await a.db.updateTable('sessions').set({ last_used_at: new Date(Date.now() - 31 * 86_400_000) }).where('user_id', '=', s.player.id).where('remember', '=', true).execute();
    expect(session.accessToken).toBeTruthy();
    await message(h.admin, [s.team]).expect(201);
    await a.courier.run();
    expect(expo.sent).toEqual([]);
    expect([to(s.parent).length, to(s.player).length]).toEqual([1, 1]);
  });

  test('signing out silences the phone, also for what was already written; so does signing in as somebody else', async () => {
    const [s, other] = [await h.squad(), await h.squad()];
    const mine = await phone(s.parent);
    await message(h.admin, [s.team]).expect(201);
    await h.as(mine.session, 'post', '/v1/auth/logout').expect(204);
    await a.courier.run();
    expect(expo.sent).toEqual([]);
    expect(to(s.parent)).toHaveLength(1);
    const shared = await phone(s.parent);
    const { body } = await a.login(other.parent.email, undefined, true).expect(200);
    await h.as({ ...other.parent, accessToken: body.accessToken }, 'put', '/v1/me/push', { token: shared.token }).expect(204);
    await message(h.admin, [s.team]).expect(201);
    await a.courier.run();
    expect(expo.sent).toEqual([]);
    expect(to(s.parent)).toHaveLength(2);
    await h.as(mine.session, 'put', '/v1/me/push', { token: 'https://evil.test' }).expect(401);
    await h.as(s.parent, 'put', '/v1/me/push', { token: 'https://evil.test' }).expect(400);
  });
});

describe('messages', () => {
  test('a coach writes to their own teams only, each person hears it once, and a second press sends nothing', async () => {
    const [s, other] = [await h.squad(), await h.squad()];
    const both = await h.made('/v1/teams', { name: h.unique('Team'), sportId: await h.made('/v1/sports', { name: h.unique('Sport') }) });
    await h.as(h.admin, 'put', `/v1/teams/${both}/coaches/${s.coach.id}`).expect(204);
    await h.as(h.admin, 'put', `/v1/teams/${both}/players/${s.child}`, { status: 'injured' }).expect(204);
    for (const who of [s.parent, s.player]) await message(who, [s.team]).expect(403);
    await message(s.coach, [s.team, other.team]).expect(404);
    await h.as(s.coach, 'post', '/v1/notifications/audience', { teamIds: [other.team] }).expect(404);
    expect((await h.as(s.coach, 'post', '/v1/notifications/audience', { teamIds: [s.team, both] }).expect(200)).body).toEqual({ people: 2 });
    const id = randomUUID();
    await Promise.all([message(s.coach, [s.team, both], { id }).expect(201), message(s.coach, [s.team, both], { id }).expect(201)]);
    await message(h.admin, [s.team], { id }).expect(409);
    await a.courier.run();
    expect(to(s.parent)).toHaveLength(1);
    expect(to(s.parent)[0]).toMatchObject({ subject: 'Kit day | titan academy', text: expect.stringMatching(/^Bring both shirts\.\n\nTest coach, titan academy/) });
    expect(to(other.parent)).toEqual([]);
    expect((await inbox(s.parent, 'ar')).items[0]).toMatchObject({ title: 'Kit day', from: 'Test coach' });
  });

  test('refuses what cannot be sent, in words that help', async () => {
    const s = await h.squad();
    const empty = await h.made('/v1/teams', { name: h.unique('Team'), sportId: await h.made('/v1/sports', { name: h.unique('Sport') }) });
    for (const [extra, says] of [[{ title: ' ' }, /title/], [{ title: 'a\r\nBcc: x@y.z' }, /title/], [{ text: '  ' }, /message/], [{ text: 'x'.repeat(1001) }, /message/], [{ teamIds: [] }, /team/]] as const) {
      const answer = await message(h.admin, [s.team], extra).expect(400);
      expect(answer.body.message).toMatch(says);
    }
    expect((await message(h.admin, [empty]).expect(409)).body.message).toMatch(/nobody/);
    await h.as(h.admin, 'put', `/v1/teams/${empty}/archived`, { archived: true }).expect(204);
    await message(h.admin, [empty]).expect(404);
  });

  test('the history shows a coach their teams only, and never who else got it', async () => {
    const [s, other] = [await h.squad(), await h.squad()];
    await message(h.admin, [s.team, other.team]).expect(201);
    await message(h.admin, [other.team], { title: 'Only them' }).expect(201);
    const { items } = (await h.as(s.coach, 'get', '/v1/notifications').expect(200)).body;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: 'Kit day', teams: [s.name], people: 6 });
    expect((await h.as(s.coach, 'get', `/v1/notifications/${items[0].id}`).expect(200)).body.recipients).toEqual([]);
    const theirs = (await h.as(other.coach, 'get', '/v1/notifications').expect(200)).body.items[0];
    expect(theirs.title).toBe('Only them');
    await h.as(s.coach, 'get', `/v1/notifications/${theirs.id}`).expect(404);
    for (const who of [s.parent, s.player]) await h.as(who, 'get', '/v1/notifications').expect(403);
  });
});

test('reading marks what was on the screen, and only for the reader', async () => {
  const s = await h.squad();
  const unread = async (who: Person) => (await h.as(who, 'get', '/v1/me/notifications/unread').expect(200)).body.unread;
  for (const title of ['One', 'Two', 'Three']) await message(h.admin, [s.team], { title }).expect(201);
  const { items } = await inbox(s.parent);
  expect(items.map((i) => i.title)).toEqual(['Three', 'Two', 'One']);
  await h.as(s.parent, 'put', '/v1/me/notifications/read', { ids: [items[1]!.id, items[2]!.id] }).expect(204);
  expect((await inbox(s.parent)).items.map((i) => i.read)).toEqual([false, true, true]);
  expect([await unread(s.parent), await unread(s.player)]).toEqual([1, 3]);
  // Somebody else's notification marks nothing.
  const other = await h.squad();
  await message(h.admin, [other.team]).expect(201);
  await h.as(s.parent, 'put', '/v1/me/notifications/read', { ids: [(await inbox(other.parent)).items[0]!.id] }).expect(204);
  expect(await unread(s.parent)).toBe(1);
});

test('long lists come in pages without a gap', async () => {
  const s = await h.squad();
  for (let i = 0; i < 53; i++) await message(h.admin, [s.team], { title: `Note ${i}` }).expect(201);
  const first = await inbox(s.parent);
  expect([first.items.length, first.more]).toEqual([50, true]);
  await h.as(s.parent, 'put', '/v1/me/notifications/read', { ids: first.items.map((i) => i.id) }).expect(204);
  const { body: rest } = await h.as(s.parent, 'get', `/v1/me/notifications?before=${first.items[49]!.id}`).expect(200);
  expect([rest.items.map((i: { title: string }) => i.title), rest.more]).toEqual([['Note 2', 'Note 1', 'Note 0'], false]);
  // What was never on the screen stays new.
  expect(rest.items.map((i: { read: boolean }) => i.read)).toEqual([false, false, false]);
});
