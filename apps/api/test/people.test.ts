import { Academy, bearer, startAcademy } from './harness';

let a: Academy;
let admin: Person;
beforeAll(async () => { a = await startAcademy(); admin = await a.signIn('admin'); });
afterAll(() => a.close());

type Person = Awaited<ReturnType<Academy['signIn']>>;
type Method = 'get' | 'post' | 'put' | 'delete';
let counter = 0;
const unique = (name: string) => `${name} ${++counter}`;
const as = (who: Person, method: Method, path: string, body?: object, headers = {}) => {
  const call = a.http()[method](path).set({ ...bearer(who.accessToken), ...headers });
  return body ? call.send(body) : call;
};
const yearsAgo = (years: number, days = 0) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const newSport = async (extra = {}) => (await as(admin, 'post', '/v1/sports', { name: unique('Sport'), ...extra }).expect(201)).body as { id: string; name: string };
const newTeam = async (sportId?: string) => (await as(admin, 'post', '/v1/teams', { name: unique('Team'), sportId: sportId ?? (await newSport()).id }).expect(201)).body.id as string;
const newPlayer = async (extra = {}) => (await as(admin, 'post', '/v1/players', { fullName: unique('Player'), dateOfBirth: yearsAgo(10), medicalNotes: 'Asthma', ...extra }).expect(201)).body.id as string;
const form = { experience: 'some', emergencyName: 'Mona Adel', emergencyPhone: '+20 100 000 0000' };

/** Two families in two teams, so every rule can be checked against somebody else's record. */
async function twoFamilies() {
  const family = async () => {
    const [coach, parent, player] = await Promise.all([a.signIn('coach'), a.signIn('parent'), a.signIn('player')]);
    const [team, child] = await Promise.all([newTeam(), newPlayer()]);
    await a.db.updateTable('players').set({ user_id: player.id }).where('id', '=', child).execute();
    await as(admin, 'put', `/v1/teams/${team}/coaches/${coach.id}`).expect(204);
    await as(admin, 'put', `/v1/teams/${team}/players/${child}`, { status: 'injured' }).expect(204);
    await as(admin, 'put', `/v1/players/${child}/guardians/${parent.id}`).expect(204);
    return { coach, parent, player, team, child };
  };
  return Promise.all([family(), family()]);
}
const ids = (body: { id: string }[]) => body.map((r) => r.id);

