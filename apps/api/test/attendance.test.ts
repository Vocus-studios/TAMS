import { Academy, startAcademy } from './harness';
import { helpers, Person } from './squad';

let a: Academy;
let h: Awaited<ReturnType<typeof helpers>>;
beforeAll(async () => { a = await startAcademy(); h = await helpers(a); });
afterAll(() => a.close());

const list = async (who: Person, event: string) => (await h.as(who, 'get', `/v1/events/${event}/attendance`).expect(200)).body as
  { started: boolean; over: boolean; locked: boolean; lockedBy: string | null; players: { id: string; fullName: string; status: string | null; injured: boolean }[] };
type Marks = [string, string | null][];
/** What the screen shows at this moment, which is what it sends along. */
const shown = async (event: string): Promise<Marks> => (await list(h.admin, event)).players.map((p) => [p.id, p.status]);
const markSeeing = (who: Person, event: string, seen: Marks, ...marks: Marks) =>
  h.as(who, 'put', `/v1/events/${event}/attendance`, { marks: marks.map(([playerId, status]) => ({ playerId, status, seen: seen.find(([p]) => p === playerId)?.[1] ?? null })) });
const mark = async (who: Person, event: string, ...marks: Marks) => markSeeing(who, event, await shown(event), ...marks);
const lockSeeing = (who: Person, event: string, seen: Marks, locked = true) => h.as(who, 'put', `/v1/events/${event}/attendance/locked`, { locked, seen: seen.map(([playerId, status]) => ({ playerId, status })) });
const lock = async (who: Person, event: string, locked = true) => lockSeeing(who, event, await shown(event), locked);
const answers = async (call: Promise<{ status: number }>, status: number) => expect((await call).status).toBe(status);
const status = async (event: string, player: string) => (await list(h.admin, event)).players.find((p) => p.id === player)?.status;

test('from marking to a final list that nobody can change', async () => {
  const s = await h.squad();
  const [second, third] = [await h.child(s.team), await h.child(s.team)];
  const event = await h.book(s);
  await answers(mark(s.coach, event, [s.child, 'present']), 409);
  await h.shift(event, -30);
  for (const each of ['present', 'late', 'excused', 'absent']) {
    await answers(mark(s.coach, event, [s.child, each]), 204);
    expect(await status(event, s.child)).toBe(each);
  }
  await answers(mark(s.coach, event, [s.child, 'asleep']), 400);
  await answers(mark(s.coach, event, [second, 'present'], [third, 'late']), 204);
  await answers(mark(s.coach, event, [third, null]), 204);
  expect(await status(event, third)).toBeNull();
  // Not before it is over, and only as the coach saw it.
  await answers(lock(s.coach, event), 409);
  await h.shift(event, -90);
  await answers(lockSeeing(s.coach, event, (await shown(event)).slice(0, 2)), 409);
  await answers(lock(s.coach, event), 204);
  await answers(lock(s.coach, event), 204);

  const final = await list(s.coach, event);
  expect(final).toMatchObject({ locked: true, over: true, lockedBy: 'Test coach' });
  expect(final.players.map((p) => p.id).sort()).toEqual([s.child, second].sort());
  await answers(mark(s.coach, event, [second, 'absent']), 409);
  await answers(mark(h.admin, event, [second, 'absent']), 409);
  const { version } = await h.event(event);
  const edit = await h.as(h.admin, 'put', `/v1/events/${event}`, h.plan(s, { version }));
  expect([edit.status, edit.body.message]).toEqual([409, expect.stringMatching(/locked/)]);

  await answers(lock(s.coach, event, false), 403);
  await answers(lock(h.admin, event, false), 204);
  await answers(mark(s.coach, event, [second, 'absent']), 204);
  expect(await status(event, second)).toBe('absent');
  const log = await a.db.selectFrom('audit_log').select('action').where('subject', '=', event).where('action', 'like', 'attendance%').orderBy('id').execute();
  expect(log.map((l) => l.action)).toEqual(['attendance.lock', 'attendance.reopen']);
});

test('a family sees only its own player, and only the final list; strangers see nothing', async () => {
  const [s, other] = [await h.squad(), await h.squad()];
  const friend = await h.child(s.team);
  const event = await h.book(s);
  await h.shift(event, -90);
  await answers(mark(s.coach, event, [s.child, 'late'], [friend, 'absent']), 204);
  expect((await list(s.parent, event)).players).toEqual([]);
  await answers(lock(s.coach, event), 204);
  for (const who of [s.parent, s.player]) {
    const seen = await list(who, event);
    expect(seen.players).toEqual([{ id: s.child, fullName: expect.any(String), status: 'late', injured: false }]);
    expect(seen.lockedBy).toBeNull();
  }
  for (const who of [other.coach, other.parent, other.player]) await h.as(who, 'get', `/v1/events/${event}/attendance`).expect(404);
  await answers(mark(other.coach, event, [s.child, 'absent']), 404);
  await answers(lock(other.coach, event, false), 403);
  for (const who of [s.parent, s.player]) { await answers(mark(who, event, [s.child, 'present']), 403); await answers(lock(who, event), 403); }
});

