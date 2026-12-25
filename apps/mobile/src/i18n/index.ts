import { getLocales } from 'expo-localization';
import { ar } from './ar';
import { device } from './device';
import { en, Words } from './en';

/**
 * Fixed for as long as the app runs: phones can only change text direction on a restart, so choosing
 * the other language reloads the app. That is why `t` is a plain object and not a hook.
 */
const wanted = device.stored() ?? getLocales()[0]?.languageCode;
export const language: 'ar' | 'en' = wanted === 'ar' ? 'ar' : 'en';
export const rtl = language === 'ar';
export const t: Words = rtl ? ar : en;
export const switchLanguage = () => device.choose(rtl ? 'en' : 'ar');
device.apply(language, rtl);

// Western digits in both, so dates and ages match what people type and what their documents show.
// A phone set to a third language gets English words, so it gets English dates too.
const own = getLocales()[0];
const locale = rtl ? 'ar-EG-u-nu-latn' : own?.languageCode === 'en' ? own.languageTag : 'en-GB';
export const formatTime = (iso: string) =>
  new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
/** For a date without a time, such as a birthday: never shifted by the time zone. */
export const formatDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const day = (options: Intl.DateTimeFormatOptions) => (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(locale, { ...options, timeZone: 'UTC' });
export const formatWeekday = day({ weekday: 'long', day: 'numeric', month: 'long' });
/** With the weekday, so a wrong date is noticed. */
export const formatFullDay = day({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const formatShortDay = day({ day: 'numeric', month: 'short' });
export const formatShortDayYear = day({ day: 'numeric', month: 'short', year: 'numeric' });
export const formatMonth = day({ month: 'long', year: 'numeric' });
/** Arabic weekdays have no abbreviation that fits a narrow column, only the single letter. */
export const formatColumn = day({ weekday: rtl ? 'narrow' : 'short' });
/** "17:30" the way this person reads a clock. */
export const formatClock = (time: string) => new Date(`2000-01-01T${time}:00Z`).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });

/** An email or phone number keeps its own direction, also inside Arabic. */
export const ltr = (text: string) => (rtl ? `\u2066${text}\u2069` : text);
/** Several facts under each other. In Arabic the first one may be an English name, which must not turn the rest around. */
export const lines = (...facts: (string | null | undefined | false)[]) => (rtl ? '\u200F' : '') + facts.filter(Boolean).join('\n');
/** What somebody wrote, line by line in its own direction, whichever language the app is in. */
export const written = (text: string) => text.split('\n').map((line) => `\u2068${line}\u2069`).join('\n');
export const westernDigits = (text: string) =>
  text.replace(/[٠-٩۰-۹]/g, (d) => String((d.charCodeAt(0) - (d >= '۰' ? 0x6f0 : 0x660))));
