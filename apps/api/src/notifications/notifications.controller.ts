import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsOptional, IsUUID, Length, Matches, MaxLength } from 'class-validator';
import { sql, Transaction } from 'kysely';
import { maySeeTeam } from '../access';
import { Me, Roles } from '../auth/auth.guard';
import { Caller } from '../auth/auth.service';
import { audit } from '../common';
import { Db, Schema } from '../db';
import { Language, languageOf, Problem } from '../messages';
import { audience, tell } from './tell';
import { put } from './words';

const PAGE = 50;

class PageQuery {
  /** The last notification of the page before. */
  @IsOptional() @IsUUID() before?: string;
}
class TeamsDto {
  @IsArray({ message: 'messageTeams' }) @ArrayMinSize(1, { message: 'messageTeams' }) @ArrayMaxSize(200) @IsUUID(undefined, { each: true }) teamIds!: string[];
}
class MessageDto extends TeamsDto {
  /** Made by the form, so a second press after a lost answer does not send it twice. */
  @IsUUID() id!: string;
  // One line, because it is the subject of an email.
  @Matches(/^[^\r\n]*[\p{L}\p{N}][^\r\n]*$/u, { message: 'messageTitle' }) @Length(2, 80, { message: 'messageTitle' }) title!: string;
  @Matches(/\S/, { message: 'messageText' }) @MaxLength(1000, { message: 'messageText' }) text!: string;
}
class ReadDto {
  /** Those that were on the screen, and no others. */
  @IsArray() @ArrayMaxSize(200) @IsUUID(undefined, { each: true }) ids!: string[];
}
class LanguageDto {
  @IsIn(['en', 'ar']) language!: Language;
}
class PushDto {
  @Matches(/^Expo(nent)?PushToken\[[\w-]{1,100}\]$/) token!: string;
}
class SettingsDto {
  @IsBoolean() remindDay!: boolean;
  @IsBoolean() remindHour!: boolean;
}

const older = (before?: string) => (before ? sql<boolean>`(notifications.created_at, notifications.id) < (SELECT b.created_at, b.id FROM notifications b WHERE b.id = ${before})` : sql<boolean>`true`);

@Controller('v1')
export class NotificationsController {
  constructor(private readonly db: Db) {}

  @Get('me/notifications')
  async mine(@Me() me: Caller, @Query() { before }: PageQuery, @Headers('accept-language') language?: string) {
    const rows = await this.db.selectFrom('notification_people').innerJoin('notifications', 'notifications.id', 'notification_people.notification_id')
      .select(['notifications.id', 'notifications.kind', 'notifications.data', 'notifications.created_at as at', sql<boolean>`notification_people.read_at IS NOT NULL`.as('read'),
        // A link only where it leads somewhere: the session may belong to another team by now.
        sql<string | null>`(SELECT events.id FROM events JOIN teams ON teams.id = events.team_id WHERE events.id = notifications.event_id AND ${maySeeTeam(me)})`.as('eventId')])
      .where('notification_people.user_id', '=', me.id).where(older(before))
      .orderBy('notifications.created_at', 'desc').orderBy('notifications.id', 'desc').limit(PAGE + 1).execute();
    return { items: rows.slice(0, PAGE).map(({ data, ...row }) => ({ ...row, ...put(row.kind, data, languageOf(language)) })), more: rows.length > PAGE };
  }

  @Get('me/notifications/unread')
  async unread(@Me() me: Caller) {
    return this.db.selectFrom('notification_people').select(sql<number>`count(*)::int`.as('unread')).where('user_id', '=', me.id).where('read_at', 'is', null).executeTakeFirstOrThrow();
  }

  @Put('me/notifications/read') @HttpCode(204)
  async read(@Me() me: Caller, @Body() { ids }: ReadDto): Promise<void> {
    if (ids.length === 0) return;
    await this.db.updateTable('notification_people').set({ read_at: new Date() }).where('user_id', '=', me.id).where('notification_id', 'in', ids).where('read_at', 'is', null).execute();
  }

