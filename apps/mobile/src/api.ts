import { language, t } from './i18n';
import { storage } from './storage';

export type Role = 'admin' | 'coach' | 'parent' | 'player';
export interface User { id: string; fullName: string; email: string; username: string | null; role: Role }
export interface Profile extends User { language: 'en' | 'ar' | null; academy: { slug: string; name: string } }
export interface Device { id: string; device: string; lastUsedAt: string; current: boolean }

export interface Person extends User { phone: string | null; qualifications: string | null; archived: boolean }
/** Of a coach: what they teach. */
export interface PersonRow extends Person { sports: string | null; teams: string | null }
export interface PersonPage extends Person { version: number; activated: boolean; teams: { id: string; name: string; sport: string; players: number }[]; children: { id: string; fullName: string }[] }
/** Forms send back the version they were opened with, so a save never erases a newer change. */
export interface PersonForm { version?: number; fullName: string; email: string; phone: string; qualifications: string }
export interface Sport { id: string; name: string; description: string | null; minAge: number | null; maxAge: number | null; archived: boolean; version: number }
export type SportForm = Omit<Sport, 'id' | 'archived' | 'description' | 'version'> & { description: string; version?: number };
export interface Team { id: string; name: string; minAge: number | null; maxAge: number | null; sportId: string; sport: string; archived: boolean; version: number }
export type TeamForm = Pick<Team, 'name' | 'minAge' | 'maxAge' | 'sportId'> & { version?: number };
export type Status = 'active' | 'injured';
/** Contacts, birthdays and injuries are only sent to staff. */
export interface TeamPage extends Team {
  coaches: { id: string; fullName: string; email?: string; phone?: string | null }[];
  players: { id: string; fullName: string; dateOfBirth?: string; status?: Status }[];
}
export interface PlayerRow { id: string; fullName: string; dateOfBirth: string; teams: string | null; coaches: string | null; attendance: Attended }
/** Sessions with a final attendance list. */
export interface Attended { attended: number; held: number }
export type Experience = 'none' | 'some' | 'competitive';
export interface EnrolmentForm { version?: number; experience: Experience; emergencyName: string; emergencyPhone: string; notes: string | null }
export interface Enrolment extends EnrolmentForm { sportId: string; sport: string }
export interface PlayerForm { version?: number; differentPerson?: boolean; fullName: string; dateOfBirth: string; phone: string; email: string; medicalNotes: string }
export interface PlayerPage {
  id: string; fullName: string; dateOfBirth: string; phone: string | null; email: string | null; medicalNotes: string | null; archived: boolean; version: number; attendance: Attended;
  account: { id: string; email: string; activated: boolean } | null;
  teams: { id: string; name: string; sport: string; status: Status; coaches: string | null }[];
  guardians: { id: string; fullName: string; email: string; phone: string | null }[];
  enrolments: Enrolment[];
}

export interface Venue { id: string; name: string; address: string | null; archived: boolean; version: number }
export type EventType = 'training' | 'fitness' | 'tactics' | 'trial';
/** Days and clock times are the academy's own, wherever the phone is. */
export interface EventRow {
  id: string; type: EventType; teamId: string; team: string; /** Only when another team has the same name. */ sport: string | null; coachId: string | null; coach: string | null; venueId: string; venue: string;
  day: string; from: string; to: string; cancelled: boolean;
}
export interface EventPage extends EventRow { address: string | null; version: number; started: boolean; /** Its attendance list is final. */ locked: boolean; /** How many events of the same weekly series are still to come after it, and a mark that changes when any of them does. */ later: number; laterStamp: string | null }
export interface EventForm {
  version?: number; type: EventType; teamId: string; coachId: string; venueId: string; day: string; from: string; to: string;
  repeatUntil?: string; following?: boolean; laterStamp?: string | null;
}
export type View = 'day' | 'week' | 'month';
export interface Calendar { today: string; day: string; from: string; to: string; events: EventRow[] }
export interface EventOptions { teams: { id: string; name: string; sport: string; coaches: { id: string; fullName: string }[] }[]; venues: { id: string; name: string }[] }
export interface Clash { day: string; from: string; to: string; team: string | null; sport: string | null; busy: ('team' | 'coach' | 'venue')[] }

