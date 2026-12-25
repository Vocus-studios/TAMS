import { sql } from 'kysely';
import { loadConfig } from '../src/config';
import { addDays, rangeOf } from '../src/calendar/schedule';
import { Academy, bearer, startAcademy } from './harness';

let a: Academy;
let admin: Person;
beforeAll(async () => { a = await startAcademy(); admin = await a.signIn('admin'); });
afterAll(() => a.close());

type Person = Awaited<ReturnType<Academy['signIn']>>;
type Method = 'get' | 'post' | 'put';
interface Event { id: string; day: string; from: string; to: string; cancelled: boolean; coachId: string | null; coach: string | null; teamId: string; version: number; later: number; laterStamp: string | null; started: boolean }
let counter = 0;
const unique = (name: string) => `${name} ${++counter}`;
const as = (who: Person, method: Method, path: string, body?: object) => {
  const call = a.http()[method](path).set(bearer(who.accessToken));
  return body ? call.send(body) : call;
};
const made = async (path: string, body: object) => (await as(admin, 'post', path, body).expect(201)).body.id as string;
const venue = () => made('/v1/venues', { name: unique('Pitch') });
/** A team with its own coach, family and venue. */
async function squad() {
  const [coach, parent, player] = await Promise.all([a.signIn('coach'), a.signIn('parent'), a.signIn('player')]);
  const sportId = await made('/v1/sports', { name: unique('Sport') });
  const name = unique('Team');
  const [team, child, venueId] = [await made('/v1/teams', { name, sportId }), await made('/v1/players', { fullName: unique('Child'), dateOfBirth: '2015-01-01' }), await venue()];
  await a.db.updateTable('players').set({ user_id: player.id }).where('id', '=', child).execute();
  for (const path of [`teams/${team}/coaches/${coach.id}`, `players/${child}/guardians/${parent.id}`]) await as(admin, 'put', `/v1/${path}`).expect(204);
  await as(admin, 'put', `/v1/teams/${team}/players/${child}`, { status: 'active' }).expect(204);
  return { coach, parent, player, team, name, child, venueId };
}
type Squad = Awaited<ReturnType<typeof squad>>;
const day = addDays(new Date().toISOString().slice(0, 10), 30);
const plan = (s: Squad, extra = {}) => ({ type: 'training', teamId: s.team, coachId: s.coach.id, venueId: s.venueId, day, from: '17:00', to: '18:30', ...extra });
const book = async (s: Squad, extra = {}, who = admin) => (await as(who, 'post', '/v1/events', plan(s, extra)).expect(201)).body.id as string;
const one = async (id: string, who = admin) => (await as(who, 'get', `/v1/events/${id}`).expect(200)).body as Event;
const listed = async (who: Person, query: string) => (await as(who, 'get', `/v1/events?${query}`).expect(200)).body as { today: string; day: string; from: string; to: string; events: Event[] };

