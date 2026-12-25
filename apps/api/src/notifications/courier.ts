import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { sql } from 'kysely';
import { lockSchedule, snapshots, stateOf } from '../calendar/schedule';
import { CONFIG, Config } from '../config';
import { Db } from '../db';
import { Mail } from '../mail';
import type { Language } from '../messages';
import { factsOf, tell } from './tell';
import { Facts, Kind, put } from './words';

type Channel = 'push' | 'email';
interface Parcel {
  id: string; attempts: number; channel: Channel; push_token: string | null; user_id: string; notification_id: string; error: string | null;
  kind: Kind; data: Facts; expires_at: Date | null; event_id: string | null; email: string; language: Language | null;
  /** They left the academy, or a reminder speaks of a session that was cancelled or changed. */
  pointless: boolean;
  expired: boolean;
  /** The session it names was cancelled or changed again since, and that is told separately. */
  outdated: boolean;
  /** The phone was signed out, or belongs to somebody else now. */
  signedOut: boolean;
  /** This person may open the session. */
  opens: boolean;
}
type Outcome = { status: 'sent' | 'delivered' | 'skipped'; ticket?: string } | { status: 'failed'; error: string; final: boolean };
interface Ticket { status: 'ok' | 'error'; id?: string; message?: string; details?: { error?: string } }
class Refused extends Error {}

/** Waits before each further attempt. A push gives up sooner, because an email then takes over. An email is tried for a day. */
const RETRY_SECONDS: Record<Channel, number[]> = { push: [15, 60], email: [30, 120, 600, 1800, ...Array<number>(23).fill(3600)] };
/** As many as one request to Expo may hold. */
const BATCH = 100;
/** What Apple and Google said about a push is known after a while. */
const RECEIPT_MINUTES = 15;

/**
 * Sends what tell() wrote down, and writes the reminders. Everything it needs is in the database, so a restart loses nothing. A parcel is
 * taken for five minutes; if the process dies between sending and noting that down, it is sent again rather than never.
 */