test('only players on the list; one who left keeps the mark; an injured one is shown as such', async () => {
  const [s, other] = [await h.squad(), await h.squad()];
  const leaving = await h.child(s.team);
  const event = await h.book(s);
  await h.shift(event, -30);
  await answers(mark(s.coach, event, [s.child, 'present'], [other.child, 'present']), 409);
  expect(await status(event, s.child)).toBeNull();
  await answers(mark(s.coach, event, [leaving, 'present']), 204);
  await h.as(h.admin, 'delete', `/v1/teams/${s.team}/players/${leaving}`).expect(204);
  await h.as(h.admin, 'put', `/v1/teams/${s.team}/players/${s.child}`, { status: 'injured' }).expect(204);
  const { players } = await list(s.coach, event);
  expect(players.map((p) => [p.id, p.status, p.injured]).sort()).toEqual([[leaving, 'present', false], [s.child, null, true]].sort());
  await answers(mark(s.coach, event, [leaving, 'late']), 204);
});

test('a session with marks keeps its team and its time in the past; a cancelled one takes none', async () => {
  const [s, other] = [await h.squad(), await h.squad()];
  const event = await h.book(s);
  await h.shift(event, -30);
  await answers(mark(s.coach, event, [s.child, 'present']), 204);
  const { version, day, from, to } = await h.event(event);
  await h.as(h.admin, 'put', `/v1/events/${event}`, h.plan(s, { version })).expect(409);
  await h.as(h.admin, 'put', `/v1/events/${event}`, h.plan(other, { version, day, from, to })).expect(409);
  await h.as(h.admin, 'put', `/v1/events/${event}`, h.plan(s, { version, day, from, to, type: 'fitness' })).expect(200);
  const gone = await h.book(s);
  await h.as(h.admin, 'put', `/v1/events/${gone}/cancelled`, { version: 1 }).expect(204);
  await h.shift(gone, -30);
  await answers(mark(s.coach, gone, [s.child, 'present']), 409);
});

test('a mark that arrives while the list is being locked waits, and is then refused', async () => {
  const s = await h.squad();
  const event = await h.book(s);
  await h.shift(event, -90);
  await answers(mark(s.coach, event, [s.child, 'present']), 204);
  const late = await a.db.transaction().execute(async (tx) => {
    await tx.updateTable('events').set({ attendance_locked_at: new Date() }).where('id', '=', event).execute();
    const answer = markSeeing(s.coach, event, [[s.child, 'present']], [s.child, 'late']).then((r) => r.status);
    await new Promise((r) => setTimeout(r, 300));
    return { answer };
  });
  expect(await late.answer).toBe(409);
  expect(await status(event, s.child)).toBe('present');
});

test('two coaches with the list open: neither overwrites or locks what they have not seen', async () => {
  const s = await h.squad();
  const omar = await h.child(s.team);
  const event = await h.book(s);
  await h.shift(event, -90);
  const old = await shown(event);
  await answers(mark(s.coach, event, [omar, 'absent']), 204);
  const refused = await markSeeing(h.admin, event, old, [s.child, 'present'], [omar, 'present']);
  expect([refused.status, refused.body.message]).toEqual([409, expect.stringMatching(/Someone else/)]);
  expect([await status(event, omar), await status(event, s.child)]).toEqual(['absent', null]);
  // Pressing again after a lost answer is not a conflict.
  await answers(markSeeing(s.coach, event, old, [omar, 'absent']), 204);

  await answers(mark(s.coach, event, [s.child, 'present']), 204);
  const checked = await shown(event);
  await answers(mark(h.admin, event, [s.child, 'late']), 204);
  await answers(lockSeeing(s.coach, event, checked), 409);
  expect((await list(s.coach, event)).locked).toBe(false);
  await answers(lock(s.coach, event), 204);
});

test('a player\'s attendance counts final lists only, and a coach\'s count leaves out other coaches\' teams', async () => {
  const [s, other] = [await h.squad(), await h.squad()];
  await h.as(h.admin, 'put', `/v1/teams/${other.team}/players/${s.child}`, { status: 'active' }).expect(204);
  const counts = async (who: typeof h.admin) => {
    const one = (await h.as(who, 'get', `/v1/players/${s.child}`).expect(200)).body.attendance;
    const row = (await h.as(who, 'get', '/v1/players').expect(200)).body.find((p: { id: string }) => p.id === s.child).attendance;
    expect(row).toEqual(one);
    return one;
  };
  const held = async (squad: typeof s, status: 'late' | 'absent', minutes: number, final = true) => {
    const event = await h.book(squad);
    await h.shift(event, minutes);
    await answers(mark(squad.coach, event, [s.child, status]), 204);
    if (final) await answers(lock(squad.coach, event), 204);
  };
  await held(s, 'late', -90);
  await held(s, 'absent', -290, false);
  await held(other, 'absent', -490);
  for (const who of [h.admin, s.parent, s.player]) expect(await counts(who)).toEqual({ attended: 1, held: 2 });
  expect(await counts(s.coach)).toEqual({ attended: 1, held: 1 });
  expect(await counts(other.coach)).toEqual({ attended: 0, held: 1 });
});
