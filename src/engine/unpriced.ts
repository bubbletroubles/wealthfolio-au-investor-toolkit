// Valuing a holding on a day with no close in the week before it (design spec, "Holdings with no
// recent price"): a delisted or suspended share, or a gap in Wealthfolio's prices. Never used for
// the 30 June 2027 value, which tax is worked out from.
import { effectiveDate, orderActivities } from './activity-order';
import {
  feeOutsideValue,
  SUBTYPE_DRIP,
  SUBTYPE_RETURN_OF_CAPITAL,
  unitDelta,
  unitsValue,
} from './activity-steps';
import { isUnconverted } from './foreign-currency';
import type { IncomeLine } from './franking';
import { isZeroUnits, UNIT_EPSILON } from './money';
import { lastPrice, PRICE_MAX_AGE_DAYS, type PriceQuote } from './prices';
import { pairTransfers } from './transfers';
import type { IsoDate, TaxActivity } from './types';

/** An activity in the parcels' order, on the day it takes effect. */
export interface DatedStep {
  a: TaxActivity;
  date: IsoDate;
  /** One side of a transfer between two of the accounts covered. */
  paired: boolean;
}

/** The activities in the parcels' order and dates (activity-order.ts). */
export const stepsOf = (
  activities: TaxActivity[],
  pairs = pairTransfers(activities),
): DatedStep[] =>
  orderActivities(activities, pairs).map((a) => ({
    a,
    date: effectiveDate(a, pairs),
    paired: pairs.has(a.id),
  }));

export interface UnpricedInput {
  activities: TaxActivity[];
  income: IncomeLine[];
  prices: Record<string, PriceQuote[]>;
}

function byHolding(steps: DatedStep[]): Map<string, DatedStep[]> {
  const out = new Map<string, DatedStep[]>();
  for (const s of steps) {
    if (!s.a.assetId) continue;
    const list = out.get(s.a.assetId);
    if (list) list.push(s);
    else out.set(s.a.assetId, [s]);
  }
  return out;
}

/** When a holding paid something in another currency, which isn't converted to dollars. */
function foreignPayments(activities: TaxActivity[]): (assetId: string) => TaxActivity[] {
  const days = new Map<string, TaxActivity[]>();
  for (const a of activities)
    if (a.type === 'DIVIDEND' && a.assetId && isUnconverted(a, false))
      days.set(a.assetId, [...(days.get(a.assetId) ?? []), a]);
  return (assetId) => days.get(assetId) ?? [];
}

const isReturn = (a: TaxActivity) =>
  a.type === 'DIVIDEND' && a.subtype === SUBTYPE_RETURN_OF_CAPITAL;

export interface Payout {
  amount: number;
  /** Trades in it whose exchange rate needs review, so the value does too. */
  doubtful: TaxActivity[];
}

/**
 * What a holding went on to pay from the day after a date until it was sold: sale proceeds,
 * dividends and returns of capital, less anything bought. Null when that can't stand in for its
 * value: it is still held, it never had a price before the date (so nothing says it stopped
 * trading), it had one again before it was sold, or an amount isn't known in Australian dollars.
 * A payment after the sale is left out: it is a gain on the day it is paid, not a loss before it.
 */