@Injectable()
export class Courier implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(Courier.name);
  private readonly timers = new Set<NodeJS.Timeout>();
  private readonly working = new Set<Promise<void>>();
  private stopping = false;

  constructor(@Inject(CONFIG) private readonly config: Config, private readonly db: Db, private readonly mail: Mail) {}

  /** Each job has its own rhythm, so a slow mail server delays neither the reminders nor the phones. */
  onApplicationBootstrap(): void {
    if (this.config.courierSeconds) for (const job of [() => this.remind(), () => this.drain('push'), () => this.drain('email'), () => this.readReceipts()]) this.repeat(job);
  }
  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    this.timers.forEach(clearTimeout);
    await Promise.all(this.working);
  }
  private repeat(job: () => Promise<void>): void {
    if (this.stopping) return;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      const round = job().catch((error) => this.log.error(error instanceof Error ? error.stack : String(error))).then(() => { this.working.delete(round); this.repeat(job); });
      this.working.add(round);
    }, this.config.courierSeconds * 1000);
    this.timers.add(timer);
  }

  /** One round of everything, for the tests. */
  async run(): Promise<void> {
    await this.remind();
    // Pushes first: one that fails for good asks for an email.
    await this.drain('push');
    await this.drain('email');
    await this.readReceipts();
  }

  private async drain(channel: Channel): Promise<void> {
    while (!this.stopping) {
      const parcels = await this.take(channel);
      if (parcels.length === 0) return;
      await this.deliver(channel, parcels);
    }
  }

  /**
   * One day before and one hour before. Written as "due and not done", not "exactly now", so a reminder missed during a restart still goes
   * out. The first one is dropped when less than two hours are left: the second is about to follow.
   */
  async remind(): Promise<void> {
    const due = sql<{ id: string; hours: number }>`
      SELECT events.id, h.hours FROM events CROSS JOIN settings CROSS JOIN LATERAL (VALUES (24, 2, remind_day), (1, 0, remind_hour)) AS h(hours, least, wanted)
      WHERE h.wanted AND events.cancelled_at IS NULL
        AND events.starts_at > now() + make_interval(hours => h.least) AND events.starts_at <= now() + make_interval(hours => h.hours)
        AND NOT EXISTS (SELECT 1 FROM event_reminders r WHERE r.event_id = events.id AND r.starts_at = events.starts_at AND r.hours = h.hours)
      ORDER BY events.starts_at, events.id`;
    // Each in a transaction of its own, so nobody who is planning waits for more than one of them.
    for (const { id, hours } of (await due.execute(this.db)).rows) {
      if (this.stopping) return;
      await this.db.transaction().execute(async (tx) => {
        // Nobody moves or cancels a session between reading it here and writing its reminder.
        await lockSchedule(tx);
        if (!(await due.execute(tx)).rows.some((r) => r.id === id && r.hours === hours)) return;
        const event = (await snapshots(tx, this.config.timeZone, [id]))[0]!;
        // Copied inside the database: a Date here would round the moment, and it would never match again.
        await sql`INSERT INTO event_reminders SELECT id, starts_at, ${hours}::int FROM events WHERE id = ${id}`.execute(tx);
        await tell(tx, { kind: 'reminder', eventId: id, facts: factsOf(event), teamIds: [event.teamId], coachIds: [], expires: event.starts_at });
      });
    }
  }

  private async take(channel: Channel): Promise<Parcel[]> {
    const { rows } = await sql<Parcel>`
      WITH taken AS (
        UPDATE deliveries SET attempts = attempts + 1, due_at = now() + interval '5 minutes'
        WHERE id IN (SELECT id FROM deliveries WHERE status = 'waiting' AND channel = ${channel} AND due_at <= now() ORDER BY due_at, id LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
        RETURNING *)
      SELECT taken.id, taken.attempts, taken.channel, taken.push_token, taken.user_id, taken.notification_id, taken.error, n.kind, n.data, n.expires_at, n.event_id, users.email, users.language,
        users.archived_at IS NOT NULL AS pointless,
        coalesce(n.expires_at <= now(), false) AS expired,
        n.kind IN ('reminder', 'changed') AND (events.id IS NULL OR events.cancelled_at IS NOT NULL OR ${stateOf} <> n.data->>'state') AS outdated,
        (taken.channel = 'push' AND NOT EXISTS (SELECT 1 FROM push_devices pd JOIN sessions s ON s.id = pd.session_id WHERE pd.token = taken.push_token AND s.user_id = taken.user_id)) AS "signedOut",
        coalesce(teams.archived_at IS NULL AND (
          EXISTS (SELECT 1 FROM team_coaches tc WHERE tc.team_id = teams.id AND tc.coach_id = users.id)
          OR EXISTS (SELECT 1 FROM team_players tp JOIN players p ON p.id = tp.player_id WHERE tp.team_id = teams.id AND p.archived_at IS NULL
            AND (p.user_id = users.id OR EXISTS (SELECT 1 FROM guardians g WHERE g.player_id = p.id AND g.parent_id = users.id)))), false) AS opens
      FROM taken JOIN notifications n ON n.id = taken.notification_id JOIN users ON users.id = taken.user_id
        LEFT JOIN events ON events.id = n.event_id LEFT JOIN teams ON teams.id = events.team_id
      ORDER BY taken.id`.execute(this.db);
    return rows;
  }

  private async deliver(channel: Channel, parcels: Parcel[]): Promise<void> {
    const useful: Parcel[] = [];
    for (const p of parcels) {
      // One that was tried and never arrived did not become needless: the history has to say that it failed.
      if (p.expired) await this.settle(p, p.error ? { status: 'failed', error: p.error, final: true } : { status: 'skipped' });
      else if (p.pointless || (p.outdated && !this.others(p))) await this.settle(p, { status: 'skipped' });
      else if (p.signedOut) await this.settle(p, { status: 'failed', error: 'signed out', final: true });
      else useful.push(p);
    }
    if (useful.length === 0) return;
    if (channel === 'push') {
      const outcomes = await this.push(useful);
      for (const [i, p] of useful.entries()) await this.settle(p, outcomes[i]!);
    } else {
      const left = [...useful];
      await Promise.all(Array.from({ length: this.config.mailConnections }, async () => {
        for (let p = left.shift(); p; p = left.shift()) await this.settle(p, await this.email(p));
      }));
    }
  }
  /** A change to a series still has to be told when only the first of them moved again. */
  private others = (p: Parcel) => p.kind === 'changed' && 'others' in p.data && p.data.others > 0;

  private async email(p: Parcel): Promise<Outcome> {
    const { academyName, academySlug, appUrl } = this.config;
    const said = (p.language ? [p.language] : (['en', 'ar'] as const)).map((language) => put(p.kind, p.data, language, p.outdated));
    // A message is in the words of whoever wrote it, so there is only one version of it.
    const versions = p.kind === 'message' ? said.slice(0, 1) : said;
    const from = versions[0]!.from;
    const page = p.event_id && p.opens && !p.outdated ? `calendar/${p.event_id}` : 'notifications';
    const text = [...versions.map((v) => v.text), ...(from ? [`${from}, ${academyName}`] : []), `${appUrl}/${page}?academy=${academySlug}`].join('\n\n');
    try {
      await this.mail.send(p.email, `${versions.map((v) => v.title).join(' | ')} | ${academyName}`, text);
      return { status: 'sent' };
    } catch (error) {
      const { responseCode: code, command } = error as { responseCode?: number; command?: string };
      // Only this address was refused for good. A refused sign-in or sender concerns every email, and somebody will repair it.
      return { status: 'failed', error: code ? `smtp ${code}` : 'mail server unreachable', final: command === 'RCPT TO' && code !== undefined && code >= 500 };
    }
  }

  private async push(parcels: Parcel[]): Promise<Outcome[]> {
    const messages = parcels.map((p) => {
      const { title, text } = put(p.kind, p.data, p.language ?? 'en', p.outdated);
      const seconds = p.expires_at && Math.max(1, Math.floor((p.expires_at.getTime() - Date.now()) / 1000));
      return { to: p.push_token, title, body: text.length > 500 ? `${text.slice(0, 499)}…` : text, sound: 'default', priority: 'high', ...(seconds && { ttl: seconds }), data: { eventId: p.opens ? p.event_id : null } };
    });
    try {
      const { data } = await this.expo<{ data: Ticket[] }>('send', messages);
      if (!Array.isArray(data) || data.length !== parcels.length) throw new Error('unexpected answer');
      return data.map((ticket) => (ticket.status === 'ok' ? { status: 'sent', ticket: ticket.id } : this.refused(ticket)));
    } catch (error) {
      // Expo refuses a whole request for one message it does not like, so the others get another chance without it.
      if (error instanceof Refused && parcels.length > 1) {
        const half = Math.ceil(parcels.length / 2);
        return [...await this.push(parcels.slice(0, half)), ...await this.push(parcels.slice(half))];
      }
      if (error instanceof Refused) return [{ status: 'failed', error: error.message, final: true }];
      return parcels.map(() => ({ status: 'failed', error: `push service: ${(error as Error).message}`.slice(0, 200), final: false }));
    }
  }
  private refused(ticket: Ticket): Outcome {
    const error = ticket.details?.error ?? 'refused';
    return { status: 'failed', error, final: error !== 'MessageRateExceeded' };
  }
  private async expo<T>(path: string, body: unknown): Promise<T> {
    const response = await fetch(`${this.config.pushUrl}/${path}`, {
      method: 'POST', signal: AbortSignal.timeout(10_000), body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(this.config.pushToken && { Authorization: `Bearer ${this.config.pushToken}` }) },
    });
    if (response.status === 400 || response.status === 413) throw new Refused(`push service: refused ${response.status}`);
    if (!response.ok) throw new Error(`answered ${response.status}`);
    return response.json() as Promise<T>;
  }

  private async settle(p: Pick<Parcel, 'id' | 'attempts' | 'channel' | 'push_token' | 'user_id' | 'notification_id'>, outcome: Outcome): Promise<void> {
    const wait = RETRY_SECONDS[p.channel][p.attempts - 1];
    if (outcome.status === 'failed' && !outcome.final && wait) {
      await this.db.updateTable('deliveries').set({ due_at: sql<Date>`now() + make_interval(secs => ${wait})`, error: outcome.error }).where('id', '=', p.id).execute();
      return;
    }
    const ticket = outcome.status === 'sent' ? (outcome.ticket ?? null) : null;
    await this.db.transaction().execute(async (tx) => {
      await tx.updateTable('deliveries').set({
        status: outcome.status, ticket, error: outcome.status === 'failed' ? outcome.error : null, settled_at: new Date(),
        due_at: ticket ? sql<Date>`now() + make_interval(mins => ${RECEIPT_MINUTES})` : null,
      }).where('id', '=', p.id).execute();
      if (outcome.status !== 'failed' || p.channel !== 'push') return;
      if (outcome.error === 'DeviceNotRegistered') await tx.deleteFrom('push_devices').where('token', '=', p.push_token!).execute();
      // None of their phones could be reached, so an email takes over.
      await sql`INSERT INTO deliveries (notification_id, user_id, channel) SELECT ${p.notification_id}, ${p.user_id}, 'email'
        WHERE NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.notification_id = ${p.notification_id} AND d.user_id = ${p.user_id} AND d.status <> 'failed')
        ON CONFLICT DO NOTHING`.execute(tx);
    });
  }

  private async readReceipts(): Promise<void> {
    const sent = await this.db.selectFrom('deliveries').select(['id', 'attempts', 'channel', 'push_token', 'user_id', 'notification_id', 'ticket', 'settled_at'])
      .where('status', '=', 'sent').where('due_at', '<=', new Date()).orderBy('due_at').limit(300).execute();
    if (sent.length === 0) return;
    let receipts: Record<string, Ticket>;
    try {
      receipts = (await this.expo<{ data: Record<string, Ticket> }>('getReceipts', { ids: sent.map((d) => d.ticket) })).data ?? {};
    } catch (error) {
      this.log.warn(`Push receipts: ${(error as Error).message}`);
      receipts = {};
    }
    for (const d of sent) {
      const receipt = receipts[d.ticket!];
      if (receipt?.status === 'ok') await this.settle(d, { status: 'delivered' });
      else if (receipt) await this.settle(d, { ...this.refused(receipt), final: true } as Outcome);
      else {
        // Not known yet. Expo forgets receipts after a day, and then "sent" is all that will ever be known.
        const old = Date.now() - d.settled_at!.getTime() > 86_400_000;
        await this.db.updateTable('deliveries').set({ due_at: old ? null : sql<Date>`now() + make_interval(mins => ${RECEIPT_MINUTES})` }).where('id', '=', d.id).execute();
      }
    }
  }
}
