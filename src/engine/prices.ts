// Closing prices that value a holding in the reports (design spec, "Portfolio reports"), in AUD.
// A price in a foreign currency is converted at Wealthfolio's rate for its day (design spec,
// "Foreign currency").
import { addDays } from './dates';
import {
  isAudCode,
  majorCurrency,
  RATE_MAX_AGE_DAYS,
  rateText,
  type AudRate,
} from './foreign-currency';
import type { IsoDate, ReviewReason } from './types';
import type { OutdatedPrice } from './unpriced';

export interface PriceQuote {
  date: IsoDate;
  close: number;
  currency: string;
  /** Added by the user in Wealthfolio, not read from a price provider. */
  manual?: boolean;
  /** Set when the close was converted to AUD: the currency it was in, and the rate. */
  converted?: { currency: string; rate: number; rateDate: IsoDate };
}

/** A close more than this many days before the date is too old to value a holding with. */
export const PRICE_MAX_AGE_DAYS = 7;

const isAud = (q: PriceQuote) => isAudCode(q.currency);

/** A close that can value a holding: a positive price in AUD. */
const isUsableClose = (q: PriceQuote) => Number.isFinite(q.close) && q.close > 0 && isAud(q);

const byDate = (a: { date: IsoDate }, b: { date: IsoDate }) =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : 0;

/**
 * The last entry on or before a date and not more than maxAge days older, from a list sorted
 * by date. Of two on one day, the first listed.
 */
function lastOnOrBefore<T extends { date: IsoDate }>(
  sorted: T[],
  date: IsoDate,
  maxAge: number,
): T | null {
  // The number of entries on or before the date.
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]!.date <= date) lo = mid + 1;
    else hi = mid;
  }
  const last = sorted[lo - 1];
  if (!last || last.date < addDays(date, -maxAge)) return null;
  let i = lo - 1;
  while (i > 0 && sorted[i - 1]!.date === last.date) i -= 1;
  return sorted[i]!;
}

/**
 * The close used to value a holding on a date: the last close on or before it (a weekend
 * or holiday falls back to the last trading day), not more than a week older, in AUD.
 */
export function quoteOn(quotes: PriceQuote[] | undefined, date: IsoDate): PriceQuote | null {
  if (!quotes) return null;
  return lastOnOrBefore(quotes.filter(isUsableClose).sort(byDate), date, PRICE_MAX_AGE_DAYS);
}

export const closeOn = (quotes: PriceQuote[] | undefined, date: IsoDate): number | null =>
  quoteOn(quotes, date)?.close ?? null;

/** quoteOn for many dates: each holding's usable closes are sorted once. */
export function closeLookup(prices: Record<string, PriceQuote[]>) {
  const byAsset = new Map<string, PriceQuote[]>();
  return (assetId: string, date: IsoDate): PriceQuote | null => {
    let quotes = byAsset.get(assetId);
    if (!quotes) {
      quotes = (prices[assetId] ?? []).filter(isUsableClose).sort(byDate);
      byAsset.set(assetId, quotes);
    }
    return lastOnOrBefore(quotes, date, PRICE_MAX_AGE_DAYS);
  };
}

/**
 * The last close before a date, however old, for a day with no recent one (design spec, "Holdings
 * with no recent price"). Null when there is none, or it is in another currency with no rate.
 */
export function lastPrice(quotes: PriceQuote[] | undefined, date: IsoDate): PriceQuote | null {
  const last = lastAnyCurrency(quotes, date);
  // $0 is $0 in any currency.
  return last && (isAud(last) || last.close === 0) ? last : null;
}

function lastAnyCurrency(quotes: PriceQuote[] | undefined, date: IsoDate): PriceQuote | null {
  let last: PriceQuote | null = null;
  for (const q of quotes ?? []) {
    // $0 counts when the user added it, unlike in quoteOn: the holding is worthless. A provider's $0
    // only stands for no price.
    const usable = Number.isFinite(q.close) && (q.close > 0 || (q.close === 0 && q.manual));
    if (!usable || q.date > date) continue;
    // Of two on one day, the first listed: an AUD close comes before a converted one.
    if (!last || q.date > last.date) last = q;
  }
  return last;
}

/** The currencies the prices need rates for. */
export const priceCurrencies = (prices: Record<string, PriceQuote[]>): string[] => [
  ...new Set(
    Object.values(prices).flatMap((quotes) =>
      quotes.filter((q) => !isAud(q)).map((q) => majorCurrency(q.currency).currency),
    ),
  ),
];

/**
 * The prices with each foreign close in AUD, at the rate for that close's own day (or the last
 * one up to a week before it). An AUD close is used over a converted one on the same day. A
 * close with no rate stays as it is, so it isn't used.
 */
export function convertPrices(
  prices: Record<string, PriceQuote[]>,
  rates: Record<string, AudRate[]>,
): Record<string, PriceQuote[]> {
  const sorted = new Map(Object.entries(rates).map(([c, list]) => [c, [...list].sort(byDate)]));
  const convert = (q: PriceQuote): PriceQuote => {
    const { currency, perUnit } = majorCurrency(q.currency);
    const r = lastOnOrBefore(sorted.get(currency) ?? [], q.date, RATE_MAX_AGE_DAYS);
    if (!r) return q;
    return {
      date: q.date,
      close: q.close * perUnit * r.rate,
      currency: 'AUD',
      ...(q.manual && { manual: true }),
      converted: { currency, rate: r.rate, rateDate: r.date },
    };
  };
  return Object.fromEntries(
    Object.entries(prices).map(([id, quotes]) => [
      id,
      // AUD closes first: of two on one day, the first listed is used.
      [...quotes.filter(isAud), ...quotes.filter((q) => !isAud(q)).map(convert)],
    ]),
  );
}

/**
 * Why a holding has no usable close on a date: a price there is in another currency with no
 * exchange rate, or there is no price at all (design spec, "Why a figure needs review").
 */
export function missingPriceReason(
  quotes: PriceQuote[] | undefined,
  assetId: string,
  date: IsoDate,
  /** Why the last price can't be used, when there is one (oldPriceLookup). */
  outdated?: OutdatedPrice | null,
): Extract<ReviewReason, { kind: 'no_price' | 'no_rate' }> {
  const last = lastAnyCurrency(quotes, date);
  if (last && !isAud(last) && last.close > 0) {
    const { currency } = majorCurrency(last.currency);
    return {
      kind: 'no_rate',
      assetId,
      currency,
      date: last.date,
      message: `No ${currency} exchange rate in Wealthfolio on or within ${RATE_MAX_AGE_DAYS} days before ${last.date}, so the price can't be converted to Australian dollars.`,
    };
  }
  return {
    kind: 'no_price',
    assetId,
    date,
    message:
      last && outdated
        ? `${outdated.since === 'paid' ? 'This has paid you' : 'The units were split'} since the last price in Wealthfolio, from ${last.date}. Add a newer price there, dated from ${outdated.from} to ${date}, with Add Quote in the holding's Price History.`
        : `No price in Wealthfolio on or before ${date}. Add one there, with Add Quote in the holding's Price History.`,
  };
}

/** The rate a converted price used, for the report's notes. */
export const priceText = (q: PriceQuote): string =>
  `The ${q.converted!.currency} price of ${q.date} is converted at ${rateText(q.converted!.rate)} Australian dollars, Wealthfolio's rate for ${q.converted!.rateDate}.`;
