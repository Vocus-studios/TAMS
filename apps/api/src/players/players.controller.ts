import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { sql } from 'kysely';
import { maySeePlayer, maySeeTeam } from '../access';
import { Me, Roles } from '../auth/auth.guard';
import { AuthService, Caller } from '../auth/auth.service';
import { ArchivedDto, audit, contains, isArchived, IsEmailAddress, IsName, IsPhone, ListQuery, orNull, PAGE, refusing, sameVersion, Unless, VersionDto } from '../common';
import { Db, Experience, EXPERIENCES } from '../db';
import { Problem } from '../messages';

class PlayerDto extends VersionDto {
  @IsName() fullName!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'birthDate' }) dateOfBirth!: string;
  @Unless() @IsPhone() phone?: string | null;
  @Unless() @IsEmailAddress() email?: string | null;
  @IsOptional() @IsString() @MaxLength(4000) medicalNotes?: string | null;
}
class NewPlayerDto extends PlayerDto {
  /** Said by the administrator after being told that this name and birthday already exist. */
  @IsOptional() @IsBoolean() differentPerson?: boolean;
}
class ListPlayersQuery extends ListQuery {
  @IsOptional() @IsUUID() teamId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(120) minAge?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(120) maxAge?: number;
}
class AccountDto {
  @IsEmailAddress() email!: string;
}
class EnrolmentDto extends VersionDto {
  @IsIn(EXPERIENCES) experience!: Experience;
  @IsName() emergencyName!: string;
  @IsPhone() emergencyPhone!: string;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string | null;
}

/** Rejects 31 February as well as tomorrow, and a typing slip of a century. */
function birthDay(typed: string): string {
  const day = new Date(`${typed}T00:00:00Z`);
  const real = !Number.isNaN(day.getTime()) && day.toISOString().startsWith(typed);
  if (!real || day.getTime() > Date.now() || day.getUTCFullYear() < new Date().getUTCFullYear() - 110) throw new Problem(400, 'birthDate');
  return typed;
}
const values = (body: PlayerDto) => ({
  full_name: body.fullName.trim(), date_of_birth: birthDay(body.dateOfBirth), phone: orNull(body.phone), email: orNull(body.email), medical_notes: orNull(body.medicalNotes),
});

/** Sessions with a final attendance list, counted only where this person may open the team. Late still counts as having been there. */
const attendance = (me: Caller) => sql<{ attended: number; held: number }>`(SELECT json_build_object('attended', count(*) FILTER (WHERE a.status IN ('present', 'late')), 'held', count(*))
  FROM attendance a JOIN events e ON e.id = a.event_id JOIN teams ON teams.id = e.team_id
  WHERE a.player_id = players.id AND e.attendance_locked_at IS NOT NULL AND e.cancelled_at IS NULL AND ${maySeeTeam(me)})`;

@Controller('v1/players')
export class PlayersController {
  constructor(private readonly db: Db, private readonly auth: AuthService) {}

  /** An administrator gets everyone; a coach their teams; a parent their children; a player themself. */
  @Get()
  list(@Me() me: Caller, @Query() query: ListPlayersQuery) {
    let rows = this.db.selectFrom('players')
      .select(['players.id', 'players.full_name as fullName', 'players.date_of_birth as dateOfBirth',
        sql<string | null>`(SELECT string_agg(t.name, ', ' ORDER BY t.name) FROM team_players tp JOIN teams t ON t.id = tp.team_id
          WHERE tp.player_id = players.id AND t.archived_at IS NULL)`.as('teams'),
        sql<string | null>`(SELECT string_agg(DISTINCT u.full_name, ', ') FROM team_players tp JOIN teams t ON t.id = tp.team_id JOIN team_coaches tc ON tc.team_id = t.id
          JOIN users u ON u.id = tc.coach_id WHERE tp.player_id = players.id AND t.archived_at IS NULL AND u.archived_at IS NULL)`.as('coaches'),
        attendance(me).as('attendance')])
      .where(maySeePlayer(me)).where(isArchived('players', query.archived));
    if (query.search) rows = rows.where(contains(['players.full_name'], query.search));
    if (query.teamId) rows = rows.where(sql<boolean>`EXISTS (SELECT 1 FROM team_players tp WHERE tp.player_id = players.id AND tp.team_id = ${query.teamId})`);
    if (query.minAge !== undefined) rows = rows.where(sql<boolean>`players.date_of_birth <= current_date - make_interval(years => ${query.minAge})`);
    if (query.maxAge !== undefined) rows = rows.where(sql<boolean>`players.date_of_birth > current_date - make_interval(years => ${query.maxAge + 1})`);
    return rows.orderBy('players.full_name').orderBy('players.id').limit(PAGE).execute();
  }