describe('clashes', () => {
  test('the same team, coach or venue cannot be in two places; one may start as another ends', async () => {
    const [mine, other] = [await squad(), await squad()];
    await as(admin, 'put', `/v1/teams/${other.team}/coaches/${mine.coach.id}`).expect(204);
    await book(mine);
    const clash = async (body: object) => {
      const answer = await as(admin, 'post', '/v1/events', body).expect(409);
      expect(answer.body.message).toMatch(/overlaps/);
      return answer.body.clashes;
    };
    const slot = { day, from: '17:00', to: '18:30', team: mine.name, sport: null };
    expect(await clash(plan(mine, { venueId: other.venueId, from: '18:29', to: '19:00' }))).toEqual([{ ...slot, busy: ['team', 'coach'] }]);
    expect(await clash(plan(other, { coachId: mine.coach.id }))).toEqual([{ ...slot, busy: ['coach'] }]);
    expect(await clash(plan(other, { venueId: mine.venueId, from: '16:00', to: '17:01' }))).toEqual([{ ...slot, busy: ['venue'] }]);
    await book(mine, { from: '18:30', to: '19:30' });
    await book(mine, { from: '16:00', to: '17:00' });
    await book(other);
  });

  test('parallel requests for one slot: exactly one is saved, for the team, the coach and the venue', async () => {
    const [mine, other] = [await squad(), await squad()];
    await as(admin, 'put', `/v1/teams/${other.team}/coaches/${mine.coach.id}`).expect(204);
    const races: [object, object][] = [
      [plan(mine), plan(mine, { venueId: other.venueId })],
      [plan(mine, { from: '08:00', to: '09:00' }), plan(other, { coachId: mine.coach.id, from: '08:30', to: '09:30' })],
      [plan(mine, { from: '10:00', to: '11:00' }), plan(other, { venueId: mine.venueId, from: '10:30', to: '11:30' })],
    ];
    for (const pair of races) {
      // More requests than database connections, so a booking that needed a second connection would hang here.
      const answers = await Promise.all(Array.from({ length: 24 }, (_, i) => as(admin, 'post', '/v1/events', pair[i % 2])));
      expect(answers.map((r) => r.status).sort()).toEqual([201, ...Array(23).fill(409)]);
    }
  });

  test('the database refuses an overlap by itself, also between moves', async () => {
    const [mine, other] = [await squad(), await squad()];
    const [first] = [await book(mine), await book(other, { from: '19:00', to: '20:00' })];
    const row = await a.db.selectFrom('events').selectAll().where('id', '=', first).executeTakeFirstOrThrow();
    const { id: _, ...copy } = row;
    for (const change of [{ team_id: other.team, coach_id: other.coach.id }, { team_id: other.team, venue_id: other.venueId }, { coach_id: other.coach.id, venue_id: other.venueId }]) {
      await expect(a.db.insertInto('events').values({ ...copy, ...change }).execute()).rejects.toMatchObject({ code: '23P01' });
    }
  });

  test('a coach learns that a slot is taken, but not by which team when it is not theirs', async () => {
    const [mine, other] = [await squad(), await squad()];
    await book(other);
    const { body } = await as(mine.coach, 'post', '/v1/events', plan(mine, { venueId: other.venueId })).expect(409);
    expect(body.clashes).toEqual([{ day, from: '17:00', to: '18:30', team: null, sport: null, busy: ['venue'] }]);
    expect(JSON.stringify(body)).not.toContain(other.name);
  });

  test('a cancelled session frees its slot, and saving a session does not clash with itself', async () => {
    const mine = await squad();
    const id = await book(mine);
    await as(admin, 'put', `/v1/events/${id}`, plan(mine, { version: 1, from: '17:30', to: '19:00' })).expect(200);
    await as(admin, 'put', `/v1/events/${id}/cancelled`, { version: 2 }).expect(204);
    await as(admin, 'put', `/v1/events/${id}/cancelled`, { version: 2 }).expect(204);
    await book(mine);
    expect(await one(id)).toMatchObject({ cancelled: true, from: '17:30', to: '19:00' });
    await as(admin, 'put', `/v1/events/${id}`, plan(mine, { version: 3 })).expect(409);
  });
});