export type Mark = 'present' | 'late' | 'excused' | 'absent';
/** A family gets its own players, once the list is final. */
export interface AttendanceList { started: boolean; over: boolean; cancelled: boolean; locked: boolean; lockedBy: string | null; players: { id: string; fullName: string; status: Mark | null; injured: boolean }[] }

/** The words are made by the academy's server, in this app's language. */
export interface Notice { id: string; kind: 'reminder' | 'changed' | 'cancelled' | 'message'; title: string; text: string; from: string | null; at: string }
export interface InboxNotice extends Notice { read: boolean; /** The session it is about, when this person may open it. */ eventId: string | null }
/** Counted in people, not in emails or phones. */
export interface SentNotice extends Notice { by: string | null; teams: string[]; people: number; reached: number; waiting: number; failed: number; read: number }
export type DeliveryStatus = 'waiting' | 'sent' | 'delivered' | 'failed' | 'skipped';
export interface SentPage extends SentNotice { recipients: { id: string; fullName: string; role: Role; read: boolean; deliveries: { channel: 'push' | 'email'; status: DeliveryStatus }[] }[] }
export interface Page<T> { items: T[]; more: boolean }
export interface ReminderSettings { remindDay: boolean; remindHour: boolean }

interface Saved { academy: string; remember: boolean; accessToken: string; refreshToken: string }

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly clashes: Clash[] = [], readonly more = false) { super(message); }
}

const KEY = 'tams.session';
const template = process.env.EXPO_PUBLIC_API_TEMPLATE ?? 'http://{academy}.tams.localhost:8100';

let saved: Saved | null = null;
let refreshing: Promise<void> | null = null;
let onEnded: (message: string) => void = () => undefined;

export const whenSessionEnds = (handler: (message: string) => void) => { onEnded = handler; };

export const isAcademyCode = (code: string) => /^[a-z][a-z0-9-]{1,29}$/.test(code);

