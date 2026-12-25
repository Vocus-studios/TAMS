import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { sql, Transaction } from 'kysely';
import { Me, Public, Roles } from '../auth/auth.guard';
import { AuthService, Caller } from '../auth/auth.service';
import { lockSchedule, releaseCoach } from '../calendar/schedule';
import { ArchivedDto, audit, contains, containsPhone, isArchived, IsEmailAddress, IsName, IsPhone, ListQuery, orNull, PAGE, refusing, sameVersion, Unless, VersionDto } from '../common';
import { CONFIG, Config } from '../config';
import { Db, Role, ROLES, Schema } from '../db';
import { Problem } from '../messages';

class PersonDto extends VersionDto {
  @IsName() fullName!: string;
  @IsEmailAddress() email!: string;
  @Unless() @IsPhone() phone?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) qualifications?: string | null;
}
class CreatePersonDto extends PersonDto {
  @IsOptional() @Matches(/^[a-z0-9._-]{3,30}$/i, { message: 'usernameShape' }) username?: string;
  // Player accounts are made from a player's profile, so one never exists without the other.
  @IsIn(['admin', 'coach', 'parent']) role!: Role;
}
class ListPeopleQuery extends ListQuery {
  @IsOptional() @IsIn(ROLES) role?: Role;
  @IsOptional() @IsUUID() teamId?: string;
  @IsOptional() @IsUUID() sportId?: string;
}

const own = ['id', 'full_name as fullName', 'email', 'username', 'role'] as const;
const fields = [...own, 'phone', 'qualifications', sql<boolean>`archived_at IS NOT NULL`.as('archived')] as const;
/** What a coach teaches, through the active teams they lead. Null for everyone else. */
const taught = (column: 'sports.name' | 'teams.name') => sql<string | null>`(SELECT string_agg(DISTINCT ${sql.ref(column)}, ', ') FROM team_coaches tc
  JOIN teams ON teams.id = tc.team_id JOIN sports ON sports.id = teams.sport_id WHERE tc.coach_id = users.id AND teams.archived_at IS NULL)`;
const values = (body: PersonDto) => ({ full_name: body.fullName.trim(), phone: orNull(body.phone), qualifications: orNull(body.qualifications) });

