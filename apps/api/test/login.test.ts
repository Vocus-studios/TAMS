import { Academy, PASSWORD, startAcademy } from './harness';

let a: Academy;
beforeAll(async () => { a = await startAcademy(); });
afterAll(() => a.close());

const backdate = (minutes: number) =>
  a.db.pool.query(`UPDATE login_attempts SET last_attempt = last_attempt - interval '${minutes} minutes'`);

describe('signing in', () => {
  test('works with email in any letter case, or with username', async () => {
    const user = await a.addUser('coach', 'Mixed.Case@test.invalid');
    await a.db.updateTable('users').set({ username: 'coachmixed' }).where('id', '=', user.id).execute();
    await a.login('mixed.case@TEST.invalid').expect(200);
    await a.login('CoachMixed').expect(200);
  });

  test('gives the same answer for a wrong password, unknown, archived or not-yet-activated account', async () => {
    const user = await a.addUser('parent');
    const archived = await a.addUser('parent');
    await a.db.updateTable('users').set({ archived_at: new Date() }).where('id', '=', archived.id).execute();
    const invited = await a.addUser('parent');
    await a.db.updateTable('users').set({ password_hash: null }).where('id', '=', invited.id).execute();
    const answers = await Promise.all([
      a.login(user.email, 'wrong-password'), a.login('nobody@test.invalid'), a.login(archived.email), a.login(invited.email),
    ]);
    for (const r of answers) expect([r.status, r.body]).toEqual([401, { message: 'Those sign-in details are not right.' }]);
  });

  test('locks after 5 failures, even for the right password, and unlocks after 15 minutes', async () => {
    const user = await a.addUser('player');
    for (let i = 0; i < 5; i++) await a.login(user.email, 'wrong-password').expect(401);
    const locked = await a.login(user.email).expect(429);
    expect(locked.body.message).toMatch(/Try again in 15 minutes/);
    await backdate(16);
    await a.login(user.email).expect(200);
  });

  test('attempts made while locked do not extend the lock', async () => {
    const user = await a.addUser('player');
    for (let i = 0; i < 5; i++) await a.login(user.email, 'wrong-password').expect(401);
    await backdate(14);
    await a.login(user.email).expect(429);
    await backdate(2);
    await a.login(user.email).expect(200);
  });

  test('locks unknown identifiers the same way, so a lock reveals nothing', async () => {
    for (let i = 0; i < 5; i++) await a.login('ghost@test.invalid').expect(401);
    await a.login('ghost@test.invalid').expect(429);
  });

  test('20 parallel guesses get at most 5 password checks', async () => {
    const user = await a.addUser('player');
    const results = await Promise.all(Array.from({ length: 20 }, () => a.login(user.email, 'wrong-password')));
    expect(results.filter((r) => r.status === 401)).toHaveLength(5);
    expect(results.filter((r) => r.status === 429)).toHaveLength(15);
  });

  test('a successful sign-in clears earlier failures', async () => {
    const user = await a.addUser('player');
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 4; i++) await a.login(user.email, 'wrong-password').expect(401);
      await a.login(user.email).expect(200);
    }
  });

  test('a lock on an email does not show up on the username, which would link the two', async () => {
    const user = await a.addUser('coach');
    await a.db.updateTable('users').set({ username: 'linkedcoach' }).where('id', '=', user.id).execute();
    for (let i = 0; i < 5; i++) await a.login(user.email, 'wrong-password').expect(401);
    await a.login(user.email, 'wrong-password').expect(429);
    await a.login('linkedcoach', 'wrong-password').expect(401);
  });

  test('a sign-in that started before a password change cannot finish after it', async () => {
    const user = await a.addUser('parent');
    const other = await a.db.pool.connect();
    await other.query('BEGIN');
    await other.query("UPDATE users SET password_hash = 'changed' WHERE id = $1", [user.id]);
    await other.query('DELETE FROM sessions WHERE user_id = $1', [user.id]);
    const attempt = a.login(user.email).then((r) => r.status);
    await new Promise((r) => setTimeout(r, 800)); // the old password is verified in this time
    await other.query('COMMIT');
    other.release();
    expect(await attempt).toBe(401);
    const { rows } = await a.db.pool.query('SELECT 1 FROM sessions WHERE user_id = $1', [user.id]);
    expect(rows).toHaveLength(0);
  });

  test('rejects malformed and unexpected fields', async () => {
    await a.http().post('/v1/auth/login').send({ identifier: { $ne: 1 }, password: PASSWORD, remember: false }).expect(400);
    await a.http().post('/v1/auth/login').send({ identifier: 'x', password: 'y', remember: false, role: 'admin' }).expect(400);
  });
});

describe('resetting a password', () => {
  const forgot = (email: string) => a.http().post('/v1/auth/forgot-password').send({ email });
  const set = (token: string, password: string) => a.http().post('/v1/auth/set-password').send({ token, password });

  test('answers identically for unknown emails and sends nothing', async () => {
    const user = await a.addUser('parent');
    const [known, unknown] = [await forgot(user.email), await forgot('nobody2@test.invalid')];
    expect([known.status, known.body]).toEqual([unknown.status, unknown.body]);
    await a.mailTo(user.email);
    expect(a.outbox.some((m) => m.to === 'nobody2@test.invalid')).toBe(false);
  });

  test('link works once, ends every session and lifts a lockout', async () => {
    const user = await a.signIn('parent');
    for (let i = 0; i < 5; i++) await a.login(user.email, 'wrong-password');
    await forgot(user.email).expect(202);
    const { token } = await a.mailTo(user.email);
    const both = await Promise.all([set(token, 'brand-new-password'), set(token, 'other-new-password')]);
    expect(both.map((r) => r.status).sort()).toEqual([204, 422]);
    await a.http().get('/v1/me').set('Authorization', `Bearer ${user.accessToken}`).expect(401);
    await a.login(user.email).expect(401);
    const winner = both[0].status === 204 ? 'brand-new-password' : 'other-new-password';
    await a.login(user.email, winner).expect(200);
  });

  test('refuses expired links and short passwords', async () => {
    const user = await a.addUser('parent');
    await forgot(user.email);
    const { token } = await a.mailTo(user.email);
    await set(token, 'short').expect(400);
    await a.db.updateTable('password_tokens').set({ expires_at: new Date(Date.now() - 1000) }).where('user_id', '=', user.id).execute();
    await set(token, 'long-enough-password').expect(422);
  });

  test('the database never holds a usable token', async () => {
    const user = await a.addUser('parent');
    await forgot(user.email);
    const { token } = await a.mailTo(user.email);
    const { rows } = await a.db.pool.query('SELECT token_hash FROM password_tokens WHERE user_id = $1', [user.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).not.toContain(token);
  });
});