  @Get(':id')
  async one(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    const player = await this.db.selectFrom('players').leftJoin('users', 'users.id', 'players.user_id')
      .select(['players.id', 'players.full_name as fullName', 'players.date_of_birth as dateOfBirth', 'players.phone', 'players.email',
        'players.medical_notes as medicalNotes', 'players.version', attendance(me).as('attendance'), sql<boolean>`players.archived_at IS NOT NULL`.as('archived'),
        'users.id as userId', 'users.email as accountEmail', sql<boolean>`users.password_hash IS NOT NULL`.as('activated')])
      .where('players.id', '=', id).where(maySeePlayer(me)).executeTakeFirst();
    if (!player) throw new Problem(404, 'notFound');
    const staff = me.role === 'admin' || me.role === 'coach';
    const [teams, guardians, enrolments] = await Promise.all([
      this.db.selectFrom('team_players').innerJoin('teams', 'teams.id', 'team_players.team_id').innerJoin('sports', 'sports.id', 'teams.sport_id')
        .select(['teams.id', 'teams.name', 'sports.name as sport', 'team_players.status',
          sql<string | null>`(SELECT string_agg(u.full_name, ', ' ORDER BY u.full_name) FROM team_coaches tc JOIN users u ON u.id = tc.coach_id WHERE tc.team_id = teams.id AND u.archived_at IS NULL)`.as('coaches')])
        .where('player_id', '=', id).where('teams.archived_at', 'is', null).orderBy('teams.name').execute(),
      // One parent's contact details are not the other parent's to see.
      !staff ? [] : this.db.selectFrom('guardians').innerJoin('users', 'users.id', 'guardians.parent_id')
        .select(['users.id', 'users.full_name as fullName', 'users.email', 'users.phone'])
        .where('player_id', '=', id).where('users.archived_at', 'is', null).orderBy('users.full_name').execute(),
      this.db.selectFrom('enrolments').innerJoin('sports', 'sports.id', 'enrolments.sport_id')
        .select(['sports.id as sportId', 'sports.name as sport', 'experience', 'emergency_name as emergencyName', 'emergency_phone as emergencyPhone', 'notes', 'enrolments.version'])
        .where('player_id', '=', id).orderBy('sports.name').execute(),
    ]);
    const { userId, accountEmail, activated, ...profile } = player;
    const account = me.role === 'admin' && userId ? { id: userId, email: accountEmail, activated } : null;
    return { ...profile, account, teams, guardians, enrolments };
  }

  @Roles('admin') @Post()
  create(@Me() me: Caller, @Body() body: NewPlayerDto) {
    return this.db.transaction().execute(async (tx) => {
      if (!body.differentPerson) {
        // Pressing "Add" again after a lost answer must not make a second profile. The lock covers two requests at once.
        await sql`SELECT pg_advisory_xact_lock(727003, hashtext(fold(${body.fullName}) || ${body.dateOfBirth}))`.execute(tx);
        const same = await tx.selectFrom('players').select('id').where('date_of_birth', '=', birthDay(body.dateOfBirth))
          .where(sql<boolean>`fold(full_name) = fold(${body.fullName})`).executeTakeFirst();
        if (same) throw new Problem(409, 'playerExists');
      }
      const player = await tx.insertInto('players').values(values(body)).returning('id').executeTakeFirstOrThrow();
      await audit(tx, me, 'player.create', player.id);
      return player;
    });
  }

  @Roles('admin') @Put(':id')
  update(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: PlayerDto) {
    return this.db.transaction().execute(async (tx) => {
      const before = await tx.selectFrom('players').select('version').where('id', '=', id).forUpdate().executeTakeFirst();
      if (!before) throw new Problem(404, 'notFound');
      sameVersion(before, body);
      const player = await tx.updateTable('players').set({ ...values(body), version: before.version + 1 }).where('id', '=', id)
        .returning(['id', 'user_id', 'full_name']).executeTakeFirstOrThrow();
      if (player.user_id) await tx.updateTable('users').set({ full_name: player.full_name }).where('id', '=', player.user_id).execute();
      await audit(tx, me, 'player.update', id);
      return { id: player.id };
    });
  }

  /** The profile and its account are archived together, so a player who left cannot sign in. */
  @Roles('admin') @Put(':id/archived') @HttpCode(204)
  async archive(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() { archived }: ArchivedDto): Promise<void> {
    const archived_at = archived ? new Date() : null;
    await this.db.transaction().execute(async (tx) => {
      const player = await tx.updateTable('players').set({ archived_at }).where('id', '=', id).returning('user_id').executeTakeFirst();
      if (!player) throw new Problem(404, 'notFound');
      if (player.user_id) {
        await tx.updateTable('users').set({ archived_at }).where('id', '=', player.user_id).execute();
        if (archived) await tx.deleteFrom('sessions').where('user_id', '=', player.user_id).execute();
      }
      await audit(tx, me, archived ? 'player.archive' : 'player.restore', id);
    });
  }