@Controller('v1')
export class UsersController {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly db: Db,
    private readonly auth: AuthService,
  ) {}

  @Public() @Get('academy')
  academy() {
    return { slug: this.config.academySlug, name: this.config.academyName };
  }

  @Get('me')
  async me(@Me() me: Caller) {
    const user = await this.db.selectFrom('users').select([...own, 'language']).where('id', '=', me.id).executeTakeFirstOrThrow();
    return { ...user, academy: this.academy() };
  }

  @Roles('admin') @Get('users')
  list(@Query() query: ListPeopleQuery) {
    let rows = this.db.selectFrom('users').select([...fields, taught('sports.name').as('sports'), taught('teams.name').as('teams')]).where(isArchived('users', query.archived));
    if (query.role) rows = rows.where('role', '=', query.role);
    if (query.teamId) rows = rows.where(sql<boolean>`EXISTS (SELECT 1 FROM team_coaches tc WHERE tc.coach_id = users.id AND tc.team_id = ${query.teamId})`);
    if (query.sportId) rows = rows.where(sql<boolean>`EXISTS (SELECT 1 FROM team_coaches tc JOIN teams t ON t.id = tc.team_id WHERE tc.coach_id = users.id AND t.sport_id = ${query.sportId} AND t.archived_at IS NULL)`);
    if (query.search) {
      const typed = query.search;
      rows = rows.where((eb) => eb.or([contains(['full_name', 'email', 'phone', 'qualifications'], typed), containsPhone('phone', typed)]));
    }
    return rows.orderBy('full_name').orderBy('id').limit(PAGE).execute();
  }

  @Roles('admin') @Get('users/:id')
  async one(@Param('id', ParseUUIDPipe) id: string) {
    const user = await this.db.selectFrom('users').select([...fields, 'version', sql<boolean>`password_hash IS NOT NULL`.as('activated')]).where('id', '=', id).executeTakeFirst();
    if (!user) throw new Problem(404, 'notFound');
    const [teams, children] = await Promise.all([
      this.db.selectFrom('team_coaches').innerJoin('teams', 'teams.id', 'team_coaches.team_id').innerJoin('sports', 'sports.id', 'teams.sport_id')
        .select(['teams.id', 'teams.name', 'sports.name as sport', sql<number>`(SELECT count(*)::int FROM team_players tp JOIN players p ON p.id = tp.player_id WHERE tp.team_id = teams.id AND p.archived_at IS NULL)`.as('players')])
        .where('coach_id', '=', id).where('teams.archived_at', 'is', null).orderBy('teams.name').execute(),
      this.db.selectFrom('guardians').innerJoin('players', 'players.id', 'guardians.player_id').select(['players.id', 'players.full_name as fullName'])
        .where('parent_id', '=', id).where('players.archived_at', 'is', null).orderBy('players.full_name').execute(),
    ]);
    return { ...user, teams, children };
  }

  /** The person picks their own password from an emailed link; the admin never sees one. */
  @Roles('admin') @Post('users')
  async create(@Me() me: Caller, @Body() body: CreatePersonDto) {
    const user = await this.db.transaction().execute(async (tx) => {
      const created = await tx.insertInto('users').values({ ...values(body), email: body.email, username: body.username ?? null, role: body.role })
        .onConflict((oc) => oc.doNothing()).returning(own).executeTakeFirst();
      if (!created) throw new Problem(409, 'accountExists');
      await audit(tx, me, 'user.create', created.id);
      return created;
    });
    return { ...user, invited: await this.auth.sendPasswordLink(user.id, 'invite') };
  }

  @Roles('admin') @Put('users/:id')
  async update(@Me() me: Caller, @Param('id', ParseUUIDPipe) typedId: string, @Body() body: PersonDto) {
    const id = typedId.toLowerCase();
    const invite = await refusing({ unique: 'accountExists' }, this.db.transaction().execute(async (tx) => {
      const admins = await this.lockAdmins(tx);
      const before = await tx.selectFrom('users').select('version').where('id', '=', id).where('role', '!=', 'player').forNoKeyUpdate().executeTakeFirst();
      if (!before) throw new Problem(404, 'notFound');
      sameVersion(before, body);
      await tx.updateTable('users').set({ ...values(body), version: before.version + 1 }).where('id', '=', id).execute();
      await audit(tx, me, 'user.update', id);
      if (id === me.id) {
        // They are signed in, so the account is theirs: a new address for it signs nobody out.
        await tx.updateTable('users').set({ email: body.email }).where('id', '=', id).execute();
        await tx.deleteFrom('password_tokens').where('user_id', '=', id).execute();
        return false;
      }
      const changed = await this.auth.changeEmail(tx, id, body.email);
      if (changed) this.someoneRemains(admins, id);
      return changed;
    }));
    return { id, invited: invite ? await this.auth.sendPasswordLink(id, 'invite') : null };
  }

  @Roles('admin') @Put('users/:id/archived') @HttpCode(204)
  async archive(@Me() me: Caller, @Param('id', ParseUUIDPipe) typedId: string, @Body() { archived }: ArchivedDto): Promise<void> {
    const id = typedId.toLowerCase();
    if (id === me.id) throw new Problem(409, 'notYourself');
    await this.db.transaction().execute(async (tx) => {
      await lockSchedule(tx);
      if (archived) this.someoneRemains(await this.lockAdmins(tx), id);
      const user = await tx.updateTable('users').set({ archived_at: archived ? new Date() : null })
        .where('id', '=', id).where('role', '!=', 'player').returning('id').executeTakeFirst();
      if (!user) throw new Problem(404, 'notFound');
      if (archived) {
        await releaseCoach(tx, id);
        await tx.deleteFrom('password_tokens').where('user_id', '=', id).execute();
        await tx.deleteFrom('sessions').where('user_id', '=', id).execute();
      }
      await audit(tx, me, archived ? 'user.archive' : 'user.restore', id);
    });
  }

  @Roles('admin') @Post('users/:id/invite') @HttpCode(200)
  async invite(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    const user = await this.db.selectFrom('users').select('password_hash').where('id', '=', id).where('archived_at', 'is', null).executeTakeFirst();
    if (!user) throw new Problem(404, 'notFound');
    if (user.password_hash) throw new Problem(409, 'alreadyActive');
    await audit(this.db, me, 'user.invite', id);
    return { invited: await this.auth.sendPasswordLink(id, 'invite') };
  }

  /**
   * The administrators who can sign in. Locked, so two of them cannot shut each other out at the same moment. People are always locked
   * with NO KEY: whatever writes their id elsewhere (a booking, the audit log) then never has to wait, and so never deadlocks with this.
   */
  private lockAdmins(tx: Transaction<Schema>) {
    return tx.selectFrom('users').select('id').where('role', '=', 'admin').where('archived_at', 'is', null).where('password_hash', 'is not', null)
      .orderBy('id').forNoKeyUpdate().execute();
  }
  private someoneRemains(admins: { id: string }[], without: string): void {
    if (!admins.some((a) => a.id !== without)) throw new Problem(409, 'lastAdmin');
  }
}
