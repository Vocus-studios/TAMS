import { RawBuilder, sql, SqlBool } from 'kysely';
import type { Caller } from './auth/auth.service';

/**
 * Who may see what. Every query on players or teams adds one of these to its WHERE, so a record that is
 * not yours looks exactly like one that does not exist.
 */
export function maySeePlayer(me: Caller): RawBuilder<SqlBool> {
  switch (me.role) {
    case 'admin':
      return sql`true`;
    case 'coach':
      return sql`players.archived_at IS NULL AND EXISTS (
        SELECT 1 FROM team_players tp JOIN teams t ON t.id = tp.team_id JOIN team_coaches tc ON tc.team_id = t.id
        WHERE tp.player_id = players.id AND tc.coach_id = ${me.id} AND t.archived_at IS NULL)`;
    case 'parent':
      return sql`players.archived_at IS NULL AND EXISTS (
        SELECT 1 FROM guardians g WHERE g.player_id = players.id AND g.parent_id = ${me.id})`;
    case 'player':
      return sql`players.archived_at IS NULL AND players.user_id = ${me.id}`;
  }
}

export function maySeeTeam(me: Caller): RawBuilder<SqlBool> {
  switch (me.role) {
    case 'admin':
      return sql`true`;
    case 'coach':
      return sql`teams.archived_at IS NULL AND EXISTS (
        SELECT 1 FROM team_coaches tc WHERE tc.team_id = teams.id AND tc.coach_id = ${me.id})`;
    default:
      // A family sees a team through its own player.
      return sql`teams.archived_at IS NULL AND EXISTS (
        SELECT 1 FROM team_players tp JOIN players ON players.id = tp.player_id
        WHERE tp.team_id = teams.id AND ${maySeePlayer(me)})`;
  }
}