describe('who may do what', () => {
  test('each person sees their own team\'s sessions; another team\'s looks like it does not exist', async () => {
    const [mine, other] = [await squad(), await squad()];
    const [own, foreign] = [await book(mine), await book(other)];
    for (const who of [mine.coach, mine.parent, mine.player]) {
      for (const view of ['day', 'week', 'month']) expect((await listed(who, `view=${view}&day=${day}`)).events.map((e) => e.id)).toEqual([own]);
      expect((await listed(who, `view=day&day=${day}&teamId=${other.team}`)).events).toEqual([]);
      expect((await listed(who, `view=day&day=${day}&coachId=${other.coach.id}`)).events).toEqual([]);
      await as(who, 'get', `/v1/events/${own}`).expect(200);
      await as(who, 'get', `/v1/events/${foreign}`).expect(404);
    }
    expect((await one(own, mine.parent))).toMatchObject({ coach: 'Test coach', day, from: '17:00', to: '18:30', cancelled: false });
  });

  test('a coach plans for their own team only; families only read; venues belong to administrators', async () => {
    const [mine, other] = [await squad(), await squad()];
    const id = await book(mine, {}, mine.coach);
    const foreign = await book(other);
    await as(mine.coach, 'post', '/v1/events', plan(other, { from: '08:00', to: '09:00' })).expect(404);
    await as(mine.coach, 'put', `/v1/events/${foreign}`, plan(mine, { version: 1 })).expect(404);
    await as(mine.coach, 'put', `/v1/events/${foreign}/cancelled`, {}).expect(404);
    await as(mine.coach, 'put', `/v1/events/${id}`, plan(other, { version: 1 })).expect(404);
    await as(mine.coach, 'post', '/v1/events', plan(mine, { coachId: other.coach.id, from: '08:00', to: '09:00' })).expect(409);
    const options = (await as(mine.coach, 'get', '/v1/events/options').expect(200)).body;
    expect(options.teams).toEqual([{ id: mine.team, name: mine.name, sport: expect.any(String), coaches: [{ id: mine.coach.id, fullName: 'Test coach' }] }]);
    for (const who of [mine.parent, mine.player]) {
      await as(who, 'get', '/v1/events/options').expect(403);
      await as(who, 'post', '/v1/events', plan(mine)).expect(403);
      await as(who, 'put', `/v1/events/${id}`, plan(mine, { version: 1 })).expect(403);
      await as(who, 'put', `/v1/events/${id}/cancelled`, {}).expect(403);
    }
    for (const who of [mine.coach, mine.parent, mine.player]) {
      await as(who, 'get', '/v1/venues').expect(403);
      await as(who, 'get', `/v1/venues/${mine.venueId}`).expect(403);
      await as(who, 'post', '/v1/venues', { name: 'Mine' }).expect(403);
      await as(who, 'put', `/v1/venues/${mine.venueId}`, { version: 1, name: 'Mine' }).expect(403);
      await as(who, 'put', `/v1/venues/${mine.venueId}/archived`, { archived: true }).expect(403);
    }
    await a.http().get('/v1/events?view=week').expect(401);
  });

  test('removing or archiving a coach leaves their coming sessions without one, and keeps the past', async () => {
    const mine = await squad();
    const second = await a.signIn('coach');
    await as(admin, 'put', `/v1/teams/${mine.team}/coaches/${second.id}`).expect(204);
    const past = await book(mine, { day: addDays(day, -60) });
    const [first, next] = [await book(mine), await book(mine, { day: addDays(day, 1), coachId: second.id })];
    const removed = await a.http().delete(`/v1/teams/${mine.team}/coaches/${mine.coach.id}`).set(bearer(admin.accessToken));
    expect(removed.status).toBe(204);
    expect(await one(first)).toMatchObject({ coach: null, coachId: null });
    expect(await one(past)).toMatchObject({ coachId: mine.coach.id });
    expect(await one(next)).toMatchObject({ coachId: second.id });
    await as(mine.coach, 'get', `/v1/events/${past}`).expect(404);
    await as(admin, 'put', `/v1/users/${second.id}/archived`, { archived: true }).expect(204);
    expect(await one(next)).toMatchObject({ coach: null });
  });

  test('a session booked at the moment its coach or team goes never keeps them', async () => {
    const first = await squad();
    const races = Array.from({ length: 12 }, (_, i) => i);
    for (const i of races) {
      const slot = plan(first, { day: addDays(day, i), repeatUntil: addDays(day, i) });
      await Promise.all([a.http().delete(`/v1/teams/${first.team}/coaches/${first.coach.id}`).set(bearer(admin.accessToken)), as(admin, 'post', '/v1/events', slot), as(admin, 'post', '/v1/events', { ...slot, from: '08:00', to: '09:00' })]);
      expect(await a.db.selectFrom('events').select('id').where('team_id', '=', first.team).where('coach_id', 'is not', null).execute()).toEqual([]);
      await as(admin, 'put', `/v1/teams/${first.team}/coaches/${first.coach.id}`).expect(204);
      await a.db.deleteFrom('events').where('team_id', '=', first.team).execute();
    }
    for (const i of races) {
      await Promise.all([as(admin, 'put', `/v1/teams/${first.team}/archived`, { archived: true }), as(admin, 'post', '/v1/events', plan(first, { day: addDays(day, i) }))]);
      expect(await a.db.selectFrom('events').select('id').where('team_id', '=', first.team).where('cancelled_at', 'is', null).execute()).toEqual([]);
      await as(admin, 'put', `/v1/teams/${first.team}/archived`, { archived: false }).expect(204);
    }
  }, 30_000);

  test('archiving a team cancels its coming sessions and frees the venue; an archived venue keeps its bookings but takes no new ones', async () => {
    const [mine, other] = [await squad(), await squad()];
    const id = await book(mine);
    await as(admin, 'put', `/v1/teams/${mine.team}/archived`, { archived: true }).expect(204);
    expect(await one(id)).toMatchObject({ cancelled: true });
    await as(mine.parent, 'get', `/v1/events/${id}`).expect(404);
    const moved = await book(other, { venueId: mine.venueId });
    await as(admin, 'put', `/v1/venues/${mine.venueId}/archived`, { archived: true }).expect(204);
    await as(admin, 'put', `/v1/events/${moved}`, plan(other, { venueId: mine.venueId, version: 1, to: '19:00' })).expect(200);
    await as(admin, 'post', '/v1/events', plan(other, { venueId: mine.venueId, day: addDays(day, 1) })).expect(409);
    await as(admin, 'post', '/v1/events', plan(mine, { venueId: other.venueId, day: addDays(day, 1) })).expect(409);
  });
});