  /** Gives the player an account, takes over a player account that has no profile, or corrects the email of the one they have. */
  @Roles('admin') @Put(':id/account')
  async setAccount(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() { email }: AccountDto) {
    const invite = await refusing({ unique: 'accountExists' }, this.db.transaction().execute(async (tx) => {
      const player = await tx.selectFrom('players').select(['full_name', 'user_id', 'archived_at']).where('id', '=', id).forUpdate().executeTakeFirst();
      if (!player) throw new Problem(404, 'notFound');
      if (player.archived_at) throw new Problem(409, 'archivedRecord');
      await audit(tx, me, 'player.account', id);
      if (player.user_id) return (await this.auth.changeEmail(tx, player.user_id, email)) ? player.user_id : null;

      const loose = await tx.updateTable('users').set({ full_name: player.full_name }).where('email', '=', email).where('role', '=', 'player').where('archived_at', 'is', null)
        .where((eb) => eb.not(eb.exists(eb.selectFrom('players').select('players.id').whereRef('players.user_id', '=', 'users.id'))))
        .returning(['id', 'password_hash']).executeTakeFirst();
      const user = loose ?? await tx.insertInto('users').values({ full_name: player.full_name, email, username: null, role: 'player' })
        .returning(['id', 'password_hash']).executeTakeFirstOrThrow();
      await tx.updateTable('players').set({ user_id: user.id }).where('id', '=', id).execute();
      return user.password_hash ? null : user.id;
    }));
    return { invited: invite && await this.auth.sendPasswordLink(invite, 'invite') };
  }

  @Roles('admin') @Put(':id/guardians/:parentId') @HttpCode(204)
  async link(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Param('parentId', ParseUUIDPipe) parentId: string): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      const player = await tx.selectFrom('players').select('archived_at').where('id', '=', id).forShare().executeTakeFirst();
      const parent = await tx.selectFrom('users').select('archived_at').where('id', '=', parentId).where('role', '=', 'parent').forShare().executeTakeFirst();
      if (!player || !parent) throw new Problem(404, 'notFound');
      if (player.archived_at || parent.archived_at) throw new Problem(409, 'archivedRecord');
      await tx.insertInto('guardians').values({ player_id: id, parent_id: parentId }).onConflict((oc) => oc.doNothing()).execute();
      await audit(tx, me, 'player.parent.link', `${id} ${parentId}`);
    });
  }

  @Roles('admin') @Delete(':id/guardians/:parentId') @HttpCode(204)
  async unlink(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Param('parentId', ParseUUIDPipe) parentId: string): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      const row = await tx.deleteFrom('guardians').where('player_id', '=', id).where('parent_id', '=', parentId).returning('player_id').executeTakeFirst();
      if (row) await audit(tx, me, 'player.parent.unlink', `${id} ${parentId}`);
    });
  }

  /** The player, their parent or an administrator. Coaches only read enrolments. */
  @Roles('admin', 'parent', 'player') @Put(':id/enrolments/:sportId') @HttpCode(204)
  async enrol(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Param('sportId', ParseUUIDPipe) sportId: string, @Body() body: EnrolmentDto): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      const player = await tx.selectFrom('players').select(['archived_at', sql<number>`date_part('year', age(date_of_birth))::int`.as('age')])
        .where('id', '=', id).where(maySeePlayer(me)).forShare().executeTakeFirst();
      const sport = await tx.selectFrom('sports').selectAll().where('id', '=', sportId).forShare().executeTakeFirst();
      if (!player || !sport) throw new Problem(404, 'notFound');
      if (player.archived_at) throw new Problem(409, 'archivedRecord');
      const form = { experience: body.experience, emergency_name: body.emergencyName.trim(), emergency_phone: body.emergencyPhone.trim(), notes: orNull(body.notes) };
      const before = await tx.selectFrom('enrolments').select('version').where('player_id', '=', id).where('sport_id', '=', sportId).forUpdate().executeTakeFirst();
      if (before) {
        sameVersion(before, body);
        await tx.updateTable('enrolments').set({ ...form, version: before.version + 1 }).where('player_id', '=', id).where('sport_id', '=', sportId).execute();
      } else {
        // Only for joining: someone already in the sport can still correct their form after a birthday or an archive.
        if (sport.archived_at) throw new Problem(409, 'sportClosed');
        if (player.age < (sport.min_age ?? 0) || player.age > (sport.max_age ?? 200)) {
          throw new Problem(409, 'sportAges', sport.max_age === null ? `${sport.min_age}+` : `${sport.min_age ?? 1}–${sport.max_age}`);
        }
        const made = await tx.insertInto('enrolments').values({ player_id: id, sport_id: sportId, ...form })
          .onConflict((oc) => oc.doNothing()).returning('sport_id').executeTakeFirst();
        if (!made) throw new Problem(409, 'changedMeanwhile'); // the other parent enrolled them a moment ago
      }
      await audit(tx, me, before ? 'enrolment.update' : 'enrolment.create', `${id} ${sportId}`);
    });
  }

  @Roles('admin', 'parent', 'player') @Delete(':id/enrolments/:sportId') @HttpCode(204)
  async withdraw(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Param('sportId', ParseUUIDPipe) sportId: string): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      const row = await tx.deleteFrom('enrolments').where('player_id', '=', id).where('sport_id', '=', sportId)
        .where((eb) => eb.exists(eb.selectFrom('players').select('players.id').where('players.id', '=', id).where(maySeePlayer(me))))
        .returning('player_id').executeTakeFirst();
      if (!row) throw new Problem(404, 'notFound');
      await audit(tx, me, 'enrolment.withdraw', `${id} ${sportId}`);
    });
  }
}
