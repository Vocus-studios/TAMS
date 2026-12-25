import { sql, Transaction } from 'kysely';
import { live } from '../auth/auth.service';
import { Snapshot, snapshots } from '../calendar/schedule';
import type { Schema } from '../db';
import type { EventFacts, Facts, Kind } from './words';

type Tx = Transaction<Schema>;

interface Who { teamIds: string[]; /** Coaches to include. "all" is every coach of the teams. */ coachIds: string[] | 'all'; /** Whoever did it knows already. */ except?: string }
interface Notice extends Who { id?: string; kind: Kind; eventId?: string; facts: Facts; by?: string; expires?: Date }

/** The players in the teams, their parents, and the coaches asked for. Starts from the teams: asking it of every person in turn takes seconds. */
export async function audience(db: Pick<Tx, 'getExecutor'>, { teamIds, coachIds, except }: Who): Promise<string[]> {
  const { rows } = await sql<{ id: string }>`
    WITH kids AS (SELECT DISTINCT p.id, p.user_id FROM team_players tp JOIN players p ON p.id = tp.player_id WHERE tp.team_id = ANY(${teamIds}::uuid[]) AND p.archived_at IS NULL)
    SELECT users.id FROM users WHERE users.archived_at IS NULL AND users.id IS DISTINCT FROM ${except ?? null}::uuid AND users.id IN (
      SELECT user_id FROM kids
      UNION SELECT g.parent_id FROM kids JOIN guardians g ON g.player_id = kids.id
      UNION ${coachIds === 'all' ? sql`SELECT coach_id FROM team_coaches WHERE team_id = ANY(${teamIds}::uuid[])` : sql`SELECT unnest(${coachIds}::uuid[])`})`.execute(db);
  return rows.map((r) => r.id);
}

/**
 * Writes down what to tell whom, in the caller's transaction: if the change is not saved, nobody hears of it, and if it is, everybody will.
 * The courier does the sending. Returns how many people it is for; 0 when there is nobody, or when this id was already used.
 */
export async function tell(tx: Tx, notice: Notice): Promise<number> {
  const people = await audience(tx, notice);
  if (people.length === 0) return 0;
  const made = await tx.insertInto('notifications').values({
    ...(notice.id && { id: notice.id }), kind: notice.kind, event_id: notice.eventId ?? null, data: JSON.stringify(notice.facts), sent_by: notice.by ?? null, expires_at: notice.expires ?? null,
  }).onConflict((oc) => oc.doNothing()).returning('id').executeTakeFirst();
  if (!made) return 0;
  await sql`INSERT INTO notification_teams SELECT ${made.id}, unnest(${notice.teamIds}::uuid[])`.execute(tx);
  await sql`INSERT INTO notification_people (notification_id, user_id) SELECT ${made.id}, unnest(${people}::uuid[])`.execute(tx);
  // Every phone this person stays signed in on. By email when there is none.
  await sql`INSERT INTO deliveries (notification_id, user_id, channel, push_token)
    SELECT ${made.id}, person.id, CASE WHEN phone.token IS NULL THEN 'email' ELSE 'push' END, phone.token
    FROM unnest(${people}::uuid[]) AS person(id)
    LEFT JOIN (SELECT sessions.user_id, push_devices.token FROM push_devices JOIN sessions ON sessions.id = push_devices.session_id WHERE sessions.remember AND ${live}) AS phone
      ON phone.user_id = person.id`.execute(tx);
  return people.length;
}

export const factsOf = (now: Snapshot, others = 0, was?: Snapshot): EventFacts => {
  const { type, team, sport, day, from, to, venue, coach, state } = now;
  const before: EventFacts['before'] = {};
  if (was && was.type !== now.type) before.type = was.type;
  if (was && was.starts_at.getTime() !== now.starts_at.getTime()) before.day = was.day;
  if (was && (was.starts_at.getTime() !== now.starts_at.getTime() || was.ends_at.getTime() !== now.ends_at.getTime())) { before.from = was.from; before.to = was.to; }
  if (was && was.venueId !== now.venueId) before.venue = was.venue;
  if (was && was.coachId !== now.coachId) before.coach = was.coach;
  return { type, team, sport, day, from, to, venue, coach, others, state, ...(was && { before }) };
};

const coachesOf = (events: Snapshot[]) => [...new Set(events.flatMap((e) => e.coachId ?? []))];
/** Telling somebody of a session is of no use once it is over. */
const lastEnd = (events: Snapshot[]) => new Date(Math.max(...events.map((e) => e.ends_at.getTime())));
const tellCancelled = (tx: Tx, by: string, events: Snapshot[]) =>
  tell(tx, { kind: 'cancelled', eventId: events[0]!.id, facts: factsOf(events[0]!, events.length - 1), teamIds: [events[0]!.teamId], coachIds: coachesOf(events), by, except: by, expires: lastEnd(events) });

/** One notification for one press of Save, however many weeks it moved. Corrections to sessions that are over concern nobody. */
export async function tellChanged(tx: Tx, by: string, before: Snapshot[], after: Snapshot[]): Promise<void> {
  const now = new Date();
  const changes = after.map((to) => ({ to, was: before.find((b) => b.id === to.id)! })).filter(({ to, was }) => (was.ends_at > now || to.ends_at > now)
    && (was.type !== to.type || was.teamId !== to.teamId || was.coachId !== to.coachId || was.venueId !== to.venueId
      || was.starts_at.getTime() !== to.starts_at.getTime() || was.ends_at.getTime() !== to.ends_at.getTime()));
  const first = changes[0];
  if (!first) return;
  const others = changes.length - 1;
  const [old, current] = [changes.map((c) => c.was), changes.map((c) => c.to)];
  const base = { kind: 'changed' as const, eventId: first.to.id, teamIds: [first.to.teamId], by, except: by, expires: lastEnd([...old, ...current]) };
  if (first.was.teamId === first.to.teamId) {
    await tell(tx, { ...base, facts: factsOf(first.to, others, first.was), coachIds: coachesOf([...old, ...current]) });
  } else {
    // For the team that had it, it is gone. The other team hears of it for the first time.
    await tellCancelled(tx, by, old);
    await tell(tx, { ...base, facts: factsOf(first.to, others), coachIds: coachesOf(current) });
  }
  // They have just heard the new time, so a reminder that would go out right now says nothing new.
  await sql`INSERT INTO event_reminders SELECT events.id, events.starts_at, h.hours FROM events CROSS JOIN (VALUES (24), (1)) AS h(hours)
    WHERE events.id = ANY(${current.map((e) => e.id)}::uuid[]) AND events.starts_at BETWEEN now() AND now() + make_interval(hours => h.hours)
    ON CONFLICT DO NOTHING`.execute(tx);
}

/** Cancels events of one team and tells its people. */
export async function cancelEvents(tx: Tx, zone: string, by: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const events = await snapshots(tx, zone, ids);
  await tx.updateTable('events').set((eb) => ({ cancelled_at: new Date(), version: eb('version', '+', 1) })).where('id', 'in', ids).execute();
  await tellCancelled(tx, by, events);
}

/** An archived team trains no more, and must not keep its venues and coaches booked. */
export async function cancelUpcoming(tx: Tx, zone: string, by: string, teamId: string): Promise<void> {
  const coming = await tx.selectFrom('events').select('id').where('team_id', '=', teamId).where('starts_at', '>', new Date()).where('cancelled_at', 'is', null).execute();
  await cancelEvents(tx, zone, by, coming.map((e) => e.id));
}
