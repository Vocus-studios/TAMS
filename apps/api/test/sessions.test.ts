import { JwtService } from '@nestjs/jwt';
import { Academy, bearer, startAcademy } from './harness';

let a: Academy;
beforeAll(async () => { a = await startAcademy(); });
afterAll(() => a.close());

const me = (token: string) => a.http().get('/v1/me').set(bearer(token));
const refresh = (refreshToken: string) => a.http().post('/v1/auth/refresh').send({ refreshToken });
const age = (userId: string, column: 'last_used_at' | 'created_at', interval: string) =>
  a.db.pool.query(`UPDATE sessions SET ${column} = ${column} - $2::interval WHERE user_id = $1`, [userId, interval]);

test('refresh swaps the token and the new one works', async () => {
  const s = await a.signIn('parent');
  const { body } = await refresh(s.refreshToken).expect(200);
  expect(body.refreshToken).not.toBe(s.refreshToken);
  await me(body.accessToken).expect(200);
  await refresh(body.refreshToken).expect(200);
});

test('replaying a swapped refresh token ends the whole session once its successor was used', async () => {
  const s = await a.signIn('parent');
  const { body } = await refresh(s.refreshToken).expect(200);
  await me(body.accessToken).expect(200);
  await refresh(s.refreshToken).expect(401);
  await refresh(body.refreshToken).expect(401);
  await me(body.accessToken).expect(401);
});

test('a refresh whose answer got lost can be repeated', async () => {
  const s = await a.signIn('parent');
  const lost = await refresh(s.refreshToken).expect(200);
  const { body } = await refresh(s.refreshToken).expect(200);
  await me(body.accessToken).expect(200);
  await refresh(body.refreshToken).expect(200);
  await refresh(lost.body.refreshToken).expect(401);
});

test('ordinary sessions end after 30 idle minutes; activity keeps them alive', async () => {
  const s = await a.signIn('coach');
  await age(s.id, 'last_used_at', '29 minutes');
  await me(s.accessToken).expect(200);
  await age(s.id, 'last_used_at', '29 minutes');
  await me(s.accessToken).expect(200);
  await age(s.id, 'last_used_at', '31 minutes');
  await me(s.accessToken).expect(401);
  await refresh(s.refreshToken).expect(401);
});

test('"Remember me" lasts 30 idle days, and 90 days at most', async () => {
  const s = await a.signIn('coach', true);
  await age(s.id, 'last_used_at', '29 days');
  await me(s.accessToken).expect(200);
  await age(s.id, 'created_at', '91 days');
  await me(s.accessToken).expect(401);
});

test('ordinary sessions end 12 hours after sign-in even when active', async () => {
  const s = await a.signIn('coach');
  await age(s.id, 'created_at', '13 hours');
  await me(s.accessToken).expect(401);
});

test('sign-out, archiving and role changes apply to tokens already issued', async () => {
  const out = await a.signIn('parent');
  await a.http().post('/v1/auth/logout').set(bearer(out.accessToken)).expect(204);
  await me(out.accessToken).expect(401);

  const gone = await a.signIn('parent');
  await a.db.updateTable('users').set({ archived_at: new Date() }).where('id', '=', gone.id).execute();
  await me(gone.accessToken).expect(401);
  await refresh(gone.refreshToken).expect(401);

  const demoted = await a.signIn('admin');
  await a.db.updateTable('users').set({ role: 'coach' }).where('id', '=', demoted.id).execute();
  await a.http().get('/v1/users').set(bearer(demoted.accessToken)).expect(403);
});

test('rejects forged, unsigned, expired and wrong-type tokens', async () => {
  const s = await a.signIn('admin');
  const jwt = new JwtService();
  const { sid } = jwt.decode(s.accessToken);
  const issuer = 'tams:titan';
  const forged = jwt.sign({ sid }, { secret: 'x'.repeat(64), issuer });
  const expired = jwt.sign({ sid }, { secret: a.config.accessSecret, issuer, expiresIn: -1 });
  const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${s.accessToken.split('.')[1]}.`;
  for (const token of [forged, expired, none, s.refreshToken, 'junk']) await me(token).expect(401);
  await refresh(s.accessToken).expect(401);
});

test('people see and end only their own sessions', async () => {
  const [one, two] = [await a.signIn('parent'), await a.signIn('parent')];
  const mine = await a.http().get('/v1/auth/sessions').set(bearer(one.accessToken)).expect(200);
  expect(mine.body).toHaveLength(1);
  expect(mine.body[0].current).toBe(true);
  const theirs = await a.http().get('/v1/auth/sessions').set(bearer(two.accessToken)).expect(200);
  await a.http().delete(`/v1/auth/sessions/${theirs.body[0].id}`).set(bearer(one.accessToken)).expect(204);
  await me(two.accessToken).expect(200);
});
