import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { sql } from 'kysely';
import { Me, Roles } from '../auth/auth.guard';
import { Caller } from '../auth/auth.service';
import { AgeRangeDto, ageRange, ArchivedDto, audit, contains, isArchived, ListQuery, orNull, PAGE, refusing, sameVersion } from '../common';
import { Db } from '../db';
import { Problem } from '../messages';

class SportDto extends AgeRangeDto {
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
}

const fields = ['id', 'name', 'description', 'min_age as minAge', 'max_age as maxAge', 'version', sql<boolean>`archived_at IS NOT NULL`.as('archived')] as const;
const values = (body: SportDto) => ({ name: body.name.trim(), description: orNull(body.description), ...ageRange(body) });

@Controller('v1/sports')
export class SportsController {
  constructor(private readonly db: Db) {}

  /** Everyone may see what the academy offers. Only administrators see archived sports. */
  @Get()
  list(@Me() me: Caller, @Query() query: ListQuery) {
    let rows = this.db.selectFrom('sports').select(fields).where(isArchived('sports', me.role === 'admin' ? query.archived : 'false'));
    if (query.search) rows = rows.where(contains(['name'], query.search));
    return rows.orderBy('name').limit(PAGE).execute();
  }

  @Roles('admin') @Get(':id')
  async one(@Param('id', ParseUUIDPipe) id: string) {
    const sport = await this.db.selectFrom('sports').select(fields).where('id', '=', id).executeTakeFirst();
    if (!sport) throw new Problem(404, 'notFound');
    return sport;
  }

  @Roles('admin') @Post()
  create(@Me() me: Caller, @Body() body: SportDto) {
    return refusing({ unique: 'sportExists' }, this.db.transaction().execute(async (tx) => {
      const sport = await tx.insertInto('sports').values(values(body)).returning(fields).executeTakeFirstOrThrow();
      await audit(tx, me, 'sport.create', sport.id);
      return sport;
    }));
  }

  @Roles('admin') @Put(':id')
  update(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: SportDto) {
    return refusing({ unique: 'sportExists' }, this.db.transaction().execute(async (tx) => {
      const before = await tx.selectFrom('sports').select('version').where('id', '=', id).forUpdate().executeTakeFirst();
      if (!before) throw new Problem(404, 'notFound');
      sameVersion(before, body);
      const sport = await tx.updateTable('sports').set({ ...values(body), version: before.version + 1 }).where('id', '=', id).returning(fields).executeTakeFirstOrThrow();
      await audit(tx, me, 'sport.update', id);
      return sport;
    }));
  }

  @Roles('admin') @Put(':id/archived') @HttpCode(204)
  async archive(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() { archived }: ArchivedDto): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      const row = await tx.updateTable('sports').set({ archived_at: archived ? new Date() : null }).where('id', '=', id).returning('id').executeTakeFirst();
      if (!row) throw new Problem(404, 'notFound');
      await audit(tx, me, archived ? 'sport.archive' : 'sport.restore', id);
    });
  }

  /** The foreign keys refuse this while a team or an enrolment points at the sport, whatever else happens at the same moment. */
  @Roles('admin') @Delete(':id') @HttpCode(204)
  remove(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return refusing({ linked: 'sportInUse' }, this.db.transaction().execute(async (tx) => {
      const row = await tx.deleteFrom('sports').where('id', '=', id).returning('id').executeTakeFirst();
      if (!row) throw new Problem(404, 'notFound');
      await audit(tx, me, 'sport.delete', id);
    }));
  }
}
