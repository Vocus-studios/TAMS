import { randomUUID } from 'node:crypto';
import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { RawBuilder, sql, Transaction } from 'kysely';
import { maySeeTeam } from '../access';
import { Me, Roles } from '../auth/auth.guard';
import { Caller } from '../auth/auth.service';
import { audit, refusing, sameVersion, Unless, VersionDto } from '../common';
import { CONFIG, Config } from '../config';
import { Db, EVENT_TYPES, EventType, Schema } from '../db';
import { Problem } from '../messages';
import { cancelEvents, tellChanged } from '../notifications/tell';
import { addDays, Clock, daysBetween, isDay, lockSchedule, rangeOf, slots, snapshots, sportIfNeeded, View, VIEWS, wallClock } from './schedule';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

class ListEventsQuery {
  @IsIn(VIEWS) view!: View;
  @IsOptional() @Matches(DAY) day?: string;
  @IsOptional() @IsUUID() teamId?: string;
  @IsOptional() @IsUUID() coachId?: string;
  @IsOptional() @IsIn(EVENT_TYPES) type?: EventType;
}
class EventDto extends VersionDto {
  @IsIn(EVENT_TYPES) type!: EventType;
  @IsUUID() teamId!: string;
  @IsUUID() coachId!: string;
  @IsUUID() venueId!: string;
  /** Day and clock times as the academy's wall clock shows them. */
  @Matches(DAY, { message: 'eventDay' }) day!: string;
  @Matches(TIME, { message: 'eventTime' }) from!: string;
  @Matches(TIME, { message: 'eventTime' }) to!: string;
}
class NewEventDto extends EventDto {
  /** Repeats every week up to and including this day. */
  @Unless() @Matches(DAY, { message: 'eventRepeat' }) repeatUntil?: string | null;
}
class ChangeEventDto extends EventDto {
  /** Also the later events of the same weekly series that have not started. */
  @IsOptional() @IsBoolean() following?: boolean;
  /** The later events as they were when the form was opened. */
  @IsOptional() @IsString() @MaxLength(40) laterStamp?: string | null;
}
class CancelDto extends VersionDto {
  @IsOptional() @IsBoolean() following?: boolean;
  @IsOptional() @IsString() @MaxLength(40) laterStamp?: string | null;
}

/** Where one event wants to be. */
interface Place extends Clock { id?: string; type: EventType; teamId: string; coachId: string | null; venueId: string }
interface ClashRow { day: string; from: string; to: string; team: string | null; sport: string | null; sameTeam: boolean; sameCoach: boolean; sameVenue: boolean }
type Tx = Transaction<Schema>;

const CLASHES = 10;

/** What "and the ones after it" means everywhere: same series, same team, not cancelled, not started. */
const isLater = (...[id, series, team, start]: (string | RawBuilder<unknown>)[]) => {
  const ref = (value: string | RawBuilder<unknown> | undefined) => (typeof value === 'string' ? sql.ref(value) : value);
  return sql<boolean>`later.series_id = ${ref(series)} AND later.team_id = ${ref(team)} AND later.id <> ${ref(id)}
    AND later.starts_at > ${ref(start)} AND later.starts_at > now() AND later.cancelled_at IS NULL`;
};
const stamp = sql<string | null>`md5(string_agg(later.id || ':' || later.version, ',' ORDER BY later.id))`;

@Controller('v1/events')
export class EventsController {
  private readonly zone: string;
  constructor(@Inject(CONFIG) private readonly config: Config, private readonly db: Db) {
    this.zone = config.timeZone;
  }

