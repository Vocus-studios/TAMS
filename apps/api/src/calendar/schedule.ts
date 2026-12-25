import { Kysely, RawBuilder, sql, Transaction } from 'kysely';
import type { Schema } from '../db';

type Tx = Transaction<Schema> | Kysely<Schema>;

/**
 * Everything that changes the calendar takes its turn. An academy makes a few changes a minute at most, and this way two people
 * who want the same slot get a clear answer instead of a database deadlock. Take it before any other lock.
 */
export const lockSchedule = (tx: Tx) => sql`SELECT pg_advisory_xact_lock(727004)`.execute(tx);

/** The coach stops leading events that have not started, in one team or in all. Those events then ask for another coach. */
export function releaseCoach(tx: Tx, coachId: string, teamId?: string) {
  let events = tx.updateTable('events').set((eb) => ({ coach_id: null, version: eb('version', '+', 1) }))
    .where('coach_id', '=', coachId).where('starts_at', '>', new Date()).where('cancelled_at', 'is', null);
  if (teamId) events = events.where('team_id', '=', teamId);
  return events.execute();
}

/** Team names are unique within a sport only, so the sport is added when the name alone could mean two teams. */
export const sportIfNeeded = sql<string | null>`CASE WHEN EXISTS (SELECT 1 FROM teams twin WHERE twin.id <> teams.id AND fold(twin.name) = fold(teams.name) AND twin.archived_at IS NULL) THEN sports.name END`;

/** Day and hours of an event as the academy's wall clock shows them. */
export function wallClock(zone: string) {
  const hour = (column: string) => sql<string>`to_char(${sql.ref(column)} AT TIME ZONE ${zone}, 'HH24:MI')`;
  return [sql<string>`(events.starts_at AT TIME ZONE ${zone})::date::text`.as('day'), hour('events.starts_at').as('from'), hour('events.ends_at').as('to')] as const;
}

/** All that people were told of an event, as one text. When it differs, what they were told is out of date. */
export const stateOf = sql<string>`concat_ws(' ', events.type, events.team_id, events.venue_id, extract(epoch FROM events.starts_at)::bigint, extract(epoch FROM events.ends_at)::bigint)`;

/** Events with the names people know them by, as they are at this moment, the earliest first. */
export const snapshots = (tx: Tx, zone: string, ids: string[]) =>
  tx.selectFrom('events').innerJoin('teams', 'teams.id', 'events.team_id').innerJoin('sports', 'sports.id', 'teams.sport_id')
    .innerJoin('venues', 'venues.id', 'events.venue_id').leftJoin('users', 'users.id', 'events.coach_id')
    .select(['events.id', 'events.type', 'events.team_id as teamId', 'teams.name as team', sportIfNeeded.as('sport'), 'events.coach_id as coachId', 'users.full_name as coach',
      'events.venue_id as venueId', 'venues.name as venue', 'events.starts_at', 'events.ends_at', stateOf.as('state'), ...wallClock(zone)])
    .where('events.id', 'in', ids).orderBy('events.starts_at').orderBy('events.id').execute();
export type Snapshot = Awaited<ReturnType<typeof snapshots>>[number];

export interface Clock { day: string; from: string; to: string }
export interface Slot { starts: Date; ends: Date; /** The day on which one of the times does not exist. */ missing: string | null }

/** From clock times in the academy's own time zone to moments, in the same order. An end at or before the start is on the next day. */
export async function slots(tx: Tx, zone: string, clocks: Clock[]): Promise<Slot[]> {
  const back = (local: RawBuilder<unknown>) => sql`(${local} AT TIME ZONE ${zone}) AT TIME ZONE ${zone}`;
  // When the clocks go forward an hour does not exist. PostgreSQL would move it silently, so the way back is compared.
  // An end may be the very moment of the change: 00:00 is where 23:59 leads, even on a night that jumps to 01:00.
  const { rows } = await sql<Slot>`
    SELECT s AT TIME ZONE ${zone} AS starts, e AT TIME ZONE ${zone} AS ends,
      CASE WHEN ${back(sql`s`)} <> s THEN s::date::text
        WHEN ${back(sql`e`)} <> e AND ((e AT TIME ZONE ${zone}) - interval '1 second') AT TIME ZONE ${zone} <> e - interval '1 second' THEN e::date::text END AS missing
    FROM (SELECT n, day + "from" AS s, day + ("to" <= "from")::int + "to" AS e
      FROM unnest(${clocks.map((c) => c.day)}::date[], ${clocks.map((c) => c.from)}::time[], ${clocks.map((c) => c.to)}::time[]) WITH ORDINALITY AS c(day, "from", "to", n)) AS local
    ORDER BY n`.execute(tx);
  return rows;
}

const DAY = 86_400_000;
export const addDays = (day: string, count: number) => new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
/** A real day in a year a calendar can hold. */
export const isDay = (day: string) => {
  if (day < '2000' || day >= '2100') return false;
  const at = Date.parse(`${day}T00:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(day);
};

export const VIEWS = ['day', 'week', 'month', 'next'] as const;
export type View = (typeof VIEWS)[number];

/** The first and last day a view shows. A month is shown in whole weeks. */
export function rangeOf(view: View, day: string, weekStart: number): { from: string; to: string } {
  const weekOf = (d: string) => addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() - weekStart + 7) % 7));
  if (view === 'day') return { from: day, to: day };
  if (view === 'next') return { from: day, to: addDays(day, 6) };
  if (view === 'week') return { from: weekOf(day), to: addDays(weekOf(day), 6) };
  const first = `${day.slice(0, 8)}01`;
  const last = addDays(`${addDays(first, 31).slice(0, 8)}01`, -1);
  return { from: weekOf(first), to: addDays(weekOf(last), 6) };
}
