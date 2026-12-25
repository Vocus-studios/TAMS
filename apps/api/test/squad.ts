import { Academy, bearer } from './harness';
import { addDays } from '../src/calendar/schedule';

export type Person = Awaited<ReturnType<Academy['signIn']>>;
type Method = 'get' | 'post' | 'put' | 'delete';

/** Shorthand for tests that need a team with its people and sessions. */
export async function helpers(a: Academy) {
  const admin = await a.signIn('admin');
  let counter = 0;
  const unique = (name: string) => `${name} ${++counter}`;
  const as = (who: Person, method: Method, path: string, body?: object) => {
    const call = a.http()[method](path).set(bearer(who.accessToken));
    return body ? call.send(body) : call;
  };
  const made = async (path: string, body: object) => (await as(admin, 'post', path, body).expect(201)).body.id as string;
  const child = async (team: string, name = unique('Child')) => {
    const id = await made('/v1/players', { fullName: name, dateOfBirth: '2015-01-01' });
    await as(admin, 'put', `/v1/teams/${team}/players/${id}`, { status: 'active' }).expect(204);
    return id;
  };
  async function squad() {
    const [coach, parent, player] = await Promise.all([a.signIn('coach'), a.signIn('parent'), a.signIn('player')]);
    const sportId = await made('/v1/sports', { name: unique('Sport') });
    const name = unique('Team');
    const team = await made('/v1/teams', { name, sportId });
    const venueId = await made('/v1/venues', { name: unique('Pitch') });
    const kid = await child(team);
    await a.db.updateTable('players').set({ user_id: player.id }).where('id', '=', kid).execute();
    for (const path of [`teams/${team}/coaches/${coach.id}`, `players/${kid}/guardians/${parent.id}`]) await as(admin, 'put', `/v1/${path}`).expect(204);
    return { coach, parent, player, team, name, child: kid, venueId };
  }
  type Squad = Awaited<ReturnType<typeof squad>>;
  const day = addDays(new Date().toISOString().slice(0, 10), 30);
  const plan = (s: Squad, extra = {}) => ({ type: 'training', teamId: s.team, coachId: s.coach.id, venueId: s.venueId, day, from: '17:00', to: '18:30', ...extra });
  const book = async (s: Squad, extra = {}, who = admin) => (await as(who, 'post', '/v1/events', plan(s, extra)).expect(201)).body.id as string;
  const event = async (id: string, who = admin) => (await as(who, 'get', `/v1/events/${id}`).expect(200)).body;
  /** Puts an event at a moment counted from now, for what only happens around its start. */
  const shift = (id: string, minutes: number, length = 60) => {
    const starts_at = new Date(Math.floor(Date.now() / 60_000 + minutes) * 60_000); // whole minutes, as people book
    return a.db.updateTable('events').set({ starts_at, ends_at: new Date(starts_at.getTime() + length * 60_000) }).where('id', '=', id).execute();
  };
  return { admin, unique, as, made, child, squad, day, plan, book, event, shift };
}
