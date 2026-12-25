import { applyDecorators, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsUUID, ValidateIf, ValidateNested } from 'class-validator';
import { Kysely, sql, Transaction } from 'kysely';
import { maySeePlayer, maySeeTeam } from '../access';
import { Me, Roles } from '../auth/auth.guard';
import { Caller } from '../auth/auth.service';
import { audit } from '../common';
import { Attendance, ATTENDANCE, Db, Schema } from '../db';
import { Problem } from '../messages';

const MarkOrNone = () => applyDecorators(ValidateIf((_, value) => value !== null), IsIn(ATTENDANCE));

class SeenDto {
  @IsUUID() playerId!: string;
  @MarkOrNone() status!: Attendance | null;
}
/** A new mark; null takes one away again. */
class MarkDto extends SeenDto {
  /** The mark the screen showed before, so one that somebody else just made is not erased unseen. */
  @MarkOrNone() seen!: Attendance | null;
}
class MarksDto {
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => MarkDto) marks!: MarkDto[];
}
class LockedDto {
  @IsBoolean() locked!: boolean;
  /** The whole list, as whoever locks it saw it. Players without a mark are left off. */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => SeenDto) seen?: SeenDto[];
}

@Controller('v1/events/:id/attendance')
export class AttendanceController {
  constructor(private readonly db: Db) {}

  /** Staff see the whole list. A family sees its own players, once the list is final. */
  @Get()
  async list(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    const event = await this.event(this.db, me, id).executeTakeFirst();
    if (!event) throw new Problem(404, 'notFound');
    const staff = me.role === 'admin' || me.role === 'coach';
    const { team_id, lockedAt, ...state } = event;
    const locked = lockedAt !== null;
    const players = staff ? await this.players(this.db, id, team_id, locked)
      : !locked || event.cancelled ? []
        : await this.db.selectFrom('attendance').innerJoin('players', 'players.id', 'attendance.player_id')
          .select(['players.id', 'players.full_name as fullName', 'attendance.status', sql<boolean>`false`.as('injured')])
          .where('event_id', '=', id).where(maySeePlayer(me)).orderBy('players.full_name').execute();
    return { ...state, locked, ...(staff && { lockedAt }), lockedBy: staff ? state.lockedBy : null, players };
  }

  /** Only the marks that are sent change, so two coaches can each take half of the team. */
  @Roles('admin', 'coach') @Put() @HttpCode(204)
  async mark(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() { marks }: MarksDto): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      const event = await this.open(tx, me, id);
      if (!event.started) throw new Problem(409, 'attendanceEarly');
      if (event.lockedAt) throw new Problem(409, 'attendanceLocked');
      // The last mark for a player counts, whatever the order they arrive in.
      const wanted = new Map(marks.map((m) => [m.playerId.toLowerCase(), m.status]));
      const known = new Map((await this.players(tx, id, event.team_id, false)).map((p) => [p.id, p.status]));
      if ([...wanted.keys()].some((p) => !known.has(p))) throw new Problem(409, 'notOnList');
      // Already as wanted is fine: a press repeated after a lost answer.
      if (marks.some((m) => { const now = known.get(m.playerId.toLowerCase()); return now !== m.seen && now !== m.status; })) throw new Problem(409, 'markedMeanwhile');
      const cleared = [...wanted].filter(([, status]) => status === null).map(([player]) => player);
      const set = [...wanted].filter(([, status]) => status !== null).sort().map(([player_id, status]) => ({ event_id: id, player_id, status: status!, recorded_by: me.id }));
      if (cleared.length) await tx.deleteFrom('attendance').where('event_id', '=', id).where('player_id', 'in', cleared).execute();
      if (set.length) {
        await tx.insertInto('attendance').values(set).onConflict((oc) => oc.columns(['event_id', 'player_id'])
          .doUpdateSet((eb) => ({ status: eb.ref('excluded.status'), recorded_by: me.id, recorded_at: new Date() }))
          .where(sql<boolean>`attendance.status <> excluded.status`)).execute();
      }
    });
  }

  /** The coach confirms the list after the session. From then on only an administrator can open it again. */
  @Roles('admin', 'coach') @Put('locked') @HttpCode(204)
  async lock(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: LockedDto): Promise<void> {
    if (!body.locked && me.role !== 'admin') throw new Problem(403, 'noAccess');
    await this.db.transaction().execute(async (tx) => {
      const event = await this.open(tx, me, id);
      if ((event.lockedAt !== null) === body.locked) return; // pressed twice, or somebody else was first
      if (body.locked) {
        if (!event.over) throw new Problem(409, 'attendanceNotOver');
        const players = await this.players(tx, id, event.team_id, false);
        if (!players.some((p) => p.status)) throw new Problem(409, 'attendanceEmpty');
        const seen = new Map(body.seen?.map((p) => [p.playerId.toLowerCase(), p.status]));
        if (players.length !== seen.size || players.some((p) => seen.get(p.id) !== p.status)) throw new Problem(409, 'listChanged');
      }
      await tx.updateTable('events').set({ attendance_locked_at: body.locked ? new Date() : null, attendance_locked_by: body.locked ? me.id : null }).where('id', '=', id).execute();
      await audit(tx, me, body.locked ? 'attendance.lock' : 'attendance.reopen', id);
    });
  }

  private event(db: Kysely<Schema> | Transaction<Schema>, me: Caller, id: string) {
    return db.selectFrom('events').innerJoin('teams', 'teams.id', 'events.team_id').where('events.id', '=', id).where(maySeeTeam(me))
      .select(['events.team_id', 'events.attendance_locked_at as lockedAt', sql<boolean>`events.starts_at <= now()`.as('started'), sql<boolean>`events.ends_at <= now()`.as('over'),
        sql<boolean>`events.cancelled_at IS NOT NULL`.as('cancelled'), sql<string | null>`(SELECT full_name FROM users WHERE users.id = events.attendance_locked_by)`.as('lockedBy')]);
  }

  /** The event itself is locked, so marking, locking the list and moving the event take turns. */
  private async open(tx: Transaction<Schema>, me: Caller, id: string) {
    const event = await this.event(tx, me, id).forUpdate('events').executeTakeFirst();
    if (!event) throw new Problem(404, 'notFound');
    if (event.cancelled) throw new Problem(409, 'eventCancelled');
    return event;
  }

  /** Who is in the team now, and whoever has a mark although they left it since. A final list is only its marks. */
  private players(db: Kysely<Schema> | Transaction<Schema>, event: string, team: string, final: boolean) {
    return db.selectFrom('players')
      .leftJoin('attendance', (join) => join.onRef('attendance.player_id', '=', 'players.id').on('attendance.event_id', '=', event))
      .leftJoin('team_players', (join) => join.onRef('team_players.player_id', '=', 'players.id').on('team_players.team_id', '=', team))
      .select(['players.id', 'players.full_name as fullName', 'attendance.status', sql<boolean>`coalesce(team_players.status = 'injured', false)`.as('injured')])
      .where(final ? sql<boolean>`attendance.status IS NOT NULL` : sql<boolean>`(attendance.status IS NOT NULL OR (team_players.player_id IS NOT NULL AND players.archived_at IS NULL))`)
      .orderBy('players.full_name').orderBy('players.id').execute();
  }
}
