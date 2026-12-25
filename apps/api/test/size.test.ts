import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { Academy, startAcademy } from './harness';
import { helpers } from './squad';

let a: Academy;
let h: Awaited<ReturnType<typeof helpers>>;
beforeAll(async () => { a = await startAcademy(); h = await helpers(a); }, 30_000);
afterAll(() => a.close());

/** 5,000 people, as in the BRD: 100 teams of 20 players, everybody with an account and most with a parent. Limits are wide, because the machine may be busy. */
test('with 5,000 people, reminders, messages and the history stay quick', async () => {
  const s = await h.squad();
  await sql`INSERT INTO users (full_name, email, role) SELECT 'P' || n, 'p' || n || '@size.test', (CASE WHEN n <= 2000 THEN 'player' ELSE 'parent' END)::user_role FROM generate_series(1, 4900) n`.execute(a.db);
  await sql`INSERT INTO players (user_id, full_name, date_of_birth) SELECT id, full_name, date '2014-01-01' FROM users WHERE email LIKE 'p%@size.test' AND role = 'player'`.execute(a.db);
  await sql`INSERT INTO teams (name, sport_id) SELECT 'Size ' || n, (SELECT sport_id FROM teams WHERE id = ${s.team}) FROM generate_series(1, 100) n`.execute(a.db);
  await sql`INSERT INTO team_players (team_id, player_id) SELECT t.id, p.id FROM (SELECT id, row_number() OVER (ORDER BY id) n FROM teams WHERE name LIKE 'Size %') t
    JOIN (SELECT id, row_number() OVER (ORDER BY id) n FROM players WHERE full_name LIKE 'P%') p ON p.n % 100 = t.n - 1`.execute(a.db);
  await sql`INSERT INTO guardians (player_id, parent_id) SELECT p.id, u.id FROM (SELECT id, row_number() OVER (ORDER BY id) n FROM players WHERE full_name LIKE 'P%') p
    JOIN (SELECT id, row_number() OVER (ORDER BY id) n FROM users WHERE email LIKE 'p%@size.test' AND role = 'parent') u ON u.n % 2000 = p.n - 1`.execute(a.db);
  // Forty sessions that start together, each at its own venue.
  await sql`INSERT INTO venues (name) SELECT 'Size ' || n FROM generate_series(1, 40) n`.execute(a.db);
  await sql`INSERT INTO events (type, team_id, venue_id, starts_at, ends_at) SELECT 'training', t.id, v.id, now() + interval '50 minutes', now() + interval '2 hours'
    FROM (SELECT id, row_number() OVER (ORDER BY id) n FROM teams WHERE name LIKE 'Size %') t JOIN (SELECT id, row_number() OVER (ORDER BY id) n FROM venues WHERE name LIKE 'Size %') v ON v.n = t.n`.execute(a.db);
  await sql`ANALYZE`.execute(a.db);

  const timed = async (work: () => PromiseLike<unknown>) => { const start = Date.now(); await work(); return Date.now() - start; };
  const everyTeam = (await a.db.selectFrom('teams').select('id').execute()).map((t) => t.id);
  const took = {
    remind: await timed(() => a.courier.remind()),
    message: await timed(() => h.as(h.admin, 'post', '/v1/notifications', { id: randomUUID(), teamIds: everyTeam, title: 'Everybody', text: 'Hello.' }).expect(201)),
    send: await timed(() => a.courier.run()),
    history: 0,
  };
  await sql`INSERT INTO notifications (id, kind, data) SELECT gen_random_uuid(), 'message', '{"title":"x","text":"y","from":"z"}' FROM generate_series(1, 50)`.execute(a.db);
  await sql`INSERT INTO notification_people (notification_id, user_id) SELECT n.id, u.id FROM notifications n, users u WHERE n.data->>'title' = 'x'`.execute(a.db);
  await sql`INSERT INTO deliveries (notification_id, user_id, channel, status, due_at) SELECT notification_id, user_id, 'email', 'sent', NULL FROM notification_people JOIN notifications n ON n.id = notification_id WHERE n.data->>'title' = 'x'`.execute(a.db);
  await sql`ANALYZE`.execute(a.db);
  took.history = await timed(() => h.as(h.admin, 'get', '/v1/notifications').expect(200));
  console.log(took);
  expect((await a.db.selectFrom('notifications').select('id').where('kind', '=', 'reminder').execute()).length).toBe(40);
  expect(a.letters.filter((l) => l.subject.startsWith('Everybody')).length).toBeGreaterThan(4800);
  expect(took.remind).toBeLessThan(5000);
  expect(took.message).toBeLessThan(3000);
  expect(took.send).toBeLessThan(45_000);
  expect(took.history).toBeLessThan(2500);
}, 85_000);
