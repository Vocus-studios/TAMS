import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { sql } from 'kysely';
import { Me, Roles } from '../auth/auth.guard';
import { Caller } from '../auth/auth.service';
import { ArchivedDto, audit, contains, isArchived, IsName, ListQuery, orNull, PAGE, refusing, sameVersion, VersionDto } from '../common';
import { Db } from '../db';
import { Problem } from '../messages';

class VenueDto extends VersionDto {
  @IsName() name!: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string | null;
}

const fields = ['id', 'name', 'address', 'version', sql<boolean>`archived_at IS NOT NULL`.as('archived')] as const;
const values = (body: VenueDto) => ({ name: body.name.trim(), address: orNull(body.address) });

/** Two pitches that can be used at the same time are two venues. Others see a venue only on an event. */
@Roles('admin') @Controller('v1/venues')
export class VenuesController {
  constructor(private readonly db: Db) {}

  @Get()
  list(@Query() query: ListQuery) {
    let rows = this.db.selectFrom('venues').select(fields).where(isArchived('venues', query.archived));
    if (query.search) rows = rows.where(contains(['name', 'address'], query.search));
    return rows.orderBy('name').limit(PAGE).execute();
  }

  @Get(':id')
  async one(@Param('id', ParseUUIDPipe) id: string) {
    const venue = await this.db.selectFrom('venues').select(fields).where('id', '=', id).executeTakeFirst();
    if (!venue) throw new Problem(404, 'notFound');
    return venue;
  }

  @Post()
  create(@Me() me: Caller, @Body() body: VenueDto) {
    return refusing({ unique: 'venueExists' }, this.db.transaction().execute(async (tx) => {
      const venue = await tx.insertInto('venues').values(values(body)).returning(fields).executeTakeFirstOrThrow();
      await audit(tx, me, 'venue.create', venue.id);
      return venue;
    }));
  }

  @Put(':id')
  update(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: VenueDto) {
    return refusing({ unique: 'venueExists' }, this.db.transaction().execute(async (tx) => {
      const before = await tx.selectFrom('venues').select('version').where('id', '=', id).forUpdate().executeTakeFirst();
      if (!before) throw new Problem(404, 'notFound');
      sameVersion(before, body);
      const venue = await tx.updateTable('venues').set({ ...values(body), version: before.version + 1 }).where('id', '=', id).returning(fields).executeTakeFirstOrThrow();
      await audit(tx, me, 'venue.update', id);
      return venue;
    }));
  }

  /** Events already booked there stay. No new one can choose it. */
  @Put(':id/archived') @HttpCode(204)
  async archive(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() { archived }: ArchivedDto): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      const row = await tx.updateTable('venues').set({ archived_at: archived ? new Date() : null }).where('id', '=', id).returning('id').executeTakeFirst();
      if (!row) throw new Problem(404, 'notFound');
      await audit(tx, me, archived ? 'venue.archive' : 'venue.restore', id);
    });
  }
}