describe('who may see which player and team', () => {
  test('coach, parent and player each see their own, and another family\'s looks like it does not exist', async () => {
    const [mine, other] = await twoFamilies();
    for (const who of [mine.coach, mine.parent, mine.player]) {
      expect(ids((await as(who, 'get', '/v1/players').expect(200)).body)).toEqual([mine.child]);
      expect(ids((await as(who, 'get', '/v1/teams').expect(200)).body)).toEqual([mine.team]);
      await as(who, 'get', `/v1/players/${mine.child}`).expect(200);
      await as(who, 'get', `/v1/teams/${mine.team}`).expect(200);
      await as(who, 'get', `/v1/players/${other.child}`).expect(404);
      await as(who, 'get', `/v1/teams/${other.team}`).expect(404);
      // Filters narrow what is yours; they never reach past it.
      expect((await as(who, 'get', `/v1/players?teamId=${other.team}`).expect(200)).body).toEqual([]);
      expect((await as(who, 'get', '/v1/players?archived=true').expect(200)).body).toEqual([]);
    }
  });

  test('families do not see other families: no roster for parents, names only for teammates', async () => {
    const [mine, other] = await twoFamilies();
    await as(admin, 'put', `/v1/teams/${mine.team}/players/${other.child}`, { status: 'injured' }).expect(204);
    await as(admin, 'put', `/v1/players/${mine.child}/guardians/${other.parent.id}`).expect(204);
    expect((await as(mine.parent, 'get', `/v1/teams/${mine.team}`)).body.players).toEqual([]);
    const seen = (await as(mine.player, 'get', `/v1/teams/${mine.team}`)).body;
    expect(seen.players).toHaveLength(2);
    for (const p of seen.players) expect(Object.keys(p).sort()).toEqual(['fullName', 'id']);
    for (const c of seen.coaches) expect(Object.keys(c).sort()).toEqual(['fullName', 'id']);
    await as(mine.player, 'get', `/v1/players/${other.child}`).expect(404);
    // Two parents of one child: neither gets the other's contact details.
    expect((await as(mine.parent, 'get', `/v1/players/${mine.child}`)).body.guardians).toEqual([]);
    const coachView = (await as(mine.coach, 'get', `/v1/players/${mine.child}`)).body;
    expect(ids(coachView.guardians).sort()).toEqual([mine.parent.id, other.parent.id].sort());
    expect(coachView).toMatchObject({ medicalNotes: 'Asthma', account: null });
  });

  test('access ends with the next request after a coach, player or parent is removed, or the team is archived', async () => {
    const [mine, other] = await twoFamilies();
    await as(admin, 'delete', `/v1/teams/${mine.team}/coaches/${mine.coach.id}`).expect(204);
    await as(mine.coach, 'get', `/v1/players/${mine.child}`).expect(404);
    await as(mine.coach, 'get', `/v1/teams/${mine.team}`).expect(404);
    await as(admin, 'delete', `/v1/players/${mine.child}/guardians/${mine.parent.id}`).expect(204);
    await as(mine.parent, 'get', `/v1/players/${mine.child}`).expect(404);
    await as(admin, 'put', `/v1/teams/${other.team}/archived`, { archived: true }).expect(204);
    await as(other.coach, 'get', `/v1/players/${other.child}`).expect(404);
    await as(other.parent, 'get', `/v1/players/${other.child}`).expect(200);
  });

  test('only administrators change records, and nobody else lists people', async () => {
    const [mine, other] = await twoFamilies();
    const sport = await newSport();
    const nobody = '00000000-0000-4000-8000-000000000000';
    const player = { fullName: 'New Name', dateOfBirth: '2015-01-01' };
    const person = { fullName: 'New Name', email: 'new-name@test.invalid' };
    const attempts: [Method, string, object?][] = [
      ['get', '/v1/users'], ['get', `/v1/users/${other.parent.id}`], ['post', '/v1/users', { ...person, role: 'admin' }], ['put', `/v1/users/${mine.coach.id}`, person],
      ['put', `/v1/users/${other.parent.id}/archived`, { archived: true }], ['post', `/v1/users/${other.parent.id}/invite`],
      ['get', `/v1/sports/${sport.id}`], ['post', '/v1/sports', { name: 'Golf' }], ['put', `/v1/sports/${sport.id}`, { name: 'Golf' }],
      ['put', `/v1/sports/${sport.id}/archived`, { archived: true }], ['delete', `/v1/sports/${sport.id}`],
      ['post', '/v1/teams', { name: 'Mine', sportId: sport.id }], ['put', `/v1/teams/${mine.team}`, { name: 'Mine', sportId: sport.id }],
      ['put', `/v1/teams/${mine.team}/archived`, { archived: true }], ['put', `/v1/teams/${mine.team}/coaches/${nobody}`], ['delete', `/v1/teams/${mine.team}/coaches/${mine.coach.id}`],
      ['put', `/v1/teams/${mine.team}/players/${mine.child}`, { status: 'active' }], ['delete', `/v1/teams/${mine.team}/players/${mine.child}`],
      ['post', '/v1/players', player], ['put', `/v1/players/${mine.child}`, player], ['put', `/v1/players/${mine.child}/archived`, { archived: true }],
      ['put', `/v1/players/${mine.child}/account`, { email: 'x@test.invalid' }],
      ['put', `/v1/players/${other.child}/guardians/${mine.parent.id}`], ['delete', `/v1/players/${mine.child}/guardians/${mine.parent.id}`],
    ];
    for (const who of [mine.coach, mine.parent, mine.player]) {
      for (const [method, path, body] of attempts) {
        const { status } = await as(who, method, path, body);
        expect([method, path, status]).toEqual([method, path, 403]);
      }
    }
  });
});