describe('weekly series', () => {
  test('is saved whole or not at all, and changes or cancels from one session on', async () => {
    const [mine, other] = [await squad(), await squad()];
    const at = (weeks: number, days = 0) => addDays(day, weeks * 7 + days);
    await book(other, { day: at(2) });
    const { body } = await as(admin, 'post', '/v1/events', plan(mine, { venueId: other.venueId, repeatUntil: at(4) })).expect(409);
    expect(body.clashes).toMatchObject([{ day: at(2), busy: ['venue'] }]);
    const mineOnly = (await listed(mine.coach, `view=month&day=${at(2)}`)).events;
    expect(mineOnly).toEqual([]);

    const saved = (await as(admin, 'post', '/v1/events', plan(mine, { repeatUntil: at(4) })).expect(201)).body;
    expect(saved.count).toBe(5);
    expect(await one(saved.id)).toMatchObject({ day, later: 4 });
    const all = async () => (await a.db.selectFrom('events').select(['id', 'version', 'cancelled_at', sql<string>`to_char(starts_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD HH24:MI')`.as('at')])
      .where('team_id', '=', mine.team).orderBy('starts_at').execute());
    const third = (await all())[2]!;
    // A week later at the same hour: each lands where the next one was, which must not count as a clash.
    const stamp = async (event: string) => (await one(event)).laterStamp;
    await as(mine.coach, 'put', `/v1/events/${third.id}`, plan(mine, { version: 1, day: at(3), following: true, laterStamp: await stamp(third.id) })).expect(200);
    expect((await all()).map((e) => e.at)).toEqual([at(0), at(1), at(3), at(4), at(5)].map((d) => `${d} 17:00`));
    await as(mine.coach, 'put', `/v1/events/${third.id}`, plan(mine, { version: 2, day: at(3, 1), from: '19:00', to: '20:00', following: true, laterStamp: await stamp(third.id) })).expect(200);
    expect((await all()).map((e) => e.at)).toEqual([`${at(0)} 17:00`, `${at(1)} 17:00`, `${at(3, 1)} 19:00`, `${at(4, 1)} 19:00`, `${at(5, 1)} 19:00`]);
    // Only this one, by default.
    await as(mine.coach, 'put', `/v1/events/${third.id}/cancelled`, { version: 3 }).expect(204);
    expect((await all()).map((e) => !!e.cancelled_at)).toEqual([false, false, true, false, false]);
    const second = (await all())[1]!.id;
    await as(mine.coach, 'put', `/v1/events/${second}/cancelled`, { version: 1, following: true, laterStamp: await stamp(second) }).expect(204);
    expect((await all()).map((e) => !!e.cancelled_at)).toEqual([false, true, true, true, true]);
  });

  /** Four weekly sessions, oldest first. */
  const weekly = async (s: Squad, extra = {}) => {
    await as(admin, 'post', '/v1/events', plan(s, { repeatUntil: addDays((extra as { day?: string }).day ?? day, 21), ...extra })).expect(201);
    return (await a.db.selectFrom('events').select('id').where('team_id', '=', s.team).orderBy('starts_at').execute()).map((e) => e.id);
  };
  /** What the form sends: everything it shows, and what it was opened with. */
  const opened = async (id: string, change: object) => {
    const { type, teamId, coachId, venueId, day: on, from, to, version, laterStamp } = (await as(admin, 'get', `/v1/events/${id}`)).body;
    return { type, teamId, coachId, venueId, day: on, from, to, version, laterStamp, following: true, ...change };
  };

  test('changing one thing for the whole series keeps what was changed on a single session', async () => {
    const [mine, other] = [await squad(), await squad()];
    const second = await a.signIn('coach');
    await as(admin, 'put', `/v1/teams/${mine.team}/coaches/${second.id}`).expect(204);
    const [first, next, third] = await weekly(mine);
    const single = { day: addDays(day, 15), from: '10:00', to: '11:00', venueId: other.venueId, type: 'fitness' };
    await as(admin, 'put', `/v1/events/${third}`, plan(mine, { version: 1, ...single })).expect(200);
    // The second one now shares a day with the third, which must not get in the way of a change of coach.
    await as(admin, 'put', `/v1/events/${next}`, plan(mine, { version: 1, day: addDays(day, 15), from: '19:00', to: '20:00' })).expect(200);
    await as(admin, 'put', `/v1/events/${first}`, await opened(first!, { coachId: second.id })).expect(200);
    expect(await one(third!)).toMatchObject({ ...single, coachId: second.id });
    expect(await one(next!)).toMatchObject({ day: addDays(day, 15), from: '19:00', coachId: second.id });
    // A new hour does reach them all, and two of the series on one day are then named as the clash.
    const { body } = await as(admin, 'put', `/v1/events/${first}`, await opened(first!, { from: '12:00', to: '13:00' })).expect(409);
    expect(body.clashes).toEqual([{ day: addDays(day, 15), from: '12:00', to: '13:00', team: mine.name, sport: null, busy: ['team', 'coach'] }]);
  });

  test('is refused when a later session changed after the form was opened, for saving and for cancelling', async () => {
    const mine = await squad();
    const [first, next] = await weekly(mine);
    const [save, cancel] = [await opened(first!, { from: '16:00' }), await opened(first!, {})];
    await as(mine.coach, 'put', `/v1/events/${next}`, plan(mine, { version: 1, day: addDays(day, 7), from: '09:00', to: '10:00' })).expect(200);
    expect((await as(admin, 'put', `/v1/events/${first}`, save).expect(409)).body.message).toMatch(/while you were editing/);
    await as(admin, 'put', `/v1/events/${first}/cancelled`, { version: cancel.version, laterStamp: cancel.laterStamp, following: true }).expect(409);
    await as(admin, 'put', `/v1/events/${next}/cancelled`, { version: 1 }).expect(409);
    expect(await one(next!)).toMatchObject({ from: '09:00', cancelled: false });
    const { version, laterStamp } = await opened(first!, {});
    await as(admin, 'put', `/v1/events/${first}/cancelled`, { version, laterStamp, following: true }).expect(204);
    expect(await one(next!)).toMatchObject({ cancelled: true });
  });

  test('leaves sessions that already took place as they were', async () => {
    const mine = await squad();
    const start = addDays(new Date().toISOString().slice(0, 10), -10);
    const [first, past, coming] = await weekly(mine, { day: start });
    expect(await one(first!)).toMatchObject({ started: true, later: 2 });
    await as(admin, 'put', `/v1/events/${first}`, await opened(first!, { from: '08:00', to: '09:00' })).expect(200);
    expect([(await one(first!)).from, (await one(past!)).from, (await one(coming!)).from]).toEqual(['08:00', '17:00', '08:00']);
    for (const following of [false, true]) {
      const { version, laterStamp } = await opened(past!, {});
      expect((await as(admin, 'put', `/v1/events/${past}/cancelled`, { version, laterStamp, following }).expect(409)).body.message).toMatch(/already started/);
    }
    expect(await one(past!)).toMatchObject({ cancelled: false });
  });

  test('leaves alone a later session that was given to another team', async () => {
    const [mine, other] = [await squad(), await squad()];
    const { id } = (await as(admin, 'post', '/v1/events', plan(mine, { repeatUntil: addDays(day, 14) })).expect(201)).body;
    const [, , last] = await a.db.selectFrom('events').select('id').where('team_id', '=', mine.team).orderBy('starts_at').execute();
    await as(admin, 'put', `/v1/events/${last!.id}`, plan(other, { version: 1, day: addDays(day, 14) })).expect(200);
    expect(await one(id)).toMatchObject({ later: 1 });
    await as(mine.coach, 'put', `/v1/events/${id}/cancelled`, { version: 1, following: true, laterStamp: (await one(id)).laterStamp }).expect(204);
    expect(await one(last!.id)).toMatchObject({ cancelled: false, teamId: other.team });
  });
});

