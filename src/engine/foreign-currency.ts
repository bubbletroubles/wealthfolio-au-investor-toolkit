// Foreign currency trades in Australian dollars (design spec, "Foreign currency"). An amount
// relevant to a capital gain is translated at the exchange rate applicable at the time of the
// transaction or event (ITAA 1997 s 960-50(6) item 5), and each amount is translated before the
// gain is worked out from them (s 960-50(4)). The time is the trade date (s 109-5(2), event A1).
import { addDays } from './dates';
import type { AudConversion, IsoDate, Issue, Status, TaxActivity } from './types';

/** Australian dollars for one unit of a currency on a day. */
export interface AudRate {
  date: IsoDate;
  rate: number;
}

/** What trades are converted with, from Wealthfolio. */
export interface ForeignExchange {
  /** Each account's currency: the rate saved on a trade converts to it. */
  accountCurrency: Record<string, string>;
  /** Wealthfolio's daily rates per currency (GBP, never the pence its shares are quoted in). */
  rates: Record<string, AudRate[]>;
}

/** A rate more than this many days before the day is too old to use. */
export const RATE_MAX_AGE_DAYS = 7;

/** A trade's own rate further than this from Wealthfolio's for the day needs checking. */
export const RATE_TOLERANCE = 0.05;

/** 1.05 / 1 - 1 comes to just over 0.05, so a rate exactly on the limit needs this much room. */
const ROUNDING = 1e-9;

/** Section 960-50 applies to transactions from this day (s 960-55(1), s 775-155). */
const TRANSLATION_RULES_START: IsoDate = '2003-07-01';

/**
 * Units some markets quote in, with the currency each is part of. As in Wealthfolio, these match
 * in any letter case, except pence as GBp, since GBP is pounds.
 */
const QUOTE_UNITS: Record<string, { currency: string; perUnit: number }> = {
  GBX: { currency: 'GBP', perUnit: 0.01 },
  ZAC: { currency: 'ZAR', perUnit: 0.01 },
  ILA: { currency: 'ILS', perUnit: 0.01 },
  USX: { currency: 'USD', perUnit: 0.01 },
  KWF: { currency: 'KWD', perUnit: 0.001 },
};

/** The currency an amount is in, and how much of it one unit of the code is: pence are 0.01 GBP. */
export function majorCurrency(code: string): { currency: string; perUnit: number } {
  const trimmed = code.trim();
  const upper = trimmed === 'GBp' ? 'GBX' : trimmed.toUpperCase();
  return QUOTE_UNITS[upper] ?? { currency: upper, perUnit: 1 };
}

/** Whether a currency code is Australian dollars, in any letter case; none given counts as AUD. */
export const isAudCode = (code: string | null | undefined): boolean =>
  !code?.trim() || majorCurrency(code).currency === 'AUD';

const isForeign = (a: TaxActivity) => !isAudCode(a.currency);

/**
 * Whether a calculation would use this activity's amounts as entered in a foreign currency. A
 * split has only a ratio, and a transfer between the user's own accounts (`paired`) keeps the
 * parcels' cost, so neither has an amount to convert.
 */
export const isUnconverted = (a: TaxActivity, paired: boolean): boolean =>
  isForeign(a) && a.type !== 'SPLIT' && !paired;

/** Trades are converted; income is not yet (its foreign tax and franking need their own rules). */
const isTrade = (a: TaxActivity) => a.type === 'BUY' || a.type === 'SELL';

/** The currencies the trades need rates for. */
export const currenciesToConvert = (activities: TaxActivity[]): string[] => [
  ...new Set(
    activities
      .filter((a) => isTrade(a) && isForeign(a))
      .map((a) => majorCurrency(a.currency).currency),
  ),
];

/** Wealthfolio's rate for a day: the last on or before it, not more than a week older. */
export function rateOn(rates: AudRate[] | undefined, date: IsoDate): AudRate | null {
  const earliest = addDays(date, -RATE_MAX_AGE_DAYS);
  let best: AudRate | null = null;
  for (const r of rates ?? []) {
    if (r.date > date || r.date < earliest || !(r.rate > 0) || !Number.isFinite(r.rate)) continue;
    if (!best || r.date > best.date) best = r;
  }
  return best;
}