export function payoutLookup(
  { activities, income, prices }: UnpricedInput,
  steps: DatedStep[] = stepsOf(activities),
  /** The activities in all the taxpayer's accounts, when these are only some of them. */
  everywhere: TaxActivity[] = activities,
): (assetId: string, date: IsoDate) => Payout | null {
  const ownMoves = pairTransfers(everywhere);
  const holdings = byHolding(steps);
  const foreign = foreignPayments(activities);
  return (assetId, from) => {
    // A $0 the user added says what it was worth then.
    if (!lastPrice(prices[assetId], from)?.close) return null;
    const held = new Map<string, number>();
    // Units in all the accounts. A transfer between them doesn't count as leaving.
    let units = 0;
    let sold: IsoDate | null = null;
    let amount = 0;
    const doubtful: TaxActivity[] = [];
    for (const { a, date, paired } of holdings.get(assetId) ?? []) {
      if (sold != null && date > sold) break;
      const before = held.get(a.accountId) ?? 0;
      const delta = unitDelta(a, before);
      if (delta == null || before + delta < -UNIT_EPSILON) return null;
      held.set(a.accountId, before + delta);
      if (!paired) units += delta;
      if (date <= from) continue;
      const trades = a.type === 'BUY' || a.type === 'SELL' || a.subtype === SUBTYPE_DRIP;
      const moves = a.type === 'TRANSFER_IN' || a.type === 'TRANSFER_OUT';
      if (!paired && (trades || moves || isReturn(a))) {
        // Moved to or from an account of theirs that isn't shown: not sold, whatever its value.
        if (ownMoves.has(a.id)) return null;
        if (isUnconverted(a, paired)) return null;
        if (a.converted?.status === 'needs_review') doubtful.push(a);
        const value = isReturn(a) ? a.amount && Math.abs(a.amount) : unitsValue(a);
        if (value == null) return null;
        // As the report counts them: brokerage on top of a purchase, and off a sale.
        if (isReturn(a)) amount += value;
        else if (a.type === 'SELL' || a.type === 'TRANSFER_OUT')
          amount += value - feeOutsideValue(a);
        else amount -= value + (a.subtype === SUBTYPE_DRIP ? 0 : feeOutsideValue(a));
      }
      if (isZeroUnits(units)) sold ??= date;
    }
    if (sold == null) return null;
    const end = sold;
    if (foreign(assetId).some((d) => d.date > from && d.date <= end)) return null;
    if ((prices[assetId] ?? []).some((q) => q.close > 0 && q.date > from && q.date < end))
      return null;
    for (const line of income)
      if (line.assetId === assetId && line.paymentDate > from && line.paymentDate <= end)
        amount += line.cashAud;
    return amount >= 0 ? { amount, doubtful } : null;
  };
}

/** Why a holding's last price can't be used, and the first day a newer one can be from. */
export interface OutdatedPrice {
  since: 'split' | 'paid';
  from: IsoDate;
}

/** What has happened to the holdings, in every account of the taxpayer's, not only those shown. */
export interface HoldingHistory {
  activities: TaxActivity[];
  income: IncomeLine[];
  /** Ex-dates by payment, where known (paymentExDates). */
  exDates?: ReadonlyMap<string, IsoDate>;
}

/**
 * The last price before a date, however old. Null when there is none, and why not when it can't be
 * used: the units were split since, or have paid something that was still in the price. How much of
 * a payment to take off can't be told from Wealthfolio, which doesn't say which units it was for, so
 * a newer price is asked for instead. A price falls for a payment on its ex-date, so one that went
 * ex by the day of the price doesn't count, nor does one with no amount: nothing is counted twice.
 */
export function oldPriceLookup({
  activities,
  income,
  exDates,
  prices,
}: UnpricedInput & HoldingHistory): (
  assetId: string,
  date: IsoDate,
) => PriceQuote | OutdatedPrice | null {
  const holdings = byHolding(stepsOf(activities));
  const foreign = foreignPayments(activities);
  return (assetId, to) => {
    const quote = lastPrice(prices[assetId], to);
    // Nothing since can change a holding the user says is worthless.
    if (!quote || quote.close === 0) return quote ?? null;
    const latest = (dates: IsoDate[]) =>
      dates
        .filter((d) => d > quote.date && d <= to)
        .sort()
        .at(-1);
    const own = holdings.get(assetId) ?? [];
    const split = latest(own.filter((s) => s.a.type === 'SPLIT').map((s) => s.date));
    const paid = latest(
      [
        ...own
          .filter((s) => isReturn(s.a) && s.a.amount)
          .map((s) => ({ id: s.a.id, date: s.date })),
        ...income
          .filter((l) => l.assetId === assetId && l.cashAud !== 0)
          .map((l) => ({ id: l.activityId, date: l.paymentDate })),
        ...foreign(assetId).filter((a) => a.amount),
      ]
        .filter((p) => !((exDates?.get(p.id) ?? p.date) <= quote.date))
        .map((p) => p.date),
    );
    // The later of the two: a price from that day on is after both.
    if (split && !(paid && paid > split)) return { since: 'split', from: split };
    return paid ? { since: 'paid', from: paid } : quote;
  };
}

/** What a report says of a holding valued at an old price. */
export const oldPriceText = (quote: PriceQuote, date: IsoDate): string =>
  `No price on or within ${PRICE_MAX_AGE_DAYS} days before ${date}, so it is valued at the last price, from ${quote.date}. If that is wrong, add a price in Wealthfolio ($0 if it is now worthless).`;
