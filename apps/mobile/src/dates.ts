import { t, westernDigits } from './i18n';

/** "24/12/2016" (also with - or . and Arabic digits) to "2016-12-24"; undefined when it is not a real day. */
export function parseDay(typed: string): string | undefined {
  const [, d, m, y] = westernDigits(typed.trim()).match(/^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{4})$/) ?? [];
  if (!y) return undefined;
  const iso = `${y}-${m!.padStart(2, '0')}-${d!.padStart(2, '0')}`;
  const day = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(iso) ? iso : undefined;
}
export const addDays = (day: string, count: number) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);
/** The same day of the month, or the last one when that month is shorter. */
export function addMonths(day: string, count: number): string {
  const first = new Date(`${day.slice(0, 8)}01T00:00:00Z`);
  first.setUTCMonth(first.getUTCMonth() + count);
  const start = first.toISOString().slice(0, 10);
  const target = start.slice(0, 8) + day.slice(8);
  return Number.isNaN(Date.parse(`${target}T00:00:00Z`)) || !new Date(`${target}T00:00:00Z`).toISOString().startsWith(target)
    ? addDays(addDays(start, 31).slice(0, 8) + '01', -1) : target;
}

/** "17:30", "5:30 pm" or "5:30 م" to "17:30"; undefined when it is not a time. */
export function parseTime(typed: string): string | undefined {
  const [, h, m, half] = westernDigits(typed.trim()).match(/^(\d{1,2})[:.](\d{2})\s*([ap]m|[صم])?$/i) ?? [];
  if (!h || Number(m) > 59) return undefined;
  const hour = Number(h);
  if (!half) return hour < 24 ? `${h.padStart(2, '0')}:${m}` : undefined;
  if (hour < 1 || hour > 12) return undefined;
  return `${String((hour % 12) + (/^(pm|م)$/i.test(half) ? 12 : 0)).padStart(2, '0')}:${m}`;
}
export const typedDay = (iso: string) => iso.split('-').reverse().join('/');

export function ageOf(birth: string): number {
  const [y, m, d] = birth.split('-').map(Number) as [number, number, number];
  const now = new Date();
  const before = now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d);
  return now.getFullYear() - y - (before ? 1 : 0);
}

export function ageLine({ minAge, maxAge }: { minAge: number | null; maxAge: number | null }): string {
  if (minAge !== null && maxAge !== null) return t.ages(minAge, maxAge);
  if (minAge !== null) return t.agesFrom(minAge);
  return maxAge !== null ? t.agesTo(maxAge) : t.anyAge;
}

/** Empty is null; undefined when it is not a whole number from 1 to 99. */
export function parseAge(typed: string): number | null | undefined {
  const text = westernDigits(typed.trim());
  if (!text) return null;
  return /^[1-9]\d?$/.test(text) ? Number(text) : undefined;
}
