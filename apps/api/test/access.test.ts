import { JwtService } from '@nestjs/jwt';
import { Academy, bearer, startAcademy } from './harness';
import { ROLES } from '../src/db';
import { loadConfig } from '../src/config';

let a: Academy;
let b: Academy;
beforeAll(async () => { [a, b] = await Promise.all([startAcademy('titan'), startAcademy('rival')]); });
afterAll(() => Promise.all([a.close(), b.close()]));

const person = { fullName: 'Nour Salem', email: 'nour@test.invalid', role: 'parent' };

test('every route except the listed public ones needs a sign-in', async () => {
  const closed = [['get', '/v1/me'], ['get', '/v1/users'], ['post', '/v1/users'], ['get', '/v1/auth/sessions'], ['post', '/v1/auth/logout'],
    ['delete', '/v1/auth/sessions/00000000-0000-4000-8000-000000000000'],
    ['get', '/v1/sports'], ['get', '/v1/teams'], ['get', '/v1/players'], ['post', '/v1/players']] as const;
  for (const [method, path] of closed) await a.http()[method](path).expect(401);
  await a.http().get('/health').expect(200);
  await a.http().get('/v1/academy').expect(200, { slug: 'titan', name: 'titan academy' });
});

test.each(ROLES)('%s: account administration is admin only', async (role) => {
  const s = await a.signIn(role);
  const allowed = role === 'admin';
  await a.http().get('/v1/users').set(bearer(s.accessToken)).expect(allowed ? 200 : 403);
  await a.http().post('/v1/users').set(bearer(s.accessToken)).send({ ...person, email: `${role}-new@test.invalid` }).expect(allowed ? 201 : 403);
  const { body } = await a.http().get('/v1/me').set(bearer(s.accessToken)).expect(200);
  expect(body).toMatchObject({ id: s.id, role });
  expect(JSON.stringify(body)).not.toMatch(/hash|password/i);
});

test('an invited person sets a password and signs in; the action is audited', async () => {
  const admin = await a.signIn('admin');
  const made = await a.http().post('/v1/users').set(bearer(admin.accessToken)).send(person).expect(201);
  await a.http().post('/v1/users').set(bearer(admin.accessToken)).send({ ...person, email: 'NOUR@test.invalid' }).expect(409);
  const { token, kind } = await a.mailTo(person.email);
  expect(kind).toBe('invite');
  await a.http().post('/v1/auth/set-password').send({ token, password: 'first-password-ever' }).expect(204);
  await a.login(person.email, 'first-password-ever').expect(200);
  const log = await a.db.selectFrom('audit_log').select(['actor_id', 'action']).where('subject', '=', made.body.id).orderBy('id').execute();
  expect(log).toEqual([{ actor_id: admin.id, action: 'user.create' }, { actor_id: made.body.id, action: 'password.set' }]);
});

test('search treats % and _ as plain text', async () => {
  const admin = await a.signIn('admin');
  const find = (search: string) => a.http().get('/v1/users').query({ search }).set(bearer(admin.accessToken)).expect(200);
  expect((await find('%')).body).toHaveLength(0);
  expect((await find('Test admin')).body.length).toBeGreaterThan(0);
});

test('one academy never accepts another academy\'s tokens', async () => {
  const s = await a.signIn('admin');
  await b.http().get('/v1/me').set(bearer(s.accessToken)).expect(401);
  await b.http().post('/v1/auth/refresh').send({ refreshToken: s.refreshToken }).expect(401);
});

test('the issuer is checked, so copied keys alone do not open another academy', async () => {
  const s = await a.signIn('admin');
  const jwt = new JwtService();
  const { sid } = jwt.decode(s.accessToken);
  const { hash } = jwt.decode(s.refreshToken);
  const token = (payload: object, secret: string, issuer: string) => jwt.sign(payload, { secret, issuer });
  const access = (issuer: string) => a.http().get('/v1/me').set(bearer(token({ sid }, a.config.accessSecret, issuer)));
  await access('tams:rival').expect(401);
  await access('tams:titan').expect(200);
  const renew = (issuer: string) => a.http().post('/v1/auth/refresh').send({ refreshToken: token({ sid, hash }, a.config.refreshSecret, issuer) });
  await renew('tams:rival').expect(401);
  await renew('tams:titan').expect(200);
});

test('the admin is told when the invitation could not be sent', async () => {
  const admin = await a.signIn('admin');
  const invite = (email: string) => a.http().post('/v1/users').set(bearer(admin.accessToken)).send({ ...person, email }).expect(201);
  expect((await invite('sent@test.invalid')).body.invited).toBe(true);
  a.mail.down = true;
  expect((await invite('unsent@test.invalid')).body.invited).toBe(false);
  a.mail.down = false;
});

test('refuses to boot with weak or reused keys', () => {
  const env = { ACADEMY_SLUG: 'x', ACADEMY_NAME: 'X', DATABASE_URL: 'postgres://x', JWT_ACCESS_SECRET: 'a'.repeat(32), JWT_REFRESH_SECRET: 'b'.repeat(32) };
  expect(() => loadConfig(env)).not.toThrow();
  expect(() => loadConfig({ ...env, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/);
  expect(() => loadConfig({ ...env, JWT_REFRESH_SECRET: env.JWT_ACCESS_SECRET })).toThrow(/must differ/);
});
