import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { sql } from 'kysely';
import { maySeeTeam } from '../access';
import { Me, Roles } from '../auth/auth.guard';
import { Caller } from '../auth/auth.service';
import { lockSchedule, releaseCoach } from '../calendar/schedule';
import { AgeRangeDto, ageRange, ArchivedDto, audit, contains, isArchived, ListQuery, PAGE, refusing, sameVersion } from '../common';
import { CONFIG, Config } from '../config';
import { Db, PLAYER_STATUSES, PlayerStatus } from '../db';
import { Problem } from '../messages';
import { cancelUpcoming } from '../notifications/tell';

class TeamDto extends AgeRangeDto {
  @IsUUID() sportId!: string;
}
class ListTeamsQuery extends ListQuery {
  @IsOptional() @IsUUID() sportId?: string;
}
class RosterDto {
  @IsIn(PLAYER_STATUSES) status!: PlayerStatus;
}

const fields = [
  'teams.id', 'teams.name', 'teams.min_age as minAge', 'teams.max_age as maxAge', 'sports.id as sportId', 'sports.name as sport',
  'teams.version', sql<boolean>`teams.archived_at IS NOT NULL`.as('archived'),
] as const;

@Controller('v1/teams')
export class TeamsController {
  constructor(@Inject(CONFIG) private readonly config: Config, private readonly db: Db) {}

  @Get()
  list(@Me() me: Caller, @Query() query: ListTeamsQuery) {
    let rows = this.db.selectFrom('teams').innerJoin('sports', 'sports.id', 'teams.sport_id').select(fields)
      .where(maySeeTeam(me)).where(isArchived('teams', query.archived));
    if (query.sportId) rows = rows.where('teams.sport_id', '=', query.sportId);
    if (query.search) rows = rows.where(contains(['teams.name'], query.search));
    return rows.orderBy('teams.name').orderBy('teams.id').limit(PAGE).execute();
  }

  @Get(':id')
  async one(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    const team = await this.db.selectFrom('teams').innerJoin('sports', 'sports.id', 'teams.sport_id').select(fields)
      .where('teams.id', '=', id).where(maySeeTeam(me)).executeTakeFirst();
    if (!team) throw new Problem(404, 'notFound');
    const [coaches, players] = await Promise.all([
      this.db.selectFrom('team_coaches').innerJoin('users', 'users.id', 'team_coaches.coach_id')
        .select(['users.id', 'users.full_name as fullName', 'users.email', 'users.phone'])
        .where('team_id', '=', id).where('users.archived_at', 'is', null).orderBy('users.full_name').execute(),
      // Parents get no list of other people's children.
      me.role === 'parent' ? [] : this.db.selectFrom('team_players').innerJoin('players', 'players.id', 'team_players.player_id')
        .select(['players.id', 'players.full_name as fullName', 'players.date_of_birth as dateOfBirth', 'team_players.status'])
        .where('team_id', '=', id).where('players.archived_at', 'is', null).orderBy('players.full_name').execute(),
    ]);
    const staff = me.role === 'admin' || me.role === 'coach';
    // Families see who coaches; players also see their teammates' names. Contacts, ages and injuries are for staff.
    return {
      ...team,
      coaches: staff ? coaches : coaches.map((c) => ({ id: c.id, fullName: c.fullName })),
      players: staff ? players : players.map((p) => ({ id: p.id, fullName: p.fullName })),
    };
  }

  @Roles('admin') @Post()
  create(@Me() me: Caller, @Body() body: TeamDto) {
    return this.save(me, body);
  }

  @Roles('admin') @Put(':id')
  update(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: TeamDto) {
    return this.save(me, body, id);
  }

