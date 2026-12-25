import { applyDecorators } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { Kysely, RawBuilder, sql, SqlBool, Transaction } from 'kysely';
import type { Caller } from './auth/auth.service';
import type { Schema } from './db';
import { MessageKey, Problem } from './messages';

export const PAGE = 200;

export class ListQuery {
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsIn(['true', 'false']) archived?: string;
}
export class ArchivedDto {
  @IsBoolean() archived!: boolean;
}
/** At least two letters or digits of any script, so not only spaces, dots or invisible characters. */
export const IsName = () => applyDecorators(Matches(/[\p{L}\p{N}].*[\p{L}\p{N}]/su, { message: 'nameShape' }), Length(2, 120, { message: 'nameShape' }));
export const IsEmailAddress = () => applyDecorators(IsEmail({}, { message: 'emailShape' }), MaxLength(254, { message: 'emailShape' }));
export const IsPhone = () => applyDecorators(Matches(/^\+?(?:[ ()-]*\d){6,20}[ ()-]*$/, { message: 'phoneShape' }), MaxLength(40, { message: 'phoneShape' }));
/** Left out, null or empty all mean "not recorded". Anything else is checked. */
export const Unless = () => ValidateIf((_, value) => value !== undefined && value !== null && value !== '');

/** The version the form was opened with. */
export class VersionDto {
  @IsOptional() @IsInt() version?: number;
}
export class AgeRangeDto extends VersionDto {
  @IsName() name!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(99) minAge?: number | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(99) maxAge?: number | null;
}

export function ageRange(body: AgeRangeDto) {
  const min_age = body.minAge ?? null;
  const max_age = body.maxAge ?? null;
  if (min_age !== null && max_age !== null && min_age > max_age) throw new Problem(400, 'ageRange');
  return { min_age, max_age };
}

/** Empty text is stored as "not recorded". */
export const orNull = (text?: string | null) => text?.trim() || null;

export const isArchived = (table: string, wanted?: string): RawBuilder<SqlBool> =>
  wanted === 'true' ? sql`${sql.ref(`${table}.archived_at`)} IS NOT NULL` : sql`${sql.ref(`${table}.archived_at`)} IS NULL`;

/** True when any of the columns contains what was typed. fold() ignores case and Arabic spelling variants. */
export function contains(columns: string[], typed: string): RawBuilder<SqlBool> {
  const like = `%${typed.trim().replace(/[\\%_]/g, '\\$&')}%`;
  return sql`(${sql.join(columns.map((c) => sql`fold(${sql.ref(c)}::text) LIKE fold(${like})`), sql` OR `)})`;
}

/** The same for a phone number, whatever spaces, dashes or digits it was typed with. */
export function containsPhone(column: string, typed: string): RawBuilder<SqlBool> {
  if (!/^[+\d٠-٩۰-۹ ()-]{3,}$/.test(typed.trim())) return sql`false`;
  const digits = (value: RawBuilder<unknown>) => sql`regexp_replace(fold(${value}), '[^0-9]', '', 'g')`;
  return sql`${digits(sql`${sql.ref(column)}::text`)} LIKE '%' || ${digits(sql`${typed}::text`)} || '%'`;
}

/** Refuses when the record moved on after the form was opened. Call it with the row already locked. */
export function sameVersion(row: { version: number }, body: VersionDto): void {
  if (row.version !== body.version) throw new Problem(409, 'changedMeanwhile');
}

export function audit(tx: Transaction<Schema> | Kysely<Schema>, me: Caller, action: string, subject: string) {
  return tx.insertInto('audit_log').values({ actor_id: me.id, action, subject }).execute();
}

/** Turns a constraint of the database into something a person can act on. */
export async function refusing<T>(violations: Partial<Record<'unique' | 'linked' | 'overlap', MessageKey>>, work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const code = (error as { code?: string }).code;
    const key = code === '23505' ? violations.unique : code === '23503' || code === '23001' ? violations.linked : code === '23P01' ? violations.overlap : undefined;
    if (key) throw new Problem(409, key);
    throw error;
  }
}