  @Get()
  async list(@Me() me: Caller, @Query() query: ListEventsQuery) {
    const today = await this.today(this.db);
    const day = query.day ?? today;
    if (!isDay(day)) throw new Problem(400, 'eventDay');
    const { from, to } = rangeOf(query.view, day, this.config.weekStart);
    let rows = this.rows(me)
      .where(sql<boolean>`events.starts_at >= ${query.view === 'next' ? addDays(from, -1) : from}::timestamp AT TIME ZONE ${this.zone}`)
      .where(sql<boolean>`events.starts_at < ${addDays(to, 1)}::timestamp AT TIME ZONE ${this.zone}`);
    // Including one that began before midnight and still goes on.
    if (query.view === 'next') rows = rows.where('events.ends_at', '>', new Date());
    if (query.teamId) rows = rows.where('events.team_id', '=', query.teamId);
    if (query.coachId) rows = rows.where('events.coach_id', '=', query.coachId);
    if (query.type) rows = rows.where('events.type', '=', query.type);
    return { today, day, from, to, events: await rows.orderBy('events.starts_at').orderBy('teams.name').orderBy('events.id').execute() };
  }

  /** What an administrator or coach can choose from, for the form and the filters. */
  @Roles('admin', 'coach') @Get('options')
  async options(@Me() me: Caller) {
    const [teams, coaches, venues] = await Promise.all([
      this.db.selectFrom('teams').innerJoin('sports', 'sports.id', 'teams.sport_id').select(['teams.id', 'teams.name', 'sports.name as sport'])
        .where(maySeeTeam(me)).where('teams.archived_at', 'is', null).orderBy('teams.name').orderBy('teams.id').execute(),
      this.db.selectFrom('team_coaches').innerJoin('teams', 'teams.id', 'team_coaches.team_id').innerJoin('users', 'users.id', 'team_coaches.coach_id')
        .select(['team_coaches.team_id as teamId', 'users.id', 'users.full_name as fullName'])
        .where(maySeeTeam(me)).where('users.archived_at', 'is', null).orderBy('users.full_name').orderBy('users.id').execute(),
      this.db.selectFrom('venues').select(['id', 'name']).where('archived_at', 'is', null).orderBy('name').execute(),
    ]);
    return { teams: teams.map((team) => ({ ...team, coaches: coaches.filter((c) => c.teamId === team.id).map(({ id, fullName }) => ({ id, fullName })) })), venues };
  }

  @Get(':id')
  async one(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    const event = await this.rows(me).select(['venues.address', 'events.version', sql<boolean>`events.starts_at <= now()`.as('started'), sql<boolean>`events.attendance_locked_at IS NOT NULL`.as('locked')])
      .select((eb) => eb.selectFrom('events as later').select(sql<number>`count(*)::int`.as('n')).where(isLater('events.id', 'events.series_id', 'events.team_id', 'events.starts_at')).as('later'))
      .select((eb) => eb.selectFrom('events as later').select(stamp.as('stamp')).where(isLater('events.id', 'events.series_id', 'events.team_id', 'events.starts_at')).as('laterStamp'))
      .where('events.id', '=', id).executeTakeFirst();
    if (!event) throw new Problem(404, 'notFound');
    return event;
  }

  @Roles('admin', 'coach') @Post()
  create(@Me() me: Caller, @Body() body: NewEventDto) {
    return this.booking(async (tx) => {
      await this.checkChoices(tx, me, body);
      await this.checkDay(tx, body.day);
      const last = body.repeatUntil || body.day;
      if (!isDay(last) || last < body.day || daysBetween(body.day, last) > 366) throw new Problem(400, 'eventRepeat');
      const days: string[] = [];
      for (let day = body.day; day <= last; day = addDays(day, 7)) days.push(day);

      const places = days.map((day) => ({ ...body, day }));
      const times = await this.times(tx, places);
      await this.checkFree(tx, me, places, times);
      const series_id = days.length > 1 ? randomUUID() : null;
      const made = await tx.insertInto('events').values(times.map((t) => ({
        type: body.type, team_id: body.teamId, coach_id: body.coachId, venue_id: body.venueId, starts_at: t.starts, ends_at: t.ends, series_id,
      }))).returning(['id', 'starts_at']).execute();
      const { id } = made.reduce((a, b) => (a.starts_at < b.starts_at ? a : b));
      await audit(tx, me, 'event.create', days.length > 1 ? `${id} x${days.length}` : id);
      return { id, count: made.length };
    });
  }