  /** Emails and pushes are written in it. */
  @Put('me/language') @HttpCode(204)
  async language(@Me() me: Caller, @Body() { language }: LanguageDto): Promise<void> {
    await this.db.updateTable('users').set({ language }).where('id', '=', me.id).execute();
  }

  /** Whoever signed in on this phone last gets its pushes. */
  @Put('me/push') @HttpCode(204)
  async push(@Me() me: Caller, @Body() { token }: PushDto): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      await sql`SELECT pg_advisory_xact_lock(727005)`.execute(tx);
      // The sign-in first, in the order in which signing out takes them.
      const session = await tx.selectFrom('sessions').select('id').where('id', '=', me.sessionId).forKeyShare().executeTakeFirst();
      if (!session) throw new Problem(401, 'sessionEnded');
      await tx.deleteFrom('push_devices').where((eb) => eb.or([eb('token', '=', token), eb('session_id', '=', me.sessionId)])).execute();
      await tx.insertInto('push_devices').values({ token, session_id: me.sessionId }).execute();
    });
  }

  /** How many people a message would reach, to be seen before it is sent. */
  @Roles('admin', 'coach') @Post('notifications/audience') @HttpCode(200)
  async reach(@Me() me: Caller, @Body() { teamIds }: TeamsDto) {
    return { people: (await audience(this.db, { teamIds: await this.teams(this.db, me, teamIds), coachIds: 'all', except: me.id })).length };
  }

  @Roles('admin', 'coach') @Post('notifications')
  send(@Me() me: Caller, @Body() body: MessageDto) {
    return this.db.transaction().execute(async (tx) => {
      const id = body.id.toLowerCase();
      await sql`SELECT pg_advisory_xact_lock(727006, hashtext(${id}))`.execute(tx);
      const before = await tx.selectFrom('notifications').select('sent_by').where('id', '=', id).executeTakeFirst();
      if (before && before.sent_by !== me.id) throw new Problem(409, 'invalid');
      if (before) return { id };
      const teamIds = await this.teams(tx, me, body.teamIds);
      const { full_name } = await tx.selectFrom('users').select('full_name').where('id', '=', me.id).executeTakeFirstOrThrow();
      const people = await tell(tx, { id, kind: 'message', facts: { title: body.title.trim(), text: body.text.trim(), from: full_name }, teamIds, coachIds: 'all', by: me.id, except: me.id });
      if (!people) throw new Problem(409, 'nobodyToTell');
      await audit(tx, me, 'notification.send', id);
      return { id };
    });
  }

  /** Everything that was sent. A coach sees their own messages and whatever went to their teams. */
  @Roles('admin', 'coach') @Get('notifications')
  async history(@Me() me: Caller, @Query() { before }: PageQuery, @Headers('accept-language') language?: string) {
    const rows = await this.sent(me).where(older(before)).orderBy('notifications.created_at', 'desc').orderBy('notifications.id', 'desc').limit(PAGE + 1).execute();
    const counts = await this.counts(rows.slice(0, PAGE).map((r) => r.id));
    return { items: rows.slice(0, PAGE).map(({ data, ...row }) => ({ ...row, ...put(row.kind, data, languageOf(language)), ...counts(row.id) })), more: rows.length > PAGE };
  }

  @Roles('admin', 'coach') @Get('notifications/:id')
  async one(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Headers('accept-language') language?: string) {
    const found = await this.sent(me).where('notifications.id', '=', id).executeTakeFirst();
    if (!found) throw new Problem(404, 'notFound');
    const { data, ...row } = found;
    // Who exactly got it is for administrators: a message can reach families of teams this coach does not have.
    const recipients = me.role !== 'admin' ? [] : await this.db.selectFrom('notification_people').innerJoin('users', 'users.id', 'notification_people.user_id')
      .select(['users.id', 'users.full_name as fullName', 'users.role', sql<boolean>`notification_people.read_at IS NOT NULL`.as('read'),
        sql<{ channel: 'push' | 'email'; status: string }[]>`(SELECT coalesce(json_agg(json_build_object('channel', d.channel, 'status', d.status) ORDER BY d.id), '[]')
          FROM deliveries d WHERE d.notification_id = notification_people.notification_id AND d.user_id = notification_people.user_id)`.as('deliveries')])
      .where('notification_people.notification_id', '=', id).orderBy('users.full_name').orderBy('users.id').execute();
    return { ...row, ...put(row.kind, data, languageOf(language)), ...(await this.counts([id]))(id), recipients };
  }

  @Roles('admin') @Get('settings/notifications')
  settings() {
    return this.db.selectFrom('settings').select(['remind_day as remindDay', 'remind_hour as remindHour']).executeTakeFirstOrThrow();
  }
  @Roles('admin') @Put('settings/notifications') @HttpCode(204)
  async change(@Me() me: Caller, @Body() body: SettingsDto): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      await tx.updateTable('settings').set({ remind_day: body.remindDay, remind_hour: body.remindHour }).execute();
      await audit(tx, me, 'settings.notifications', `day ${body.remindDay} hour ${body.remindHour}`);
    });
  }

  /** Only teams this person may write to: all of an administrator's, and a coach's own. */
  private async teams(db: Db | Transaction<Schema>, me: Caller, wanted: string[]): Promise<string[]> {
    const ids = [...new Set(wanted.map((id) => id.toLowerCase()))];
    const found = await db.selectFrom('teams').select('id').where('id', 'in', ids).where('archived_at', 'is', null).where(maySeeTeam(me)).execute();
    if (found.length !== ids.length) throw new Problem(404, 'notFound');
    return ids;
  }

  /** How many people each of these was for, and how far it got. In one go, because counting per notification takes seconds in a large academy. */
  private async counts(ids: string[]) {
    const { rows } = ids.length === 0 ? { rows: [] } : await sql<{ id: string; people: number; read: number; reached: number; waiting: number; failed: number }>`
      WITH person AS (SELECT notification_id, user_id, bool_or(status IN ('sent', 'delivered')) AS reached, bool_or(status = 'waiting') AS waiting, bool_and(status = 'failed') AS failed
        FROM deliveries WHERE notification_id = ANY(${ids}::uuid[]) GROUP BY notification_id, user_id)
      SELECT p.notification_id AS id, count(*)::int AS people, count(p.read_at)::int AS read, (count(*) FILTER (WHERE reached))::int AS reached,
        (count(*) FILTER (WHERE waiting AND NOT reached))::int AS waiting, (count(*) FILTER (WHERE failed))::int AS failed
      FROM notification_people p LEFT JOIN person ON person.notification_id = p.notification_id AND person.user_id = p.user_id
      WHERE p.notification_id = ANY(${ids}::uuid[]) GROUP BY p.notification_id`.execute(this.db);
    const found = new Map(rows.map(({ id, ...count }) => [id, count]));
    return (id: string) => found.get(id.toLowerCase()) ?? { people: 0, read: 0, reached: 0, waiting: 0, failed: 0 };
  }

  private sent(me: Caller) {
    const rows = this.db.selectFrom('notifications').leftJoin('users', 'users.id', 'notifications.sent_by')
      .select(['notifications.id', 'notifications.kind', 'notifications.data', 'notifications.created_at as at', 'users.full_name as by',
        sql<string[]>`(SELECT coalesce(array_agg(teams.name ORDER BY teams.name), '{}') FROM notification_teams nt JOIN teams ON teams.id = nt.team_id
          WHERE nt.notification_id = notifications.id AND ${maySeeTeam(me)})`.as('teams')]);
    if (me.role === 'admin') return rows;
    return rows.where((eb) => eb.or([eb('notifications.sent_by', '=', me.id),
      sql<boolean>`EXISTS (SELECT 1 FROM notification_teams nt JOIN teams ON teams.id = nt.team_id WHERE nt.notification_id = notifications.id AND ${maySeeTeam(me)})`]));
  }
}