/** The rate for a trade and how sure it is, or null when there is none. */
function conversionFor(a: TaxActivity, fx: ForeignExchange): AudConversion | null {
  const { currency } = majorCurrency(a.currency);
  const market = rateOn(fx.rates[currency], a.date);
  // The rate saved on a trade converts to its account's currency, so it is only a rate to
  // Australian dollars in an AUD account. Wealthfolio applies it to pounds, not pence.
  const accountCurrency = fx.accountCurrency[a.accountId];
  const inAudAccount = !!accountCurrency && isAudCode(accountCurrency);
  const own = a.fxRate != null && a.fxRate > 0 && inAudAccount ? a.fxRate : null;
  const base = { currency };
  const early = a.date < TRANSLATION_RULES_START;
  if (own != null) {
    const far = market != null && Math.abs(own / market.rate - 1) > RATE_TOLERANCE + ROUNDING;
    const status: Status = early || far ? 'needs_review' : market ? 'confirmed' : 'estimated';
    return {
      ...base,
      rate: own,
      source: 'trade',
      status,
      ...(early
        ? { check: 'before_rules' as const }
        : far
          ? { check: 'rates_differ' as const }
          : !market && { check: 'nothing_to_compare' as const }),
      ...(market && { rateDate: market.date, marketRate: market.rate }),
    };
  }
  if (!market) return null;
  return {
    ...base,
    rate: market.rate,
    source: 'wealthfolio',
    rateDate: market.date,
    status: early ? 'needs_review' : 'estimated',
    ...(early && { check: 'before_rules' as const }),
  };
}

/**
 * The activities with foreign currency purchases and sales in Australian dollars, for every
 * calculation to use. Each amount is converted on its own; what was done is kept on the
 * activity. Anything with no rate stays as entered, which the calculations mark Needs review.
 */
export function convertTrades(
  activities: TaxActivity[],
  fx: ForeignExchange | undefined,
): TaxActivity[] {
  if (!fx) return activities;
  return activities.map((a) => {
    if (!isTrade(a) || !isForeign(a)) return a;
    const converted = conversionFor(a, fx);
    if (!converted) return a;
    const { perUnit } = majorCurrency(a.currency);
    const aud = (n: number | null) => (n == null ? null : n * perUnit * converted.rate);
    return {
      ...a,
      unitPrice: aud(a.unitPrice),
      amount: aud(a.amount),
      fee: aud(a.fee),
      tax: aud(a.tax),
      currency: 'AUD',
      converted,
    };
  });
}

export const rateText = (rate: number) =>
  rate.toLocaleString('en-AU', { maximumSignificantDigits: 5, useGrouping: false });

/** The rate used and where it came from, for the user's records. */
export function conversionText(c: AudConversion): string {
  const used = `Converted from ${c.currency} at ${rateText(c.rate)} Australian dollars, ${
    c.source === 'trade' ? 'the rate saved on the trade.' : `Wealthfolio's rate for ${c.rateDate}.`
  }`;
  switch (c.check) {
    case 'rates_differ':
      return `${used} Wealthfolio's rate for ${c.rateDate} is ${rateText(c.marketRate!)}, more than ${RATE_TOLERANCE * 100}% away: check the rate on the trade.`;
    case 'nothing_to_compare':
      return `${used} Wealthfolio has no rate near that day to check it against.`;
    case 'before_rules':
      return `${used} Trades before 1 July 2003 were converted under earlier rules, which are not applied: check the amount.`;
    default:
      return used;
  }
}

/** Interest in a foreign currency, used as entered: one Needs data item. */
export const interestIssue = (i: TaxActivity, fy: number): Issue => ({
  code: 'non_aud_currency',
  activityId: i.id,
  accountId: i.accountId,
  fy,
  message: `Interest in ${i.currency}: foreign currency conversion is not supported yet, so the amount is used as entered.`,
});
