import { Academy, bearer, PASSWORD, startAcademy } from './harness';

// Each of these was found by the phase 2 review and failed before its fix.
let a: Academy;
let admin: Person;
beforeAll(async () => { a = await startAcademy(); admin = await a.signIn('admin'); });
afterAll(() => a.close());

type Person = Awaited<ReturnType<Academy['signIn']>>;
const as = (who: { accessToken: string }, method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object) => {
  const call = a.http()[method](path).set(bearer(who.accessToken));
  return body ? call.send(body) : call;
};
let n = 0;
const player = (extra = {}) => ({ fullName: `Child ${++n}`, dateOfBirth: '2015-03-01', medicalNotes: 'Asthma', ...extra });
const newPlayer = async (extra = {}) => (await as(admin, 'post', '/v1/players', player(extra)).expect(201)).body.id as string;
const setPassword = (token: string, password = 'a-long-password') => a.http().post('/v1/auth/set-password').send({ token, password });
const form = { experience: 'some', emergencyName: 'Mona Adel', emergencyPhone: '010 0000 0000' };

describe('changing an email', () => {
  test('shuts out whoever answered at the old address, and invites the new one', async () => {
    const child = await newPlayer();
    await as(admin, 'put', `/v1/players/${child}/account`, { email: 'stranger@test.invalid' }).expect(200);
    await setPassword((await a.mailTo('stranger@test.invalid')).token).expect(204);
    const stranger = (await a.login('stranger@test.invalid', 'a-long-password', true).expect(200)).body;
    await as(stranger, 'get', `/v1/players/${child}`).expect(200);
    expect((await as(admin, 'put', `/v1/players/${child}/account`, { email: 'family@test.invalid' }).expect(200)).body).toEqual({ invited: true });
    await as(stranger, 'get', `/v1/players/${child}`).expect(401);
    await a.http().post('/v1/auth/refresh').send({ refreshToken: stranger.refreshToken }).expect(401);
    await a.login('family@test.invalid', 'a-long-password').expect(401);
    await setPassword((await a.mailTo('family@test.invalid')).token, 'the-real-password').expect(204);
    await a.login('family@test.invalid', 'the-real-password').expect(200);
  });

  test('does the same for a parent; saving other details, or your own email, signs nobody out', async () => {
    const parent = await a.signIn('parent');
    const save = async (who: { id: string }, email: string, phone: string) => {
      const { version } = (await as(admin, 'get', `/v1/users/${who.id}`)).body;
      return as(admin, 'put', `/v1/users/${who.id}`, { version, fullName: 'Same Name', email, phone });
    };
    expect((await save(parent, parent.email.toUpperCase(), '0100000000')).body).toEqual({ id: parent.id, invited: null });
    await as(parent, 'get', '/v1/me').expect(200);
    expect((await save(parent, 'moved@test.invalid', '0100000000')).body).toEqual({ id: parent.id, invited: true });
    await as(parent, 'get', '/v1/me').expect(401);
    await a.login('moved@test.invalid', PASSWORD).expect(401);
    expect((await save(admin, 'boss@test.invalid', '0100000000')).body).toEqual({ id: admin.id, invited: null });
    await as(admin, 'get', '/v1/me').expect(200);
  });

  test('at the same moment as an invitation or a new password: never a crash, never a working link at the old address', async () => {
    const statuses = new Set<number>();
    for (let i = 0; i < 25; i++) {
      const [before, after] = [`old-${i}@test.invalid`, `new-${i}@test.invalid`];
      const { id } = (await as(admin, 'post', '/v1/users', { fullName: 'Race Person', email: before, role: 'coach' }).expect(201)).body;
      const { token } = await a.mailTo(before);
      const answers = await Promise.all([
        as(admin, 'post', `/v1/users/${id}/invite`), as(admin, 'put', `/v1/users/${id}`, { version: 1, fullName: 'Race Person', email: after }), setPassword(token)]);
      answers.forEach((r) => statuses.add(r.status));
      expect(answers[1].status).toBe(200);
      for (const mail of a.outbox.filter((m) => m.to === before)) await setPassword(mail.token).expect(422);
      await a.login(after, 'a-long-password').expect(401);
    }
    expect([...statuses].filter((s) => s >= 500)).toEqual([]);
  }, 60_000);
});