describe('days and hours', () => {
  test('a week starts on the academy\'s day, and a month is shown in whole weeks', () => {
    expect(rangeOf('week', '2026-12-24', 6)).toEqual({ from: '2026-12-19', to: '2026-12-25' });
    expect(rangeOf('week', '2026-12-26', 6)).toEqual({ from: '2026-12-26', to: '2027-01-01' });
    expect(rangeOf('week', '2026-12-24', 0)).toEqual({ from: '2026-12-20', to: '2026-12-26' });
    expect(rangeOf('month', '2026-12-31', 6)).toEqual({ from: '2026-11-28', to: '2027-01-01' });
    expect(rangeOf('month', '2027-02-28', 1)).toEqual({ from: '2027-02-01', to: '2027-02-28' });
  });

  test('times are the academy\'s wall clock on both sides of a clock change, and an hour that does not exist is refused', async () => {
    // Its own academy, in a place whose clock changes are certain: 28 March 2027 and 31 October 2027 at 01:00 UTC.
    const b = await startAcademy('rival', { timeZone: 'Europe/Paris', weekStart: 1 });
    const boss = await b.signIn('admin');
    const send = (path: string, body: object, method: 'post' | 'put' = 'post') => b.http()[method](path).set(bearer(boss.accessToken)).send(body);
    const id = async (path: string, body: object) => (await send(path, body).expect(201)).body.id as string;
    const coach = await b.addUser('coach');
    const team = await id('/v1/teams', { name: 'Team', sportId: await id('/v1/sports', { name: 'Judo' }) });
    await b.http().put(`/v1/teams/${team}/coaches/${coach.id}`).set(bearer(boss.accessToken)).expect(204);
    const event = { type: 'training', teamId: team, coachId: coach.id, venueId: await id('/v1/venues', { name: 'Hall' }), from: '17:00', to: '18:00' };
    await send('/v1/events', { ...event, day: '2027-03-22', repeatUntil: '2027-03-29' }).expect(201);
    const rows = await b.db.selectFrom('events').select('starts_at').orderBy('starts_at').execute();
    expect(rows.map((r) => r.starts_at.toISOString())).toEqual(['2027-03-22T16:00:00.000Z', '2027-03-29T15:00:00.000Z']);
    const { body } = await b.http().get('/v1/events?view=week&day=2027-03-29').set(bearer(boss.accessToken)).expect(200);
    expect(body).toMatchObject({ from: '2027-03-29', to: '2027-04-04', events: [{ day: '2027-03-29', from: '17:00', to: '18:00' }] });
    expect((await send('/v1/events', { ...event, day: '2027-03-28', from: '02:30', to: '04:00' }).expect(400)).body.message).toContain('2027-03-28');
    await b.close();
  });

  test('a session may end at the very moment the clocks go forward, and the message names the night it happens', async () => {
    // In Cairo, Friday 30 April 2027 has no hour between 00:00 and 01:00.
    const mine = await squad();
    await a.db.deleteFrom('events').where('team_id', '=', mine.team).execute();
    const add = (body: object) => as(admin, 'post', '/v1/events', plan(mine, body));
    const { id } = (await add({ day: '2027-04-29', from: '22:00', to: '00:00' }).expect(201)).body;
    const row = await a.db.selectFrom('events').select(['starts_at', 'ends_at']).where('id', '=', id).executeTakeFirstOrThrow();
    expect(row.ends_at.getTime() - row.starts_at.getTime()).toBe(2 * 3_600_000);
    await add({ day: '2027-04-22', from: '19:00', to: '00:00', repeatUntil: '2027-04-22' }).expect(201);
    expect((await add({ day: '2027-04-29', from: '20:00', to: '00:30' }).expect(400)).body.message).toContain('2027-04-30');
  });

  test('a late session may end after midnight and belongs to the day it starts', async () => {
    const mine = await squad();
    const id = await book(mine, { from: '23:00', to: '00:30' });
    expect((await listed(mine.parent, `view=day&day=${day}`)).events.map((e) => [e.id, e.from, e.to])).toEqual([[id, '23:00', '00:30']]);
    expect((await listed(mine.parent, `view=day&day=${addDays(day, 1)}`)).events).toEqual([]);
    await as(admin, 'post', '/v1/events', plan(mine, { day: addDays(day, 1), from: '00:00', to: '01:00' })).expect(409);
  });

  test('impossible or mistyped values are refused, never with a crash', async () => {
    const mine = await squad();
    const bad: object[] = [
      { from: '17:00', to: '17:00' }, { from: '17:00', to: '16:00' }, { from: '07:00', to: '19:01' }, { from: '24:00' }, { from: '5pm' }, { from: 1700 },
      { day: '2027-02-30' }, { day: '2062-01-01' }, { day: '1999-01-01' }, { day: 'soon' }, { day: null }, { type: 'party' }, { teamId: 'x' }, { coachId: null }, { venueId: undefined },
      { repeatUntil: addDays(day, -1) }, { repeatUntil: addDays(day, 400) }, { repeatUntil: '2027-02-30' }, { cancelled: true },
    ];
    for (const extra of bad) expect([extra, (await as(admin, 'post', '/v1/events', plan(mine, extra))).status]).toEqual([extra, 400]);
    const nobody = '00000000-0000-4000-8000-000000000000';
    await as(admin, 'post', '/v1/events', plan(mine, { teamId: nobody })).expect(404);
    await as(admin, 'post', '/v1/events', plan(mine, { venueId: nobody })).expect(404);
    for (const query of ['', 'view=year', 'view=day&day=2027-02-30', 'view=day&day=x', 'view=week&day=0001-01-01', 'view=day&day=0000-01-01', 'view=month&day=9999-12-01', 'view=next&day=9999-12-31', 'view=day&teamId=x', 'view=day&type=party']) await as(admin, 'get', `/v1/events?${query}`).expect(400);
    expect((await listed(admin, `view=month&day=${day}&type=trial`)).events).toEqual([]);
    await as(admin, 'post', '/v1/events', plan(mine, { repeatUntil: '' })).expect(201);
  });

  test('"next" shows the coming seven days without what is over', async () => {
    const mine = await squad();
    const { today } = await listed(mine.coach, 'view=next');
    await book(mine, { day: addDays(today, -1), from: '10:00', to: '11:00' });
    const [soon, later] = [await book(mine, { day: addDays(today, 6) }), await book(mine, { day: addDays(today, 7) })];
    const seen = (await listed(mine.parent, 'view=next')).events.map((e) => e.id);
    expect(seen).toEqual([soon]);
    expect(seen).not.toContain(later);
  });

  test('booking while the coach and administrators are being edited never deadlocks', async () => {
    const mine = await squad();
    const statuses: number[] = [];
    for (let round = 0; round < 6; round++) {
      const { version } = (await as(admin, 'get', `/v1/users/${mine.coach.id}`)).body;
      const answers = await Promise.all(Array.from({ length: 4 }, (_, i) => [
        as(admin, 'post', '/v1/events', plan(mine, { day: addDays(day, round), from: `0${i}:00`, to: `0${i}:30`, repeatUntil: addDays(day, round + 280) })),
        as(admin, 'put', `/v1/users/${mine.coach.id}`, { version, fullName: 'Test coach', email: mine.coach.email }),
      ]).flat());
      statuses.push(...answers.map((r) => r.status));
      await a.db.deleteFrom('events').where('team_id', '=', mine.team).execute();
    }
    expect(statuses.filter((s) => s >= 500)).toEqual([]);
  }, 30_000);

  test('two teams with one name are told apart by their sport', async () => {
    const mine = await squad();
    const sport = unique('Sport');
    const twin = await made('/v1/teams', { name: mine.name, sportId: await made('/v1/sports', { name: sport }) });
    await as(admin, 'put', `/v1/teams/${twin}/coaches/${mine.coach.id}`).expect(204);
    await book(mine, { teamId: twin });
    expect((await listed(admin, `view=day&day=${day}&teamId=${twin}`)).events).toMatchObject([{ team: mine.name, sport }]);
    expect((await as(admin, 'post', '/v1/events', plan(mine)).expect(409)).body.clashes).toMatchObject([{ team: mine.name, sport }]);
    const { teams } = (await as(mine.coach, 'get', '/v1/events/options')).body;
    expect(teams.map((t: { sport: string }) => t.sport)).toContain(sport);
    // Nothing is added where the name alone is enough.
    const other = await squad();
    expect(await one(await book(other))).toMatchObject({ sport: null });
  });

  test('a stale form is refused, and a wrong clock setting stops the server at start', async () => {
    const mine = await squad();
    const id = await book(mine);
    await as(mine.coach, 'put', `/v1/events/${id}`, plan(mine, { version: 1, type: 'fitness' })).expect(200);
    expect((await as(admin, 'put', `/v1/events/${id}`, plan(mine, { version: 1 })).expect(409)).body.message).toMatch(/while you were editing/);
    const env = { ACADEMY_SLUG: 'x', ACADEMY_NAME: 'x', DATABASE_URL: 'x', JWT_ACCESS_SECRET: 'a'.repeat(32), JWT_REFRESH_SECRET: 'b'.repeat(32) };
    expect(loadConfig(env)).toMatchObject({ timeZone: 'Africa/Cairo', weekStart: 6 });
    expect(() => loadConfig({ ...env, ACADEMY_TIME_ZONE: 'Cairo time' })).toThrow('ACADEMY_TIME_ZONE');
    expect(() => loadConfig({ ...env, ACADEMY_WEEK_START: 'friday' })).toThrow('ACADEMY_WEEK_START');
  });
});

test('venues: one name each whatever the spelling, found by address, stale saves refused', async () => {
  const id = await made('/v1/venues', { name: 'ملعب أحمد', address: 'Nile Street 5' });
  await as(admin, 'post', '/v1/venues', { name: 'ملعب احمد' }).expect(409);
  await as(admin, 'post', '/v1/venues', { name: '..' }).expect(400);
  expect((await as(admin, 'get', '/v1/venues?search=nile')).body).toEqual([{ id, name: 'ملعب أحمد', address: 'Nile Street 5', version: 1, archived: false }]);
  await as(admin, 'put', `/v1/venues/${id}`, { version: 1, name: 'North pitch' }).expect(200);
  await as(admin, 'put', `/v1/venues/${id}`, { version: 1, name: 'South pitch' }).expect(409);
});
