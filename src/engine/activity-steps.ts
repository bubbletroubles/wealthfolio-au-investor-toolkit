// What each Wealthfolio activity does to parcels, and the values read from it (design spec,
// "CGT parcels").
import type { TaxActivity } from './types';

/** Core subtypes that move the cost base (Wealthfolio portfolio-engine-rules R7.4). */
export const SUBTYPE_RETURN_OF_CAPITAL = 'RETURN_OF_CAPITAL';
export const SUBTYPE_NOTIONAL_DISTRIBUTION = 'NOTIONAL_DISTRIBUTION';
export const SUBTYPE_DRIP = 'DRIP';

export type Step = 'add' | 'cost' | 'split' | 'sell' | 'transfer_out' | 'transfer_in' | 'ignore';

export function stepOf(a: TaxActivity): Step {
  switch (a.type) {
    case 'BUY':
      return 'add';
    case 'SELL':
      return 'sell';
    case 'SPLIT':
      return 'split';
    case 'TRANSFER_OUT':
      return 'transfer_out';
    case 'TRANSFER_IN':
      return 'transfer_in';
    case 'DIVIDEND':
      if (a.subtype === SUBTYPE_DRIP) return 'add';
      if (a.subtype === SUBTYPE_RETURN_OF_CAPITAL) return 'cost';
      return 'ignore';
    case 'ADJUSTMENT':
      if (a.subtype === SUBTYPE_RETURN_OF_CAPITAL || a.subtype === SUBTYPE_NOTIONAL_DISTRIBUTION)
        return 'cost';
      return 'ignore';
    default:
      return 'ignore';
  }
}

/**
 * Same-day order: additions, cost base adjustments, splits, sales, then
 * transfers out before transfers in so a same-day pair finds its units.
 */
export const STEP_ORDER: Record<Step, number> = {
  add: 0,
  cost: 1,
  split: 2,
  sell: 3,
  transfer_out: 4,
  transfer_in: 5,
  ignore: 6,
};

/**
 * Value of the units in a BUY, SELL or transfer row, excluding the fee:
 * quantity × price, else the amount. Wealthfolio's `amount` on a trade can already
 * include the fee (a BUY of 10 × $50.00 with a $9.50 fee can have amount $509.50), and
 * core's cost basis is quantity × price + fee, so the amount is only a fallback.
 */
export function unitsValue(a: TaxActivity): number | null {
  if (a.quantity != null && a.unitPrice != null) return Math.abs(a.quantity * a.unitPrice);
  if (a.amount != null) return Math.abs(a.amount);
  return null;
}

/** Fee to add to cost (BUY) or subtract from proceeds (SELL): zero when only the amount is known, since it may already include the fee. */
export function feeOutsideValue(a: TaxActivity): number {
  return a.quantity != null && a.unitPrice != null ? Math.abs(a.fee ?? 0) : 0;
}

export function holdingKey(accountId: string, assetId: string): string {
  return `${accountId}|${assetId}`;
}

/** The unit change an activity makes, given the units held just before it. */
export function unitDelta(a: TaxActivity, held: number): number | null {
  const q = Math.abs(a.quantity ?? 0);
  switch (a.type) {
    case 'BUY':
    case 'TRANSFER_IN':
      return q;
    case 'DIVIDEND':
      return a.subtype === SUBTYPE_DRIP ? q : 0;
    case 'SELL':
    case 'TRANSFER_OUT':
      return -q;
    case 'SPLIT': {
      // SPLIT carries the ratio in amount (Wealthfolio R1.5), as in parcels.ts.
      const ratio = a.amount ?? a.quantity;
      return ratio != null && ratio > 0 ? held * ratio - held : null;
    }
    default:
      return 0;
  }
}
