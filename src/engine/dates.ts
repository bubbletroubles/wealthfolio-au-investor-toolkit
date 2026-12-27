// Calendar-day helpers on YYYY-MM-DD strings. All arithmetic is in UTC so no
// timezone can shift a day; the adapter has already converted to the local day.
import type { IsoDate } from './types';

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseIsoDate(date: IsoDate): { y: number; m: number; d: number } {
  const match = ISO_RE.exec(date);
  if (!match) throw new Error(`Not a YYYY-MM-DD date: ${date}`);
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

/** Whether `date` is a real calendar day written YYYY-MM-DD (2023-02-30 is not). */
export function isCalendarDate(date: string): boolean {
  if (!ISO_RE.test(date)) return false;
  const { y, m, d } = parseIsoDate(date);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

function toUtcMs(date: IsoDate): number {
  const { y, m, d } = parseIsoDate(date);
  return Date.UTC(y, m - 1, d);
}

function fromUtcMs(ms: number): IsoDate {
  return new Date(ms).toISOString().slice(0, 10);
}

const DAY_MS = 86_400_000;

/** Whole days from `a` to `b` (b − a). */
export function daysBetween(a: IsoDate, b: IsoDate): number {
  return Math.round((toUtcMs(b) - toUtcMs(a)) / DAY_MS);
}

export function addDays(date: IsoDate, days: number): IsoDate {
  return fromUtcMs(toUtcMs(date) + days * DAY_MS);
}

export function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/**
 * Same day `years` later. 29 February maps to 28 February in a non-leap year,
 * the earlier of the two candidate days.
 */
export function addYears(date: IsoDate, years: number): IsoDate {
  const { y, m, d } = parseIsoDate(date);
  const ty = y + years;
  const day = m === 2 && d === 29 && !isLeapYear(ty) ? 28 : d;
  return `${ty}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Financial year a date falls in, named by the year it ends: 1 Jul 2025 - 30 Jun 2026 → 2026.
 * `startMonthDay` follows Wealthfolio's `taxYearStart` setting (MM-DD), default 07-01.
 */
export function fyOf(date: IsoDate, startMonthDay = '07-01'): number {
  const { y } = parseIsoDate(date);
  const monthDay = date.slice(5);
  if (startMonthDay === '01-01') return y;
  return monthDay >= startMonthDay ? y + 1 : y;
}

/** First and last day of a financial year (default 1 Jul - 30 Jun). */
export function fyRange(fy: number, startMonthDay = '07-01'): { start: IsoDate; end: IsoDate } {
  const startYear = startMonthDay === '01-01' ? fy : fy - 1;
  const start = `${startYear}-${startMonthDay}`;
  return { start, end: addDays(addYears(start, 1), -1) };
}

export function fyLabel(fy: number): string {
  return `FY ${fy - 1}/${String(fy).slice(2)}`;
}

/** Start of the new CGT rules (Treasury Laws Amendment (Tax Reform No. 1) Act 2026). */
export const POST_2027_START: IsoDate = '2027-07-01';

/** The same day `months` later (YYYY-MM-DD), as amitPosted's matching window counts it. */
export function monthsAfter(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1 + months, d)).toISOString().slice(0, 10);
}
