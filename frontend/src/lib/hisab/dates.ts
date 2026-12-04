import type { DateStr, MonthStr } from './types';

/**
 * Calendar dates as "YYYY-MM-DD" strings. Arithmetic goes through UTC day numbers so daylight
 * saving and the device's time zone never shift a date.
 */

const DAY_MS = 86_400_000;
const pad = (n: number, width = 2) => String(n).padStart(width, '0');

function parts(date: DateStr): [number, number, number] {
  return [Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8, 10))];
}

function dayNumber(date: DateStr): number {
  const [y, m, d] = parts(date);
  return Date.UTC(y, m - 1, d) / DAY_MS;
}

function fromDayNumber(n: number): DateStr {
  const t = new Date(n * DAY_MS);
  return `${pad(t.getUTCFullYear(), 4)}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** The device's local calendar date. */
export function toDateStr(date: Date): DateStr {
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function todayStr(): DateStr {
  return toDateStr(new Date());
}

export function addDays(date: DateStr, days: number): DateStr {
  return fromDayNumber(dayNumber(date) + days);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: DateStr, to: DateStr): number {
  return dayNumber(to) - dayNumber(from);
}

/** `month` is 1–12. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Day `day` of the given month, clamped to its last day; months outside 1–12 roll into other years. */
export function clampedDate(year: number, month: number, day: number): DateStr {
  const y = year + Math.floor((month - 1) / 12);
  const m = ((((month - 1) % 12) + 12) % 12) + 1;
  return `${pad(y, 4)}-${pad(m)}-${pad(Math.min(day, daysInMonth(y, m)))}`;
}

/** The date `months` calendar months after `date`, on `day` (clamped: 31 → 30/28, 29 Feb → 28 Feb). */
export function shiftMonths(date: DateStr, months: number, day: number): DateStr {
  const [y, m] = parts(date);
  return clampedDate(y, m + months, day);
}

export function dayOfMonth(date: DateStr): number {
  return parts(date)[2];
}

export function monthOf(date: DateStr): MonthStr {
  return date.slice(0, 7);
}

export function monthStart(month: MonthStr): DateStr {
  return `${month}-01`;
}

export function monthEnd(month: MonthStr): DateStr {
  return clampedDate(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 31);
}

export function addMonths(month: MonthStr, n: number): MonthStr {
  const total = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n;
  return `${pad(Math.floor(total / 12), 4)}-${pad((total % 12) + 1)}`;
}

/** Days left in the month of `date`, counting `date` itself. */
export function daysLeftInMonth(date: DateStr): number {
  const [y, m, d] = parts(date);
  return daysInMonth(y, m) - d + 1;
}

/** The Indian financial year (1 April – 31 March) that contains `date`. */
export function financialYear(date: DateStr): { start: DateStr; end: DateStr } {
  const [y, m] = parts(date);
  const startYear = m >= 4 ? y : y - 1;
  return { start: `${startYear}-04-01`, end: `${startYear + 1}-03-31` };
}

// ─── Display ───

const asUtc = (date: DateStr) => new Date(dayNumber(date) * DAY_MS);
const dayFormat = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const shortFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const longFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthFormat = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthShortFormat = new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'UTC' });

/** "Fri, 4 Dec" */
export const formatDay = (date: DateStr) => dayFormat.format(asUtc(date));
/** "4 Dec" */
export const formatShortDate = (date: DateStr) => shortFormat.format(asUtc(date));
/** "4 Dec 2026" */
export const formatLongDate = (date: DateStr) => longFormat.format(asUtc(date));
/** "December 2026" */
export const formatMonth = (month: MonthStr) => monthFormat.format(asUtc(monthStart(month)));
/** "Dec" */
export const formatMonthShort = (month: MonthStr) => monthShortFormat.format(asUtc(monthStart(month)));