describe('who coaches whom', () => {
  test('a coach is listed with their sports and teams, and found by sport', async () => {
    const [mine, other] = await twoFamilies();
    const { sportId, sport, name } = (await as(admin, 'get', `/v1/teams/${mine.team}`)).body;
    const found = (await as(admin, 'get', `/v1/users?role=coach&sportId=${sportId}`).expect(200)).body;
    expect(found).toEqual([expect.objectContaining({ id: mine.coach.id, sports: sport, teams: name })]);
    expect((await as(admin, 'get', `/v1/users/${mine.coach.id}`)).body.teams).toEqual([{ id: mine.team, name, sport, players: 1 }]);
    await as(admin, 'put', `/v1/teams/${mine.team}/archived`, { archived: true }).expect(204);
    expect((await as(admin, 'get', `/v1/users?role=coach&sportId=${sportId}`)).body).toEqual([]);
    expect(other.coach.id).not.toBe(mine.coach.id);
  });

  test('a player is shown with their coaches, by name only', async () => {
    const [mine] = await twoFamilies();
    await a.db.updateTable('users').set({ full_name: 'Hany Fouad' }).where('id', '=', mine.coach.id).execute();
    for (const who of [admin, mine.coach, mine.parent, mine.player]) {
      const row = (await as(who, 'get', '/v1/players').expect(200)).body.find((p: { id: string }) => p.id === mine.child);
      expect(row).toMatchObject({ coaches: 'Hany Fouad', attendance: { attended: 0, held: 0 } });
      expect((await as(who, 'get', `/v1/players/${mine.child}`)).body.teams[0].coaches).toBe('Hany Fouad');
    }
  });
});

describe('enrolment', () => {
  test('a parent or player enrols and edits their own; not another\'s; a coach only reads', async () => {
    const [mine, other] = await twoFamilies();
    const sport = await newSport();
    const path = (child: string) => `/v1/players/${child}/enrolments/${sport.id}`;
    await as(mine.parent, 'put', path(mine.child), form).expect(204);
    await as(mine.player, 'put', path(mine.child), { ...form, version: 1, experience: 'competitive' }).expect(204);
    expect((await as(mine.coach, 'get', `/v1/players/${mine.child}`)).body.enrolments).toEqual([
      { sportId: sport.id, sport: sport.name, ...form, experience: 'competitive', notes: null, version: 2 }]);
    await as(mine.coach, 'put', path(mine.child), form).expect(403);
    for (const who of [mine.parent, mine.player]) {
      await as(who, 'put', path(other.child), form).expect(404);
    }
    await as(other.parent, 'put', path(other.child), form).expect(204);
    for (const who of [mine.parent, mine.player]) await as(who, 'delete', path(other.child)).expect(404);
    await as(mine.parent, 'delete', path(mine.child)).expect(204);
    expect((await as(mine.parent, 'get', `/v1/players/${mine.child}`)).body.enrolments).toEqual([]);
    expect((await as(other.parent, 'get', `/v1/players/${other.child}`)).body.enrolments).toHaveLength(1);
  });

  test('respects the sport\'s ages and archive, but an existing form can still be corrected', async () => {
    const [mine] = await twoFamilies();
    const seniors = await newSport({ minAge: 16 });
    const refused = await as(mine.parent, 'put', `/v1/players/${mine.child}/enrolments/${seniors.id}`, form).expect(409);
    expect(refused.body.message).toBe('This sport is for ages 16+.');
    const sport = await newSport({ minAge: 10, maxAge: 10 });
    const path = `/v1/players/${mine.child}/enrolments/${sport.id}`;
    await as(mine.parent, 'put', path, form).expect(204);
    await as(admin, 'put', `/v1/sports/${sport.id}/archived`, { archived: true }).expect(204);
    await as(mine.parent, 'put', path, { ...form, version: 1, notes: 'Left foot' }).expect(204);
    await as(mine.parent, 'delete', path).expect(204);
    await as(mine.parent, 'put', path, form).expect(409);
  });
});