test('a save from an out-of-date form is refused instead of erasing what someone else wrote', async () => {
  const child = await newPlayer();
  const { version, fullName, dateOfBirth } = (await as(admin, 'get', `/v1/players/${child}`)).body;
  const save = (medicalNotes: string, phone = '') => as(admin, 'put', `/v1/players/${child}`, { version, fullName, dateOfBirth, medicalNotes, phone });
  await save('Severe nut allergy').expect(200);
  expect((await save('Asthma', '0100000000').expect(409)).body.message).toMatch(/while you were editing/);
  expect((await as(admin, 'get', `/v1/players/${child}`)).body.medicalNotes).toBe('Severe nut allergy');

  const sport = (await as(admin, 'post', '/v1/sports', { name: 'Judo' }).expect(201)).body;
  await as(admin, 'put', `/v1/sports/${sport.id}`, { version: 1, name: 'Judo', description: 'Mats' }).expect(200);
  await as(admin, 'put', `/v1/sports/${sport.id}`, { version: 1, name: 'Judo' }).expect(409);
  const team = (await as(admin, 'post', '/v1/teams', { name: 'Team A', sportId: sport.id }).expect(201)).body;
  await as(admin, 'put', `/v1/teams/${team.id}`, { version: 1, name: 'Team B', sportId: sport.id }).expect(200);
  await as(admin, 'put', `/v1/teams/${team.id}`, { version: 1, name: 'Team C', sportId: sport.id }).expect(409);
  const path = `/v1/players/${child}/enrolments/${sport.id}`;
  await as(admin, 'put', path, { ...form, notes: 'From one parent' }).expect(204);
  await as(admin, 'put', path, form).expect(409);
  await as(admin, 'put', path, { ...form, version: 1, notes: 'Corrected' }).expect(204);
  await as(admin, 'put', path, { ...form, version: 1 }).expect(409);
});

test('an academy never loses its last administrator', async () => {
  const b = await startAcademy('rival');
  const [one, two] = await Promise.all([b.signIn('admin'), b.signIn('admin')]);
  const archive = (who: Person, id: string) => b.http().put(`/v1/users/${id}/archived`).set(bearer(who.accessToken)).send({ archived: true });
  await archive(one, one.id.toUpperCase()).expect(409);
  await Promise.all([archive(one, two.id), archive(two, one.id)]);
  const left = await b.db.selectFrom('users').select('id').where('role', '=', 'admin').where('archived_at', 'is', null).execute();
  expect(left).toHaveLength(1);
  // An administrator who never chose a password cannot let anybody in, so they do not count.
  const last = left[0]!.id === one.id ? one : two;
  await b.http().post('/v1/users').set(bearer(last.accessToken)).send({ fullName: 'Not Yet', email: 'not-yet@test.invalid', role: 'admin' }).expect(201);
  await archive(last, last.id).expect(409);
  await b.close();
});

test('a player account without a profile can be linked to one', async () => {
  const loose = await a.signIn('player');
  const child = await newPlayer();
  expect((await as(admin, 'put', `/v1/players/${child}/account`, { email: loose.email }).expect(200)).body).toEqual({ invited: null });
  expect((await as(loose, 'get', '/v1/players').expect(200)).body.map((p: { id: string }) => p.id)).toEqual([child]);
  // Somebody else's account is still refused.
  await as(admin, 'put', `/v1/players/${await newPlayer()}/account`, { email: loose.email }).expect(409);
});

test('odd input is refused politely, never with a crash', async () => {
  const bad: object[] = [
    { fullName: 'Ab\u0000cd' }, { medicalNotes: 'x\u0000' }, { fullName: '\u200b\u200b\u200b' }, { fullName: '  .  ' }, { phone: 0 }, { phone: false }, { email: 0 },
    { phone: `12${' '.repeat(50_000)}3456` }, { fullName: ['Ab', 'cd'] }, { fullName: null },
  ];
  for (const extra of bad) expect([extra, (await as(admin, 'post', '/v1/players', player(extra))).status]).toEqual([extra, 400]);
  await as(admin, 'get', '/v1/players?search=%00').expect(400);
  await as(admin, 'post', '/v1/sports', { name: 'x\u0000y' }).expect(400);
  const huge = await a.http().post('/v1/auth/login').send({ identifier: 'x'.repeat(200_000), password: 'x', remember: false });
  expect([huge.status, huge.body.message]).toEqual([413, expect.stringMatching(/not valid/)]);
  expect((await a.http().post('/v1/auth/login').set('Content-Type', 'application/json').send('{oops')).status).toBe(400);
  await as(admin, 'post', '/v1/players', player({ phone: null, email: null })).expect(201);
});

test('a phone number is found however it is typed', async () => {
  const { id } = (await as(admin, 'post', '/v1/users', { fullName: 'Phone Owner', email: 'phone@test.invalid', role: 'parent', phone: '010 1234 5678' }).expect(201)).body;
  for (const typed of ['01012345678', '010 1234', '010-1234', '٠١٠ ١٢٣٤', '12345']) {
    expect([typed, (await as(admin, 'get', `/v1/users?search=${encodeURIComponent(typed)}`)).body.map((p: { id: string }) => p.id)]).toEqual([typed, [id]]);
  }
});

test('the same player is not added twice by accident, but two real people can share a name and birthday', async () => {
  const twin = player({ fullName: 'محمد أحمد' });
  const both = await Promise.all([as(admin, 'post', '/v1/players', twin), as(admin, 'post', '/v1/players', { ...twin, fullName: 'محمد احمد' })]);
  expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
  await as(admin, 'post', '/v1/players', { ...twin, differentPerson: true }).expect(201);
});

test('an open-ended age limit is said as one', async () => {
  const child = await newPlayer({ dateOfBirth: '2020-01-01' });
  const sport = (await as(admin, 'post', '/v1/sports', { name: 'Masters', minAge: 16 }).expect(201)).body;
  expect((await as(admin, 'put', `/v1/players/${child}/enrolments/${sport.id}`, form).expect(409)).body.message).toBe('This sport is for ages 16+.');
});