async function send<T>(academy: string, path: string, init: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  // The code becomes part of the server address and can come from a link, so it is checked on every request.
  if (!isAcademyCode(academy)) throw new ApiError(0, t.badAcademy);
  let response: Response;
  try {
    response = await fetch(template.replace('{academy}', academy) + path, {
      method: init.method ?? 'GET',
      headers: {
        'Accept-Language': language,
        ...(init.body !== undefined && { 'Content-Type': 'application/json' }),
        ...(init.token && { Authorization: `Bearer ${init.token}` }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(0, t.unreachable);
  }
  const text = await response.text();
  let data: unknown;
  try { data = text ? JSON.parse(text) : undefined; } catch { data = undefined; }
  if (!response.ok) {
    const refused = data as { message?: string; clashes?: Clash[]; more?: boolean } | undefined;
    throw new ApiError(response.status, refused?.message ?? t.serverError(response.status), refused?.clashes, refused?.more);
  }
  return data as T;
}

async function keep(next: Saved | null) {
  saved = next;
  if (next) await storage.set(KEY, JSON.stringify(next), next.remember);
  else await storage.remove(KEY);
}

/** Browser tabs share one stored session, so only one of them may renew it at a time. */
const exclusively = (work: () => Promise<void>): Promise<void> =>
  typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('tams.refresh', work) : work();

/** Refresh tokens work once, so requests that expire together share one refresh. */
function refresh(): Promise<void> {
  refreshing ??= exclusively(async () => {
    const current = saved!;
    const stored = await storage.get(KEY);
    const latest = stored ? (JSON.parse(stored) as Saved) : null;
    if (latest && latest.academy === current.academy && latest.refreshToken !== current.refreshToken) {
      saved = latest; // another tab already renewed this session
      return;
    }
    const tokens = await send<{ accessToken: string; refreshToken: string }>(current.academy, '/v1/auth/refresh', {
      method: 'POST', body: { refreshToken: current.refreshToken },
    });
    await keep({ ...current, ...tokens });
  }).finally(() => { refreshing = null; });
  return refreshing;
}

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  if (!saved) throw new ApiError(401, t.signInFirst);
  const used = saved;
  try {
    return await send<T>(used.academy, path, { ...init, token: used.accessToken });
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
  }
  try {
    if (saved?.accessToken === used.accessToken) await refresh();
    return await send<T>(used.academy, path, { ...init, token: saved!.accessToken });
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      await keep(null);
      onEnded(error.message);
    }
    throw error;
  }
}

type Filters = Record<string, string | number | undefined>;
const get = <T>(path: string, filters: Filters = {}) => {
  const set = Object.entries(filters).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(v!)}`);
  return call<T>(set.length ? `${path}?${set.join('&')}` : path);
};
const post = <T>(path: string, body?: unknown) => call<T>(path, { method: 'POST', body });
const put = <T = void>(path: string, body?: unknown) => call<T>(path, { method: 'PUT', body });
const remove = (path: string) => call<void>(path, { method: 'DELETE' });

export const api = {
  /** Returns null when nobody is signed in on this device. */
  async restore(): Promise<Profile | null> {
    const raw = await storage.get(KEY);
    if (!raw) return null;
    saved = JSON.parse(raw) as Saved;
    return call<Profile>('/v1/me');
  },
  async signIn(academy: string, identifier: string, password: string, remember: boolean): Promise<Profile> {
    const tokens = await send<{ accessToken: string; refreshToken: string }>(academy, '/v1/auth/login', {
      method: 'POST', body: { identifier, password, remember },
    });
    await keep({ academy, remember, ...tokens });
    return call<Profile>('/v1/me');
  },
  /** The device forgets the session first, so a slow answer can never wipe a newer sign-in. */
  async signOut() {
    const old = saved;
    await keep(null);
    if (!old) return;
    const logout = (token: string) => send<void>(old.academy, '/v1/auth/logout', { method: 'POST', token });
    try {
      await logout(old.accessToken).catch(async (error: ApiError) => {
        if (error.status !== 401) throw error;
        const tokens = await send<{ accessToken: string }>(old.academy, '/v1/auth/refresh', { method: 'POST', body: { refreshToken: old.refreshToken } });
        await logout(tokens.accessToken);
      });
    } catch {
      // Unreachable or already ended. The academy ends an unused session by itself.
    }
  },
  forgotPassword: (academy: string, email: string) => send<void>(academy, '/v1/auth/forgot-password', { method: 'POST', body: { email } }),
  setPassword: (academy: string, token: string, password: string) =>
    send<void>(academy, '/v1/auth/set-password', { method: 'POST', body: { token, password } }),
  me: () => call<Profile>('/v1/me'),
  remembered: () => saved?.remember ?? false,
  devices: () => call<Device[]>('/v1/auth/sessions'),
  endDevice: (id: string) => call<void>(`/v1/auth/sessions/${id}`, { method: 'DELETE' }),
  /** Works for every kind of record that can be archived. */
  setArchived: (kind: 'users' | 'sports' | 'teams' | 'players' | 'venues', id: string, archived: boolean) => put(`/v1/${kind}/${id}/archived`, { archived }),

  people: (filters: Filters) => get<PersonRow[]>('/v1/users', filters),
  person: (id: string) => get<PersonPage>(`/v1/users/${id}`),
  addPerson: (role: Role, form: PersonForm) => post<User & { invited: boolean }>('/v1/users', { role, ...form }),
  savePerson: (id: string, form: PersonForm) => put<{ id: string; invited: boolean | null }>(`/v1/users/${id}`, form),
  invite: (id: string) => post<{ invited: boolean }>(`/v1/users/${id}/invite`),

  sports: (filters: Filters = {}) => get<Sport[]>('/v1/sports', filters),
  sport: (id: string) => get<Sport>(`/v1/sports/${id}`),
  saveSport: (form: SportForm, id?: string) => (id ? put<Sport>(`/v1/sports/${id}`, form) : post<Sport>('/v1/sports', form)),
  deleteSport: (id: string) => remove(`/v1/sports/${id}`),

  teams: (filters: Filters = {}) => get<Team[]>('/v1/teams', filters),
  team: (id: string) => get<TeamPage>(`/v1/teams/${id}`),
  saveTeam: (form: TeamForm, id?: string) => (id ? put<{ id: string }>(`/v1/teams/${id}`, form) : post<{ id: string }>('/v1/teams', form)),
  addCoach: (team: string, coach: string) => put(`/v1/teams/${team}/coaches/${coach}`),
  removeCoach: (team: string, coach: string) => remove(`/v1/teams/${team}/coaches/${coach}`),
  setInTeam: (team: string, player: string, status: Status) => put(`/v1/teams/${team}/players/${player}`, { status }),
  removeFromTeam: (team: string, player: string) => remove(`/v1/teams/${team}/players/${player}`),

  players: (filters: Filters = {}) => get<PlayerRow[]>('/v1/players', filters),
  player: (id: string) => get<PlayerPage>(`/v1/players/${id}`),
  savePlayer: (form: PlayerForm, id?: string) => (id ? put<{ id: string }>(`/v1/players/${id}`, form) : post<{ id: string }>('/v1/players', form)),
  setPlayerAccount: (id: string, email: string) => put<{ invited: boolean | null }>(`/v1/players/${id}/account`, { email }),
  linkParent: (player: string, parent: string) => put(`/v1/players/${player}/guardians/${parent}`),
  unlinkParent: (player: string, parent: string) => remove(`/v1/players/${player}/guardians/${parent}`),
  enrol: (player: string, sport: string, form: EnrolmentForm) => put(`/v1/players/${player}/enrolments/${sport}`, form),
  withdraw: (player: string, sport: string) => remove(`/v1/players/${player}/enrolments/${sport}`),

  venues: (filters: Filters = {}) => get<Venue[]>('/v1/venues', filters),
  venue: (id: string) => get<Venue>(`/v1/venues/${id}`),
  saveVenue: (form: { version?: number; name: string; address: string }, id?: string) => (id ? put<Venue>(`/v1/venues/${id}`, form) : post<Venue>('/v1/venues', form)),

  /** Without a day, the server answers for today at the academy. "next" is the coming seven days. */
  calendar: (view: View | 'next', filters: Filters = {}) => get<Calendar>('/v1/events', { view, ...filters }),
  eventOptions: () => get<EventOptions>('/v1/events/options'),
  event: (id: string) => get<EventPage>(`/v1/events/${id}`),
  saveEvent: (form: EventForm, id?: string) => (id ? put<{ id: string }>(`/v1/events/${id}`, form) : post<{ id: string }>('/v1/events', form)),
  cancelEvent: ({ id, version, laterStamp }: EventPage, following: boolean) => put(`/v1/events/${id}/cancelled`, { version, laterStamp, following }),

  attendance: (event: string) => get<AttendanceList>(`/v1/events/${event}/attendance`),
  /** `seen` is the mark the screen showed before, so one that somebody else just made is not erased unseen. */
  mark: (event: string, marks: { playerId: string; status: Mark; seen: Mark | null }[]) => put(`/v1/events/${event}/attendance`, { marks }),
  /** Locks the list as it was on the screen. */
  lockAttendance: (event: string, seen: { playerId: string; status: Mark | null }[]) => put(`/v1/events/${event}/attendance/locked`, { locked: true, seen }),
  reopenAttendance: (event: string) => put(`/v1/events/${event}/attendance/locked`, { locked: false }),

  inbox: (before?: string) => get<Page<InboxNotice>>('/v1/me/notifications', { before }),
  unread: () => get<{ unread: number }>('/v1/me/notifications/unread'),
  markRead: (ids: string[]) => put('/v1/me/notifications/read', { ids }),
  setLanguage: () => put('/v1/me/language', { language }),
  setPush: (token: string) => put('/v1/me/push', { token }),
  audience: (teamIds: string[]) => post<{ people: number }>('/v1/notifications/audience', { teamIds }),
  sendMessage: (message: { id: string; teamIds: string[]; title: string; text: string }) => post<{ id: string }>('/v1/notifications', message),
  sent: (before?: string) => get<Page<SentNotice>>('/v1/notifications', { before }),
  sentOne: (id: string) => get<SentPage>(`/v1/notifications/${id}`),
  reminders: () => get<ReminderSettings>('/v1/settings/notifications'),
  saveReminders: (settings: ReminderSettings) => put('/v1/settings/notifications', settings),
};