describe('sports and teams', () => {
  test('a sport in use cannot be deleted, even while someone is joining it; an unused one can', async () => {
    const byTeam = await newSport();
    await newTeam(byTeam.id);
    const refused = await as(admin, 'delete', `/v1/sports/${byTeam.id}`).expect(409);
    expect(refused.body.message).toMatch(/cannot be deleted/);
    const child = await newPlayer();
    for (let i = 0; i < 8; i++) {
      const sport = await newSport();
      const [join, remove] = await Promise.all([
        as(admin, 'put', `/v1/players/${child}/enrolments/${sport.id}`, form), as(admin, 'delete', `/v1/sports/${sport.id}`)]);
      expect([[204, 409], [404, 204]]).toContainEqual([join.status, remove.status]);
    }
    const orphans = await a.db.selectFrom('enrolments').leftJoin('sports', 'sports.id', 'sport_id').select('sport_id').where('sports.id', 'is', null).execute();
    expect(orphans).toEqual([]);
    await as(admin, 'delete', `/v1/sports/${(await newSport()).id}`).expect(204);
  });

  test('names are unique without regard to case or Arabic spelling, and searches ignore both', async () => {
    await as(admin, 'post', '/v1/sports', { name: 'كرة السلة' }).expect(201);
    await as(admin, 'post', '/v1/sports', { name: 'كُرَة السله' }).expect(409);
    await as(admin, 'post', '/v1/sports', { name: 'Handball' }).expect(201);
    await as(admin, 'post', '/v1/sports', { name: ' HANDBALL ' }).expect(409);
    const child = await newPlayer({ fullName: 'أحمد مصطفى' });
    for (const typed of ['احمد', 'مصطفي', 'أَحمد']) {
      expect(ids((await as(admin, 'get', `/v1/players?search=${encodeURIComponent(typed)}`).expect(200)).body)).toEqual([child]);
    }
    for (const typed of ['%', '_', '\\']) {
      expect((await as(admin, 'get', `/v1/players?search=${encodeURIComponent(typed)}`).expect(200)).body).toEqual([]);
    }
  });

  test('only a coach can coach, and archived records are not added to a team', async () => {
    const [team, child, parent] = [await newTeam(), await newPlayer(), await a.addUser('parent')];
    await as(admin, 'put', `/v1/teams/${team}/coaches/${parent.id}`).expect(404);
    await as(admin, 'put', `/v1/players/${child}/guardians/${admin.id}`).expect(404);
    await as(admin, 'put', `/v1/players/${child}/archived`, { archived: true }).expect(204);
    await as(admin, 'put', `/v1/teams/${team}/players/${child}`, { status: 'active' }).expect(409);
    await as(admin, 'put', `/v1/players/${child}/guardians/${parent.id}`).expect(409);
  });

  test('a team cannot be put in an archived sport, but keeps the one it has', async () => {
    const [open, closed] = [await newSport(), await newSport()];
    const [inOpen, inClosed] = [await newTeam(open.id), await newTeam(closed.id)];
    await as(admin, 'put', `/v1/sports/${closed.id}/archived`, { archived: true }).expect(204);
    await as(admin, 'post', '/v1/teams', { name: 'Late', sportId: closed.id }).expect(409);
    await as(admin, 'put', `/v1/teams/${inOpen}`, { version: 1, name: 'Moved', sportId: closed.id }).expect(409);
    await as(admin, 'put', `/v1/teams/${inClosed}`, { version: 1, name: 'Renamed', sportId: closed.id }).expect(200);
  });
});

describe('player profiles and accounts', () => {
  test('filters by age on the birthday itself, and by team', async () => {
    const [today, tomorrow] = [await newPlayer({ dateOfBirth: yearsAgo(31) }), await newPlayer({ dateOfBirth: yearsAgo(31, 1) })];
    const aged = async (from: number, to: number) => ids((await as(admin, 'get', `/v1/players?minAge=${from}&maxAge=${to}`).expect(200)).body);
    expect(await aged(31, 31)).toEqual([today]);
    expect(await aged(30, 30)).toEqual([tomorrow]);
    const team = await newTeam();
    await as(admin, 'put', `/v1/teams/${team}/players/${today}`, { status: 'active' }).expect(204);
    expect(ids((await as(admin, 'get', `/v1/players?teamId=${team}`)).body)).toEqual([today]);
  });

  test('refuses impossible and future birthdays and keeps the exact day', async () => {
    for (const dateOfBirth of ['2015-02-31', yearsAgo(-1), '0215-03-01', '01/02/2015']) {
      const { body } = await as(admin, 'post', '/v1/players', { fullName: 'Lina Omar', dateOfBirth }).expect(400);
      expect(body.message).toMatch(/date of birth/);
    }
    const id = await newPlayer({ dateOfBirth: '2016-12-24' });
    expect((await as(admin, 'get', `/v1/players/${id}`)).body.dateOfBirth).toBe('2016-12-24');
  });

  test('an account is given once, corrected if mistyped, and archived with the profile', async () => {
    const child = await newPlayer();
    const give = (email: string) => as(admin, 'put', `/v1/players/${child}/account`, { email });
    expect((await give('typo@test.invalid').expect(200)).body.invited).toBe(true);
    const old = await a.mailTo('typo@test.invalid');
    await give(admin.email).expect(409);
    await give('right@test.invalid').expect(200);
    await a.http().post('/v1/auth/set-password').send({ token: old.token, password: 'a-long-password' }).expect(422);
    const { token } = await a.mailTo('right@test.invalid');
    await a.http().post('/v1/auth/set-password').send({ token, password: 'a-long-password' }).expect(204);
    const { body } = await a.login('right@test.invalid', 'a-long-password').expect(200);
    const me = bearer(body.accessToken);
    expect(ids((await a.http().get('/v1/players').set(me).expect(200)).body)).toEqual([child]);
    await as(admin, 'put', `/v1/players/${child}/archived`, { archived: true }).expect(204);
    await a.http().get('/v1/players').set(me).expect(401);
    await a.login('right@test.invalid', 'a-long-password').expect(401);
    await as(admin, 'put', `/v1/players/${child}/archived`, { archived: false }).expect(204);
    await a.login('right@test.invalid', 'a-long-password').expect(200);
    await as(admin, 'post', '/v1/users', { fullName: 'No Profile', email: 'np@test.invalid', role: 'player' }).expect(400);
  });
});

