import type { EventType } from '../db';
import type { Language } from '../messages';

export type Kind = 'reminder' | 'changed' | 'cancelled' | 'message';
/** What a notification says, kept as facts. Day and hours are the academy's own clock. */
export interface EventFacts {
  type: EventType; team: string; sport: string | null; day: string; from: string; to: string; venue: string; coach: string | null;
  /** Only what is different now. */
  before?: { type?: EventType; day?: string; from?: string; to?: string; venue?: string; coach?: string | null };
  /** How many further sessions the same change reached. */
  others: number;
  /** The event as it was told, to notice when that is out of date. See stateOf(). */
  state: string;
}
export interface MessageFacts { title: string; text: string; from: string }
export type Facts = EventFacts | MessageFacts;
export interface Said { title: string; text: string; from: string | null }

const types: Record<Language, Record<EventType, string>> = {
  en: { training: 'Training', fitness: 'Fitness', tactics: 'Tactics', trial: 'Player trial' },
  ar: { training: 'تدريب', fitness: 'لياقة بدنية', tactics: 'خطط اللعب', trial: 'اختبار لاعبين' },
};
const locale = { en: 'en-GB', ar: 'ar-EG-u-nu-latn' };
/** Keeps a name in its own direction inside an Arabic sentence. */
const piece = (text: string) => `\u2068${text}\u2069`;
const dayOf = (day: string, language: Language) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(locale[language], { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const clock = (time: string, language: Language) =>
  new Date(`2000-01-01T${time}:00Z`).toLocaleTimeString(language === 'en' ? 'en-US' : locale.ar, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });

/** `outdated`: the session it names has moved on since, but the others it speaks of have not been told yet. */
export function put(kind: Kind, facts: Facts, language: Language, outdated = false): Said {
  if (kind === 'message') {
    const { title, text, from } = facts as MessageFacts;
    return { title, text, from };
  }
  const e = facts as EventFacts;
  const was = e.before ?? {};
  const moved = was.day !== undefined || was.from !== undefined || was.to !== undefined;
  const hours = (from: string, to: string) => (language === 'en' ? `${clock(from, 'en')} to ${clock(to, 'en')}` : `من ${clock(from, 'ar')} إلى ${clock(to, 'ar')}`);
  const oldTime = () => `${dayOf(was.day ?? e.day, language)}${language === 'en' ? ', ' : '، '}${hours(was.from ?? e.from, was.to ?? e.to)}`;
  if (language === 'ar') {
    const team = piece(e.sport ? `${e.team} (${e.sport})` : e.team);
    if (outdated) return { title: `تغيير في حصص: ${team}`, from: null, text: 'تغيّر موعد عدة حصص أو مكانها أو مدربها. ستجد التفاصيل الحالية في الجدول.' };
    const title = { reminder: `تذكير: ${team}`, changed: `تغيير في حصة: ${team}`, cancelled: e.others ? `إلغاء حصص: ${team}` : `إلغاء حصة: ${team}` }[kind];
    return { title, from: null, text: [
      `${types.ar[e.type]}، ${dayOf(e.day, 'ar')}، ${hours(e.from, e.to)}، ${piece(e.venue)}.`,
      was.type !== undefined && `النوع السابق: ${types.ar[was.type]}.`,
      moved && `الموعد السابق: ${oldTime()}.`,
      was.venue !== undefined && `المكان السابق: ${piece(was.venue)}.`,
      was.coach !== undefined && e.coach && `المدرب الآن: ${piece(e.coach)}.`,
      e.others > 0 && (kind === 'cancelled' ? `أُلغيت أيضًا حصص أخرى قادمة. عددها: ${e.others}.` : `شمل التغيير أيضًا حصصًا تالية. عددها: ${e.others}.`),
    ].filter(Boolean).join('\n') };
  }
  const team = e.sport ? `${e.team} (${e.sport})` : e.team;
  if (outdated) return { title: `Sessions changed: ${team}`, from: null, text: 'The time, place or coach of several sessions changed. The calendar has the current details.' };
  const title = { reminder: `Reminder: ${team}`, changed: `Session changed: ${team}`, cancelled: `${e.others ? 'Sessions' : 'Session'} cancelled: ${team}` }[kind];
  const more = e.others === 1 ? '1 more session' : `${e.others} more sessions`;
  return { title, from: null, text: [
    `${types.en[e.type]}, ${dayOf(e.day, 'en')}, ${hours(e.from, e.to)}, ${e.venue}.`,
    was.type !== undefined && `It was ${types.en[was.type]} before.`,
    moved && `Before: ${oldTime()}.`,
    was.venue !== undefined && `The venue was ${was.venue}.`,
    was.coach !== undefined && e.coach && `The coach is now ${e.coach}.`,
    e.others > 0 && (kind === 'cancelled' ? `${more} ${e.others === 1 ? 'is' : 'are'} cancelled too.` : `${more} changed too.`),
  ].filter(Boolean).join('\n') };
}
