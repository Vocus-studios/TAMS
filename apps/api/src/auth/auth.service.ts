/*
 * Session handling adapted from brocoders/nestjs-boilerplate (MIT, see THIRD_PARTY.md):
 * a signed refresh token carries { sessionId, hash } and each refresh swaps the hash.
 * Added for the TAMS requirements: lockout, idle timeout, "remember me", reuse
 * detection, hashed-at-rest tokens and live session checks.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import { createHash, randomBytes } from 'node:crypto';
import { sql, Transaction } from 'kysely';
import { CONFIG, Config } from '../config';
import { Db, Role, Schema } from '../db';
import { Mail } from '../mail';
import { Problem } from '../messages';

export interface Caller {
  id: string;
  role: Role;
  sessionId: string;
}
export interface Tokens {
  accessToken: string;
  refreshToken: string;
}

const ACCESS_TTL_SECONDS = 10 * 60;
const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;
const INVITE_MINUTES = 3 * 24 * 60;
const RESET_MINUTES = 30;

// Idle limit first, then the hard limit counted from sign-in.
export const live = sql<boolean>`
  CASE WHEN sessions.remember
    THEN sessions.last_used_at > now() - interval '30 days' AND sessions.created_at > now() - interval '90 days'
    ELSE sessions.last_used_at > now() - interval '30 minutes' AND sessions.created_at > now() - interval '12 hours'
  END`;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const attemptKey = (identifier: string) => sha256(identifier.toLowerCase());
const attemptKeys = (user: { email: string; username: string | null }) =>
  [user.email, user.username].filter((name) => name !== null).map(attemptKey);
const secret = () => randomBytes(32).toString('base64url');
export const hashPassword = (password: string) => argonHash(password, { memoryCost: 19456, timeCost: 2, parallelism: 1 });

@Injectable()
export class AuthService {
  private readonly log = new Logger(AuthService.name);
  // Checked when no account matches, so both cases take the same time.
  private readonly decoy = hashPassword(secret());
  private readonly issuer: string;

  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly db: Db,
    private readonly jwt: JwtService,
    private readonly mail: Mail,
  ) {
    this.issuer = `tams:${config.academySlug}`;
  }

  async login(identifier: string, password: string, remember: boolean, device: string): Promise<Tokens> {
    const user = await this.db
      .selectFrom('users')
      .select(['id', 'role', 'email', 'username', 'password_hash', 'archived_at'])
      .where((eb) => eb.or([eb('email', '=', identifier), eb('username', '=', identifier)]))
      .executeTakeFirst();

    await this.countAttempt(attemptKey(identifier));

    const matches = await argonVerify(user?.password_hash ?? (await this.decoy), password);
    if (!user?.password_hash || user.archived_at || !matches) {
      throw new Problem(401, 'wrongDetails');
    }

    const hash = secret();
    const session = await this.db.transaction().execute(async (tx) => {
      // Checking a password takes a while. The lock makes sure it is still the password now.
      const current = await tx
        .selectFrom('users')
        .select('id')
        .where('id', '=', user.id)
        .where('password_hash', '=', user.password_hash)
        .where('archived_at', 'is', null)
        .forShare()
        .executeTakeFirst();
      if (!current) throw new Problem(401, 'wrongDetails');
      await tx.deleteFrom('login_attempts').where('key', 'in', attemptKeys(user)).execute();
      return tx
        .insertInto('sessions')
        .values({ user_id: user.id, token_hash: sha256(hash), remember, device })
        .returning(['id', 'generation'])
        .executeTakeFirstOrThrow();
    });
    return this.issue(user.id, user.role, session.id, session.generation, hash);
  }

  /** Counts before checking the password, so parallel guesses cannot slip past the limit. */
  private async countAttempt(key: string): Promise<void> {
    const window = sql`interval '${sql.raw(String(LOCK_MINUTES))} minutes'`;
    const row = await this.db
      .insertInto('login_attempts')
      .values({ key, failures: 1 })
      .onConflict((oc) =>
        oc.column('key').doUpdateSet({
          failures: sql`CASE WHEN login_attempts.last_attempt < now() - ${window} THEN 1 ELSE login_attempts.failures + 1 END`,
          // Frozen while locked, so knocking on a locked account does not extend the lock.
          last_attempt: sql`CASE WHEN login_attempts.failures >= ${MAX_FAILURES} AND login_attempts.last_attempt >= now() - ${window}
            THEN login_attempts.last_attempt ELSE now() END`,
        }),
      )
      .returning(['failures', 'last_attempt'])
      .executeTakeFirstOrThrow();
    if (row.failures > MAX_FAILURES) {
      const minutes = Math.max(1, Math.ceil((row.last_attempt.getTime() + LOCK_MINUTES * 60_000 - Date.now()) / 60_000));
      throw new Problem(429, 'locked', minutes);
    }
  }

  /** Runs on every request, so sign-out, archiving and role changes apply at once. */
  async authenticate(accessToken: string): Promise<Caller> {
    const { sid, gen } = await this.verify<{ sid: string; gen: number }>(accessToken, this.config.accessSecret);
    const row = await this.db
      .selectFrom('sessions')
      .innerJoin('users', 'users.id', 'sessions.user_id')
      .select(['users.id', 'users.role', 'sessions.last_used_at', 'sessions.generation', 'sessions.previous_hash'])
      .where('sessions.id', '=', sid)
      .where('users.archived_at', 'is', null)
      .where(live)
      .executeTakeFirst();
    if (!row) throw this.signedOut();
    if (Date.now() - row.last_used_at.getTime() > 60_000) {
      await this.db.updateTable('sessions').set({ last_used_at: new Date() }).where('id', '=', sid).execute();
    }
    if (row.previous_hash && gen === row.generation) {
      // The newest tokens arrived, so the previous refresh token is no longer needed.
      await this.db.updateTable('sessions').set({ previous_hash: null }).where('id', '=', sid).where('generation', '=', gen).execute();
    }
    return { id: row.id, role: row.role, sessionId: sid };
  }

  async refresh(refreshToken: string): Promise<Tokens> {
    const { sid, hash } = await this.verify<{ sid: string; hash: string }>(refreshToken, this.config.refreshSecret);
    const next = secret();
    const row = await this.db
      .updateTable('sessions')
      .from('users')
      .set({
        token_hash: sha256(next),
        previous_hash: sha256(hash),
        generation: sql`sessions.generation + 1`,
        last_used_at: new Date(),
      })
      .whereRef('users.id', '=', 'sessions.user_id')
      .where('sessions.id', '=', sid)
      .where((eb) => eb.or([eb('sessions.token_hash', '=', sha256(hash)), eb('sessions.previous_hash', '=', sha256(hash))]))
      .where('users.archived_at', 'is', null)
      .where(live)
      .returning(['users.id', 'users.role', 'sessions.generation'])
      .executeTakeFirst();
    if (!row) {
      // Expired, or a token that was already swapped: someone may hold a copy. End the session.
      await this.db.deleteFrom('sessions').where('id', '=', sid).execute();
      throw this.signedOut();
    }
    return this.issue(row.id, row.role, sid, row.generation, next);
  }

  async endSession(userId: string, sessionId: string): Promise<void> {
    await this.db.deleteFrom('sessions').where('id', '=', sessionId).where('user_id', '=', userId).execute();
  }

  listSessions(userId: string) {
    return this.db
      .selectFrom('sessions')
      .select(['id', 'device', 'last_used_at'])
      .where('user_id', '=', userId)
      .where(live)
      .orderBy('last_used_at', 'desc')
      .execute();
  }

  /** Same answer and no waiting on the mail server, whether or not the account exists. */
  async forgotPassword(email: string): Promise<void> {
    const user = await this.db
      .selectFrom('users')
      .select('id')
      .where('email', '=', email)
      .where('archived_at', 'is', null)
      .executeTakeFirst();
    if (user) void this.sendPasswordLink(user.id, 'reset');
  }

  /**
   * Locks the account first and mails the address found under that lock, so a link never goes to an address that was just replaced.
   * Everything that touches an account takes its locks in the order users, password_tokens, sessions.
   */
  async sendPasswordLink(userId: string, kind: 'invite' | 'reset'): Promise<boolean> {
    try {
      const token = secret();
      const minutes = kind === 'invite' ? INVITE_MINUTES : RESET_MINUTES;
      const email = await this.db.transaction().execute(async (tx) => {
        const user = await tx.selectFrom('users').select('email').where('id', '=', userId).where('archived_at', 'is', null).forNoKeyUpdate().executeTakeFirst();
        if (!user) return null;
        await tx.deleteFrom('password_tokens').where('user_id', '=', userId).execute();
        await tx
          .insertInto('password_tokens')
          .values({ token_hash: sha256(token), user_id: userId, expires_at: new Date(Date.now() + minutes * 60_000) })
          .execute();
        return user.email;
      });
      if (!email) return false;
      await this.mail.passwordLink(email, token, kind);
      return true;
    } catch (error) {
      this.log.error(`Could not send ${kind} email: ${(error as Error).message}`);
      return false;
    }
  }

  /**
   * For an administrator correcting somebody's address. Whoever answered at the old one may be a stranger, so their password,
   * links and sessions all end. Returns whether the address changed; the caller then sends a link to the new one.
   */
  async changeEmail(tx: Transaction<Schema>, userId: string, email: string): Promise<boolean> {
    const before = await tx.selectFrom('users').select('email').where('id', '=', userId).forNoKeyUpdate().executeTakeFirstOrThrow();
    const same = before.email.toLowerCase() === email.toLowerCase();
    await tx.updateTable('users').set(same ? { email } : { email, password_hash: null }).where('id', '=', userId).execute();
    if (same) return false;
    await tx.deleteFrom('password_tokens').where('user_id', '=', userId).execute();
    await tx.deleteFrom('sessions').where('user_id', '=', userId).execute();
    return true;
  }

  async setPassword(token: string, password: string): Promise<void> {
    const passwordHash = await hashPassword(password);
    await this.db.transaction().execute(async (tx) => {
      const link = await tx.selectFrom('password_tokens').select('user_id').where('token_hash', '=', sha256(token)).executeTakeFirst();
      const user = link && await tx.selectFrom('users').select(['id', 'email', 'username']).where('id', '=', link.user_id).forNoKeyUpdate().executeTakeFirst();
      // Deleting the row is what makes the link single-use, even for two requests at once.
      const used = user && await tx
        .deleteFrom('password_tokens')
        .where('token_hash', '=', sha256(token))
        .where('expires_at', '>', new Date())
        .returning('user_id')
        .executeTakeFirst();
      if (!used) throw new Problem(422, 'linkExpired');
      await tx.updateTable('users').set({ password_hash: passwordHash }).where('id', '=', user.id).execute();
      await tx.deleteFrom('sessions').where('user_id', '=', user.id).execute();
      await tx.deleteFrom('login_attempts').where('key', 'in', attemptKeys(user)).execute();
      await tx.insertInto('audit_log').values({ actor_id: user.id, action: 'password.set', subject: user.id }).execute();
    });
  }

  private async issue(userId: string, role: Role, sid: string, gen: number, hash: string): Promise<Tokens> {
    const sign = (payload: object, key: string, expiresIn: number) =>
      this.jwt.signAsync(payload, { secret: key, algorithm: 'HS256', issuer: this.issuer, expiresIn });
    const [accessToken, refreshToken] = await Promise.all([
      sign({ sub: userId, role, sid, gen }, this.config.accessSecret, ACCESS_TTL_SECONDS),
      sign({ sid, hash }, this.config.refreshSecret, 90 * 24 * 3600),
    ]);
    return { accessToken, refreshToken };
  }

  private async verify<T extends object>(token: string, key: string): Promise<T> {
    try {
      return await this.jwt.verifyAsync<T>(token, { secret: key, algorithms: ['HS256'], issuer: this.issuer });
    } catch {
      throw this.signedOut();
    }
  }

  private signedOut() {
    return new Problem(401, 'sessionEnded');
  }
}