describe('people', () => {
  test('archiving signs someone out and keeps their links; nobody archives themself', async () => {
    const [mine] = await twoFamilies();
    await as(admin, 'put', `/v1/users/${mine.parent.id}/archived`, { archived: true }).expect(204);
    await as(mine.parent, 'get', '/v1/players').expect(401);
    expect(ids((await as(admin, 'get', '/v1/users?archived=true')).body)).toContain(mine.parent.id);
    expect(ids((await as(admin, 'get', '/v1/users')).body)).not.toContain(mine.parent.id);
    await as(admin, 'put', `/v1/users/${mine.parent.id}/archived`, { archived: false }).expect(204);
    expect(ids((await as(admin, 'get', `/v1/users/${mine.parent.id}`)).body.children)).toEqual([mine.child]);
    await as(admin, 'put', `/v1/users/${admin.id}/archived`, { archived: true }).expect(409);
  });

  test('changing an email cancels the invitation sent to the old one; it can be sent again', async () => {
    const invite = { fullName: 'Hany Samir', email: 'wrong@test.invalid', role: 'coach', phone: '٠١٠', qualifications: 'UEFA B' };
    expect((await as(admin, 'post', '/v1/users', invite).expect(400)).body.message).toMatch(/phone/);
    const { id } = (await as(admin, 'post', '/v1/users', { ...invite, phone: '010 0000 0000' }).expect(201)).body;
    const old = await a.mailTo('wrong@test.invalid');
    await as(admin, 'put', `/v1/users/${id}`, { version: 1, fullName: 'Hany Samir', email: 'hany@test.invalid', qualifications: 'UEFA B' }).expect(200);
    await a.http().post('/v1/auth/set-password').send({ token: old.token, password: 'a-long-password' }).expect(422);
    expect((await as(admin, 'post', `/v1/users/${id}/invite`).expect(200)).body).toEqual({ invited: true });
    const { token } = await a.mailTo('hany@test.invalid');
    await a.http().post('/v1/auth/set-password').send({ token, password: 'a-long-password' }).expect(204);
    await as(admin, 'post', `/v1/users/${id}/invite`).expect(409);
    expect(ids((await as(admin, 'get', '/v1/users?role=coach&search=uefa')).body)).toEqual([id]);
  });
});

test('answers in Arabic when the app asks for it, and in English otherwise', async () => {
  const arabic = { 'Accept-Language': 'ar' };
  const parent = await a.signIn('parent');
  expect((await a.http().get('/v1/me').set(arabic)).body.message).toBe('سجّل الدخول للمتابعة.');
  expect((await as(parent, 'get', '/v1/users', undefined, arabic)).body.message).toBe('حسابك لا يملك صلاحية الوصول إلى هذا.');
  expect((await as(admin, 'post', '/v1/players', { fullName: 'Lina', dateOfBirth: 'x' }, arabic)).body.message).toMatch(/تاريخ ميلاد/);
  expect((await as(admin, 'get', '/v1/players/not-an-id', undefined, arabic)).body.message).toMatch(/بيانات/);
  expect((await as(admin, 'get', '/v1/nowhere', undefined, arabic)).body.message).toMatch(/لم نعثر/);
  expect((await as(parent, 'get', '/v1/users', undefined, { 'Accept-Language': 'fr-FR,ar;q=0.5' })).body.message).toMatch(/^Your account/);
});
