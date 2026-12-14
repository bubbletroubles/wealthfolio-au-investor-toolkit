// Converts SDK activity rows into engine TaxActivity rows. Type-only SDK imports,
// so it is unit tested without a host.
import type { ActivityDetails } from '@wealthfolio/addon-sdk';
import type { ActivityKind, IsoDate, TaxActivity } from '../engine/types';

export const DEFAULT_TIMEZONE = 'Australia/Sydney';

const KINDS: ReadonlySet<string> = new Set<ActivityKind>([
  'BUY',
  'SELL',
  'SPLIT',
  'DIVIDEND',
  'INTEREST',
  'DEPOSIT',
  'WITHDRAWAL',
  'TRANSFER_IN',
  'TRANSFER_OUT',
  'FEE',
  'TAX',
  'CREDIT',
  'ADJUSTMENT',
]);

/**
 * Local calendar day of an SDK timestamp. Dates arrive as ISO strings (typed as
 * Date). Rows entered by hand come as UTC midnight (`2026-01-19T00:00:00+00:00`),
 * but CSV imports store local midnight in UTC (`2026-02-09T13:00:00Z` is 10 February
 * in Sydney), so slicing the string would put those a day early.
 */
export function toLocalDate(value: string | Date, timeZone = DEFAULT_TIMEZONE): IsoDate {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) throw new Error(`Unparseable activity date: ${String(value)}`);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** A quote's day: Wealthfolio buckets daily quotes by UTC day. Null when unparseable. */
export function quoteDay(value: string | Date): IsoDate | null {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = typeof value === 'string' ? new Date(value) : value;
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

const LONDON_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/London',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * An exchange rate's day. Yahoo stamps each day's rate at midnight in London, which is 23:00
 * UTC the day before during British summer time, so its UTC day would be a day early.
 */
export function rateDay(value: string | Date): IsoDate | null {
  const day = quoteDay(value);
  const date = new Date(value);
  // London is never more than an hour ahead of UTC, so only the last hour can differ.
  return day && date.getUTCHours() === 23 ? LONDON_DAY.format(date) : day;
}

/** SDK numbers come as decimal strings, sometimes as numbers. */
export function toNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Fields sent at runtime but missing from the SDK types (design spec, "Typed SDK gaps"). */
type RuntimeActivity = ActivityDetails & { sourceGroupId?: string | null };

/** Only POSTED activities count (DRAFT, PENDING and VOID rows also come back from getAll). */
export function isPosted(a: Pick<ActivityDetails, 'status'>): boolean {
  return a.status === 'POSTED';
}

export function normaliseActivity(a: ActivityDetails, timeZone = DEFAULT_TIMEZONE): TaxActivity {
  const raw = a as RuntimeActivity;
  const type = KINDS.has(a.activityType) ? (a.activityType as ActivityKind) : 'UNKNOWN';
  return {
    id: a.id,
    accountId: a.accountId,
    assetId: a.assetId || null,
    symbol: a.assetSymbol || null,
    type,
    subtype: a.subtype ?? null,
    date: toLocalDate(a.date as unknown as string, timeZone),
    quantity: toNumber(a.quantity),
    unitPrice: toNumber(a.unitPrice),
    amount: toNumber(a.amount),
    fee: toNumber(a.fee),
    tax: toNumber(a.tax),
    currency: a.currency,
    fxRate: toNumber(a.fxRate),
    sourceGroupId: raw.sourceGroupId ?? null,
    createdAt: String(a.createdAt ?? ''),
    notes: a.comment ?? null,
  };
}

export function normaliseActivities(
  rows: ActivityDetails[],
  timeZone = DEFAULT_TIMEZONE,
): TaxActivity[] {
  return rows.filter(isPosted).map((r) => normaliseActivity(r, timeZone));
}

/** DRAFT rows, never counted; used only to tell whether an AMIT adjustment is already drafted. */
export function normaliseDrafts(
  rows: ActivityDetails[],
  timeZone = DEFAULT_TIMEZONE,
): TaxActivity[] {
  return rows.filter((r) => r.status === 'DRAFT').map((r) => normaliseActivity(r, timeZone));
}