  @Roles('admin', 'coach') @Put(':id')
  update(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: ChangeEventDto) {
    return this.booking(async (tx) => {
      const before = await this.mine(tx, me, id);
      sameVersion(before, body);
      if (before.cancelled) throw new Problem(409, 'eventCancelled');
      if (before.locked) throw new Problem(409, 'attendanceLocked');
      await this.checkChoices(tx, me, body, before.venueId);
      await this.checkDay(tx, body.day);
      const later = body.following ? await this.later(tx, before, body.laterStamp) : [];
      // The later ones take over only what was changed here. Whatever somebody set on one of them alone stays.
      const move = daysBetween(before.day, body.day);
      const hours = body.from !== before.from || body.to !== before.to;
      const pick = <K extends 'type' | 'teamId' | 'coachId' | 'venueId'>(key: K, own: Place) => (body[key] === before[key] ? own[key] : body[key]);
      const places: Place[] = [{ ...body, id: before.id }, ...later.map((own) => ({
        id: own.id, type: pick('type', own), teamId: pick('teamId', own), coachId: pick('coachId', own), venueId: pick('venueId', own),
        day: addDays(own.day, move), from: hours ? body.from : own.from, to: hours ? body.to : own.to,
      }))];
      const times = await this.times(tx, places);
      if (before.attended && (body.teamId.toLowerCase() !== before.teamId || times[0]!.starts > new Date())) throw new Problem(409, 'eventAttended');
      await this.checkFree(tx, me, places, times);
      const ids = places.map((p) => p.id!);
      const old = await snapshots(tx, this.zone, ids);
      // One statement, because the constraints are checked after it: a series may move onto its own old slots.
      await sql`UPDATE events SET type = moved.type, team_id = moved.team_id, coach_id = moved.coach_id, venue_id = moved.venue_id,
          starts_at = moved.starts, ends_at = moved.ends, version = version + 1
        FROM unnest(${ids}::uuid[], ${places.map((p) => p.type)}::text[], ${places.map((p) => p.teamId)}::uuid[], ${places.map((p) => p.coachId)}::uuid[],
          ${places.map((p) => p.venueId)}::uuid[], ${times.map((t) => t.starts)}::timestamptz[], ${times.map((t) => t.ends)}::timestamptz[]) AS moved(id, type, team_id, coach_id, venue_id, starts, ends)
        WHERE events.id = moved.id`.execute(tx);
      await tellChanged(tx, me.id, old, await snapshots(tx, this.zone, ids));
      await audit(tx, me, 'event.update', later.length ? `${id} x${places.length}` : id);
      return { id, count: places.length };
    });
  }

  @Roles('admin', 'coach') @Put(':id/cancelled') @HttpCode(204)
  async cancel(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: CancelDto): Promise<void> {
    await this.booking(async (tx) => {
      const before = await this.mine(tx, me, id);
      if (before.cancelled) {
        if (body.following) throw new Problem(409, 'eventCancelled');
        return; // pressed twice, or somebody else was first
      }
      sameVersion(before, body);
      if (before.started) throw new Problem(409, 'eventStarted');
      const ids = [before.id, ...(body.following ? await this.later(tx, before, body.laterStamp) : []).map((e) => e.id)];
      await cancelEvents(tx, this.zone, me.id, ids);
      await audit(tx, me, 'event.cancel', ids.length > 1 ? `${id} x${ids.length}` : id);
    });
  }

  /** An event is seen by whoever may see its team. */
  private rows(me: Caller) {
    return this.db.selectFrom('events').innerJoin('teams', 'teams.id', 'events.team_id').innerJoin('sports', 'sports.id', 'teams.sport_id')
      .innerJoin('venues', 'venues.id', 'events.venue_id').leftJoin('users', 'users.id', 'events.coach_id')
      .select(['events.id', 'events.type', 'events.team_id as teamId', 'teams.name as team', sportIfNeeded.as('sport'), 'events.coach_id as coachId', 'users.full_name as coach',
        'events.venue_id as venueId', 'venues.name as venue', ...wallClock(this.zone), sql<boolean>`events.cancelled_at IS NOT NULL`.as('cancelled')])
      .where(maySeeTeam(me));
  }

