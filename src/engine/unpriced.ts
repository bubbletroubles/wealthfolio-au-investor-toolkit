// Valuing a holding on a day with no close in the week before it (design spec, "Holdings with no
// recent price"): a delisted or suspended share, or a gap in Wealthfolio's prices. Never used for
// the 30 June 2027 value, which tax is worked out from.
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
import type { PriceQuote } from './prices';
import type { IsoDate, TaxActivity } from './types';

/** An activity in the parcels' order, on the day it takes effect. */
export interface DatedStep {
  a: TaxActivity;
  date: IsoDate;
  /** One side of a transfer between two of the accounts covered. */
  paired: boolean;
}

/**
 * What a holding went on to pay from the day after a date until it was sold: sale proceeds,
 * dividends and returns of capital, less anything bought. Null when that can't stand in for its
 * value: it is still held, it had a price again before it was sold, or an amount isn't known.
 * Payments after the sale count too, until units are bought again.
 */
export function payoutLookup(
  steps: DatedStep[],
  income: IncomeLine[],
  prices: Record<string, PriceQuote[]>,
): (assetId: string, date: IsoDate) => number | null {
  const byAsset = new Map<string, DatedStep[]>();
  for (const s of steps) {
    if (!s.a.assetId) continue;
    const list = byAsset.get(s.a.assetId);
    if (list) list.push(s);
    else byAsset.set(s.a.assetId, [s]);
  }

  return (assetId, from) => {
    const held = new Map<string, number>();
    // Units in all the accounts. A transfer between them doesn't count as leaving.
    let units = 0;
    let closed: IsoDate | null = null;
    let boughtAgain: IsoDate | null = null;
    let paid = 0;
    for (const { a, date, paired } of byAsset.get(assetId) ?? []) {
      const before = held.get(a.accountId) ?? 0;
      const delta = unitDelta(a, before);
      if (delta == null || before + delta < -UNIT_EPSILON) return null;
      if (closed != null && delta > 0) {
        boughtAgain = date;
        break;
      }
      held.set(a.accountId, before + delta);
      if (!paired) units += delta;
      if (date <= from) continue;
      const adds = a.type === 'BUY' || a.type === 'TRANSFER_IN' || a.subtype === SUBTYPE_DRIP;
      const sells = a.type === 'SELL' || a.type === 'TRANSFER_OUT';
      const returned = a.type === 'DIVIDEND' && a.subtype === SUBTYPE_RETURN_OF_CAPITAL;
      if (!paired && (adds || sells || returned)) {
        if (isUnconverted(a, paired)) return null;
        const value = returned ? a.amount && Math.abs(a.amount) : unitsValue(a);
        if (value == null) return null;
        // As the report counts them: brokerage on top of a purchase, and off a sale.
        if (returned) paid += value;
        else if (sells) paid += value - feeOutsideValue(a);
        else paid -= value + (a.subtype === SUBTYPE_DRIP ? 0 : feeOutsideValue(a));
      }
      if (closed == null && isZeroUnits(units)) closed = date;
    }
    if (closed == null) return null;
    const sold = closed;
    if ((prices[assetId] ?? []).some((q) => q.close > 0 && q.date > from && q.date < sold))
      return null;
    for (const line of income)
      if (
        line.assetId === assetId &&
        line.paymentDate > from &&
        (boughtAgain == null || line.paymentDate < boughtAgain)
      )
        paid += line.cashAud;
    return paid >= 0 ? paid : null;
  };
}

/** Whether units were split after a price was set, so the price may be for the units before it. */
export const splitSince = (
  splits: readonly { date: IsoDate }[],
  priced: IsoDate,
  date: IsoDate,
): boolean => splits.some((s) => s.date > priced && s.date <= date);
