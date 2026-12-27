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
import type { PaymentExDate } from './ex-dates';
import { combine, type Reviewed } from './review';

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

interface Payment {
  id: string;
  date: IsoDate;
}

/** When a holding paid something in another currency, which isn't converted to dollars. */
function foreignPayments(activities: TaxActivity[]): (assetId: string) => Payment[] {
  const days = new Map<string, Payment[]>();
  for (const a of activities)
    if (a.type === 'DIVIDEND' && a.assetId && isUnconverted(a, false))
      days.set(a.assetId, [...(days.get(a.assetId) ?? []), { id: a.id, date: a.date }]);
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

export interface OldPrice {
  /** The last close, less what each unit was paid since. */
  price: number;
  quote: PriceQuote;
  paidPerUnit: number;
  /** Needs review while the details giving a payment's ex-date are. */
  review: Reviewed;
}

/** What has happened to the holdings, in every account of the taxpayer's, not only those shown. */
export interface HoldingHistory {
  activities: TaxActivity[];
  income: IncomeLine[];
  /** Ex-dates by payment, where known (paymentExDates). */
  exDates?: ReadonlyMap<string, PaymentExDate>;
}

/**
 * The last price before a date, however old, less the dividends and returns of capital paid on each
 * unit since: they are no longer in the units. A price already falls for a payment on its ex-date, so
 * only one with a later ex-date is taken off, shared by the units held then; where the ex-date isn't
 * known, the payment date stands in for it. Null when there is no price, or it can't be used: the
 * units were split since, or a payment to take off is in another currency.
 */
export function oldPriceLookup({
  activities,
  income,
  exDates,
  prices,
}: UnpricedInput & HoldingHistory): (assetId: string, date: IsoDate) => OldPrice | null {
  const holdings = byHolding(stepsOf(activities));
  const foreign = foreignPayments(activities);
  return (assetId, to) => {
    const quote = lastPrice(prices[assetId], to);
    if (!quote) return null;
    // Nothing since can change a holding the user says is worthless.
    if (quote.close === 0)
      return { price: 0, quote, paidPerUnit: 0, review: { status: 'confirmed' } };
    const own = holdings.get(assetId) ?? [];
    if (own.some((s) => s.a.type === 'SPLIT' && s.date > quote.date && s.date <= to)) return null;
    // One payment by the company is an activity in each account that held it, and only some may
    // have the ex-date saved: those of a day are taken together.
    const paid = [
      ...own
        .filter((s) => isReturn(s.a))
        .map((s) => ({ id: s.a.id, date: s.date, amount: Math.abs(s.a.amount ?? 0) })),
      ...income
        .filter((l) => l.assetId === assetId)
        .map((l) => ({ id: l.activityId, date: l.paymentDate, amount: l.cashAud })),
      ...foreign(assetId).map((f) => ({ ...f, amount: null })),
    ].filter((p) => p.date > quote.date && p.date <= to);
    const unitsBefore = (day: IsoDate) => {
      const held = new Map<string, number>();
      let units = 0;
      for (const { a, date, paired } of own) {
        if (date >= day) break;
        const before = held.get(a.accountId) ?? 0;
        const delta = unitDelta(a, before) ?? 0;
        held.set(a.accountId, before + delta);
        if (!paired) units += delta;
      }
      return units;
    };
    let paidPerUnit = 0;
    const reviews: Reviewed[] = [];
    for (const day of new Set(paid.map((p) => p.date))) {
      const payments = paid.filter((p) => p.date === day);
      const known = payments.flatMap((p) => exDates?.get(p.id) ?? []);
      // Details still matching their activity before any that don't.
      const ex = known.find((e) => e.status !== 'needs_review') ?? known[0];
      if (ex) reviews.push(ex);
      if (ex && ex.date <= quote.date) continue;
      if (payments.some((p) => p.amount == null)) return null;
      const total = payments.reduce((t, p) => t + (p.amount ?? 0), 0);
      // Units entered in Wealthfolio only after the ex-date were still paid for.
      const units = [ex?.date ?? day, day].map(unitsBefore).find((n) => n > UNIT_EPSILON);
      if (units != null) paidPerUnit += total / units;
    }
    return {
      price: Math.max(0, quote.close - paidPerUnit),
      quote,
      paidPerUnit,
      review: combine(reviews),
    };
  };
}

/** What a report says of a holding valued at an old price. */
export const oldPriceText = ({ quote, paidPerUnit, review }: OldPrice, date: IsoDate): string =>
  `No price on or within ${PRICE_MAX_AGE_DAYS} days before ${date}, so it is valued at the last price, from ${quote.date}${paidPerUnit > 0 ? `, less $${paidPerUnit.toFixed(4)} a unit paid since` : ''}. If that is wrong, add a price in Wealthfolio ($0 if it is now worthless).${review.status === 'needs_review' ? ' It depends on a payment whose saved dates need checking.' : ''}`;
