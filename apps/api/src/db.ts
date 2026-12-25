import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ColumnType, Generated, Kysely, PostgresDialect } from 'kysely';
import { Pool, types } from 'pg';
import type { Facts, Kind } from './notifications/words';

// A birthday is a day, not a moment. As a Date it would move with the server's time zone.
types.setTypeParser(types.builtins.DATE, (day) => day);

export type Role = 'admin' | 'coach' | 'parent' | 'player';
export const ROLES: Role[] = ['admin', 'coach', 'parent', 'player'];

export const PLAYER_STATUSES = ['active', 'injured'] as const;
export type PlayerStatus = (typeof PLAYER_STATUSES)[number];
export const EXPERIENCES = ['none', 'some', 'competitive'] as const;
export type Experience = (typeof EXPERIENCES)[number];

export const EVENT_TYPES = ['training', 'fitness', 'tactics', 'trial'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const ATTENDANCE = ['present', 'late', 'excused', 'absent'] as const;
export type Attendance = (typeof ATTENDANCE)[number];

type Stamp = ColumnType<Date, Date | undefined, Date>;

export interface Schema {
  users: {
    id: Generated<string>;
    email: string;
    username: string | null;
    full_name: string;
    role: Role;
    password_hash: string | null;
    phone: string | null;
    qualifications: string | null;
    language: 'en' | 'ar' | null;
    version: Generated<number>;
    archived_at: Date | null;
    created_at: Stamp;
  };
  sessions: {
    id: Generated<string>;
    user_id: string;
    token_hash: string;
    previous_hash: Generated<string | null>;
    generation: Generated<number>;
    remember: boolean;
    device: string;
    created_at: Stamp;
    last_used_at: Stamp;
  };
  login_attempts: { key: string; failures: number; last_attempt: Stamp };
  password_tokens: { token_hash: string; user_id: string; expires_at: Date };
  sports: { id: Generated<string>; name: string; description: string | null; min_age: number | null; max_age: number | null; archived_at: Date | null; version: Generated<number> };
  teams: { id: Generated<string>; sport_id: string; name: string; min_age: number | null; max_age: number | null; archived_at: Date | null; version: Generated<number> };
  players: {
    id: Generated<string>;
    user_id: string | null;
    full_name: string;
    date_of_birth: string;
    phone: string | null;
    email: string | null;
    medical_notes: string | null;
    version: Generated<number>;
    archived_at: Date | null;
    created_at: Stamp;
  };
  team_coaches: { team_id: string; coach_id: string };
  team_players: { team_id: string; player_id: string; status: Generated<PlayerStatus> };
  guardians: { player_id: string; parent_id: string };
  enrolments: {
    player_id: string;
    sport_id: string;
    experience: Experience;
    emergency_name: string;
    emergency_phone: string;
    notes: string | null;
    version: Generated<number>;
    created_at: Stamp;
  };
  venues: { id: Generated<string>; name: string; address: string | null; archived_at: Date | null; version: Generated<number> };
  events: {
    id: Generated<string>;
    type: EventType;
    team_id: string;
    coach_id: string | null;
    venue_id: string;
    starts_at: Date;
    ends_at: Date;
    series_id: string | null;
    cancelled_at: Date | null;
    attendance_locked_at: Date | null;
    attendance_locked_by: string | null;
    version: Generated<number>;
    created_at: Stamp;
  };
  attendance: { event_id: string; player_id: string; status: Attendance; recorded_by: string | null; recorded_at: Stamp };
  settings: { only_one: Generated<boolean>; remind_day: Generated<boolean>; remind_hour: Generated<boolean> };
  notifications: {
    id: Generated<string>;
    kind: Kind;
    event_id: string | null;
    data: ColumnType<Facts, string, never>;
    sent_by: string | null;
    expires_at: Date | null;
    created_at: Stamp;
  };
  notification_teams: { notification_id: string; team_id: string };
  notification_people: { notification_id: string; user_id: string; read_at: Date | null };
  push_devices: { token: string; session_id: string };
  deliveries: {
    id: Generated<string>;
    notification_id: string;
    user_id: string;
    channel: 'push' | 'email';
    push_token: string | null;
    status: Generated<'waiting' | 'sent' | 'delivered' | 'failed' | 'skipped'>;
    attempts: Generated<number>;
    due_at: Date | null;
    ticket: string | null;
    error: string | null;
    settled_at: Date | null;
  };
  event_reminders: { event_id: string; starts_at: Date; hours: number };
  audit_log: {
    id: Generated<string>;
    at: Stamp;
    actor_id: string | null;
    action: string;
    subject: string | null;
  };
}

/** One database per academy: this process never holds another academy's credentials. */
export class Db extends Kysely<Schema> {
  constructor(readonly pool: Pool) {
    super({ dialect: new PostgresDialect({ pool }) });
  }

  /** Called by Nest last, after the courier stopped and open requests ended. Kysely's own destroy() skips a pool it has not queried yet. */
  onApplicationShutdown(): Promise<void> {
    return this.pool.end();
  }
}

export async function migrate(pool: Pool): Promise<void> {
  const dir = join(__dirname, '..', 'migrations');
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock(727001)');
    await client.query('CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, at timestamptz DEFAULT now())');
    const done = new Set((await client.query('SELECT name FROM migrations')).rows.map((r) => r.name));
    for (const file of files.filter((f) => !done.has(f))) {
      await client.query('BEGIN');
      try {
        await client.query(await readFile(join(dir, file), 'utf8'));
        await client.query('INSERT INTO migrations(name) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${(error as Error).message}`);
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock(727001)').catch(() => undefined);
    client.release();
  }
}