  private save(me: Caller, body: TeamDto, id?: string): Promise<{ id: string }> {
    return refusing({ unique: 'teamExists' }, this.db.transaction().execute(async (tx) => {
      const sport = await tx.selectFrom('sports').select('archived_at').where('id', '=', body.sportId).forShare().executeTakeFirst();
      if (!sport) throw new Problem(404, 'notFound');
      const values = { sport_id: body.sportId, name: body.name.trim(), ...ageRange(body) };
      const before = id ? await tx.selectFrom('teams').select(['sport_id', 'version']).where('id', '=', id).forUpdate().executeTakeFirst() : undefined;
      if (id && !before) throw new Problem(404, 'notFound');
      if (before) sameVersion(before, body);
      // A team keeps an archived sport it already has, but cannot move into one.
      if (sport.archived_at && before?.sport_id !== body.sportId) throw new Problem(409, 'sportClosed');
      const team = id
        ? await tx.updateTable('teams').set({ ...values, version: before!.version + 1 }).where('id', '=', id).returning('id').executeTakeFirstOrThrow()
        : await tx.insertInto('teams').values(values).returning('id').executeTakeFirstOrThrow();
      await audit(tx, me, id ? 'team.update' : 'team.create', team.id);
      return team;
    }));
  }

  @Roles('admin') @Put(':id/archived') @HttpCode(204)
  async archive(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() { archived }: ArchivedDto): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      await lockSchedule(tx);
      const row = await tx.updateTable('teams').set({ archived_at: archived ? new Date() : null }).where('id', '=', id).returning('id').executeTakeFirst();
      if (!row) throw new Problem(404, 'notFound');
      if (archived) await cancelUpcoming(tx, this.config.timeZone, me.id, id.toLowerCase());
      await audit(tx, me, archived ? 'team.archive' : 'team.restore', id);
    });
  }

  @Roles('admin') @Put(':id/coaches/:coachId') @HttpCode(204)
  async addCoach(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Param('coachId', ParseUUIDPipe) coachId: string): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      const team = await tx.selectFrom('teams').select('archived_at').where('id', '=', id).forShare().executeTakeFirst();
      const coach = await tx.selectFrom('users').select('archived_at').where('id', '=', coachId).where('role', '=', 'coach').forShare().executeTakeFirst();
      if (!team || !coach) throw new Problem(404, 'notFound');
      if (team.archived_at || coach.archived_at) throw new Problem(409, 'archivedRecord');
      await tx.insertInto('team_coaches').values({ team_id: id, coach_id: coachId }).onConflict((oc) => oc.doNothing()).execute();
      await audit(tx, me, 'team.coach.add', `${id} ${coachId}`);
    });
  }

  @Roles('admin') @Delete(':id/coaches/:coachId') @HttpCode(204)
  async removeCoach(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Param('coachId', ParseUUIDPipe) coachId: string): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      await lockSchedule(tx);
      const row = await tx.deleteFrom('team_coaches').where('team_id', '=', id).where('coach_id', '=', coachId).returning('team_id').executeTakeFirst();
      if (!row) return;
      await releaseCoach(tx, coachId, id);
      await audit(tx, me, 'team.coach.remove', `${id} ${coachId}`);
    });
  }

  /** Adds the player, or changes the status of one who is already in the team. */
  @Roles('admin') @Put(':id/players/:playerId') @HttpCode(204)
  async setPlayer(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Param('playerId', ParseUUIDPipe) playerId: string, @Body() { status }: RosterDto): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      const team = await tx.selectFrom('teams').select('archived_at').where('id', '=', id).forShare().executeTakeFirst();
      const player = await tx.selectFrom('players').select('archived_at').where('id', '=', playerId).forShare().executeTakeFirst();
      if (!team || !player) throw new Problem(404, 'notFound');
      if (team.archived_at || player.archived_at) throw new Problem(409, 'archivedRecord');
      await tx.insertInto('team_players').values({ team_id: id, player_id: playerId, status })
        .onConflict((oc) => oc.columns(['team_id', 'player_id']).doUpdateSet({ status })).execute();
      await audit(tx, me, `team.player.${status}`, `${id} ${playerId}`);
    });
  }

  @Roles('admin') @Delete(':id/players/:playerId') @HttpCode(204)
  async removePlayer(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Param('playerId', ParseUUIDPipe) playerId: string): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      const row = await tx.deleteFrom('team_players').where('team_id', '=', id).where('player_id', '=', playerId).returning('team_id').executeTakeFirst();
      if (row) await audit(tx, me, 'team.player.remove', `${id} ${playerId}`);
    });
  }
}