  /** Inside a transaction, ask that transaction: a second connection could be one that never comes free. */
  private async today(db: Tx | Db): Promise<string> {
    const { rows } = await sql<{ today: string }>`SELECT (now() AT TIME ZONE ${this.zone})::date::text AS today`.execute(db);
    return rows[0]!.today;
  }

  /** The constraints in the database have the last word, whatever this code overlooks. */
  private booking<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return refusing({ overlap: 'eventClash' }, this.db.transaction().execute(async (tx) => {
      await lockSchedule(tx);
      return work(tx);
    }));
  }

  private place(tx: Tx) {
    return tx.selectFrom('events').innerJoin('teams', 'teams.id', 'events.team_id')
      .select(['events.id', 'events.type', 'events.team_id as teamId', 'events.coach_id as coachId', 'events.venue_id as venueId', ...wallClock(this.zone)]);
  }

  private async mine(tx: Tx, me: Caller, id: string) {
    const event = await this.place(tx)
      .select(['events.version', 'events.series_id', 'events.starts_at', sql<boolean>`events.cancelled_at IS NOT NULL`.as('cancelled'), sql<boolean>`events.starts_at <= now()`.as('started'),
        sql<boolean>`events.attendance_locked_at IS NOT NULL`.as('locked')])
      // Locked, so attendance that is being recorded at this moment is either seen here or refused there.
      .where('events.id', '=', id).where(maySeeTeam(me)).forUpdate('events').executeTakeFirst();
    if (!event) throw new Problem(404, 'notFound');
    const attended = await tx.selectFrom('attendance').select('player_id').where('event_id', '=', event.id).executeTakeFirst();
    return { ...event, attended: Boolean(attended) };
  }

  /** The rest of its weekly series, exactly as the form showed it; refused when any of them changed since. */
  private async later(tx: Tx, event: { id: string; series_id: string | null; teamId: string; starts_at: Date }, seen?: string | null): Promise<(Place & { id: string })[]> {
    const which = isLater(sql.val(event.id), sql.val(event.series_id), sql.val(event.teamId), sql.val(event.starts_at));
    const now = await tx.selectFrom('events as later').select(stamp.as('stamp')).where(which).executeTakeFirstOrThrow();
    if (now.stamp !== (seen ?? null)) throw new Problem(409, 'changedMeanwhile');
    return this.place(tx).where('events.id', 'in', tx.selectFrom('events as later').select('later.id').where(which)).orderBy('events.starts_at').execute();
  }

  /** Guards against a mistyped year, such as 2062. */
  private async checkDay(tx: Tx, day: string): Promise<void> {
    const today = await this.today(tx);
    if (!isDay(day) || day < addDays(today, -366) || day > addDays(today, 731)) throw new Problem(400, 'eventDay');
  }

  private async checkChoices(tx: Tx, me: Caller, body: EventDto, venueBefore?: string): Promise<void> {
    const team = await tx.selectFrom('teams').select('archived_at').where('id', '=', body.teamId).where(maySeeTeam(me)).executeTakeFirst();
    const venue = await tx.selectFrom('venues').select('archived_at').where('id', '=', body.venueId).executeTakeFirst();
    if (!team || !venue) throw new Problem(404, 'notFound');
    if (team.archived_at) throw new Problem(409, 'archivedRecord');
    if (venue.archived_at && body.venueId.toLowerCase() !== venueBefore) throw new Problem(409, 'venueClosed');
    const coach = await tx.selectFrom('team_coaches').innerJoin('users', 'users.id', 'team_coaches.coach_id').select('users.id')
      .where('team_id', '=', body.teamId).where('coach_id', '=', body.coachId).where('users.archived_at', 'is', null).executeTakeFirst();
    if (!coach) throw new Problem(409, 'coachNotInTeam');
  }

  private async times(tx: Tx, places: Clock[]) {
    const times = await slots(tx, this.zone, places);
    const missing = times.find((t) => t.missing);
    if (missing) throw new Problem(400, 'noSuchTime', missing.missing!);
    if (times.some((t) => t.ends <= t.starts || t.ends.getTime() - t.starts.getTime() > 12 * 3_600_000)) throw new Problem(400, 'eventLength');
    return times;
  }

  /** Names what is in the way. A coach is told when a slot is taken, but not by a team they do not coach. */
  private async checkFree(tx: Tx, me: Caller, places: Place[], times: { starts: Date; ends: Date }[]): Promise<void> {
    const wanted = sql`unnest(${places.map((p) => p.teamId)}::uuid[], ${places.map((p) => p.coachId)}::uuid[], ${places.map((p) => p.venueId)}::uuid[],
      ${times.map((t) => t.starts)}::timestamptz[], ${times.map((t) => t.ends)}::timestamptz[]) WITH ORDINALITY AS wanted(team_id, coach_id, venue_id, starts_at, ends_at, n)`;
    const overlap = (other: string) => sql`tstzrange(wanted.starts_at, wanted.ends_at) && tstzrange(${sql.ref(`${other}.starts_at`)}, ${sql.ref(`${other}.ends_at`)})`;
    const same = (other: string) => sql`${sql.ref(`${other}.team_id`)} = wanted.team_id AS "sameTeam",
      coalesce(${sql.ref(`${other}.coach_id`)} = wanted.coach_id, false) AS "sameCoach", ${sql.ref(`${other}.venue_id`)} = wanted.venue_id AS "sameVenue"`;
    const { rows } = await sql<ClashRow>`
      WITH wanted AS (SELECT * FROM ${wanted}),
      busy AS (
        SELECT events.id::text AS id, events.team_id, events.starts_at, events.ends_at, ${same('events')} FROM events JOIN wanted ON ${overlap('events')}
        WHERE events.cancelled_at IS NULL AND events.id <> ALL(${places.flatMap((p) => p.id ?? [])}::uuid[])
        UNION ALL
        -- Two of one series that would end up in each other's way.
        SELECT twin.n::text, twin.team_id, twin.starts_at, twin.ends_at, ${same('twin')} FROM wanted AS twin JOIN wanted ON wanted.n < twin.n AND ${overlap('twin')}
      )
      SELECT (busy.starts_at AT TIME ZONE ${this.zone})::date::text AS day, to_char(busy.starts_at AT TIME ZONE ${this.zone}, 'HH24:MI') AS "from",
        to_char(busy.ends_at AT TIME ZONE ${this.zone}, 'HH24:MI') AS "to",
        CASE WHEN ${maySeeTeam(me)} THEN teams.name END AS team, CASE WHEN ${maySeeTeam(me)} THEN ${sportIfNeeded} END AS sport,
        bool_or("sameTeam") AS "sameTeam", bool_or("sameCoach") AS "sameCoach", bool_or("sameVenue") AS "sameVenue"
      FROM busy JOIN teams ON teams.id = busy.team_id JOIN sports ON sports.id = teams.sport_id
      WHERE "sameTeam" OR "sameCoach" OR "sameVenue"
      GROUP BY busy.id, busy.starts_at, busy.ends_at, teams.id, sports.id ORDER BY busy.starts_at LIMIT ${CLASHES + 1}`.execute(tx);
    if (rows.length === 0) return;
    throw new Problem(409, 'eventClash', undefined, {
      clashes: rows.slice(0, CLASHES).map(({ sameTeam, sameCoach, sameVenue, ...slot }) => ({ ...slot, busy: [sameTeam && 'team', sameCoach && 'coach', sameVenue && 'venue'].filter(Boolean) })),
      ...(rows.length > CLASHES && { more: true }),
    });
  }
}
