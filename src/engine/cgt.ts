// Net capital gain for one taxpayer and one income year, following the method
// statement in ITAA 1997 s 102-5(1) as it applies to CGT events before 1 July 2027.
import { roundCents } from './money';
import { combine } from './review';
import type { Disposal, EntityType, ReviewReason, Status } from './types';

/** A gain going into the method statement. */
export interface GainItem {
  amount: number;
  discountable: boolean;
  status: Status;
  reasons?: ReviewReason[];
  /** Where it came from, for the audit trail. */
  ref: string;
}

export interface NetCapitalGainInput {
  /** Disposals already filtered to this taxpayer and income year. */
  disposals: Disposal[];
  /**
   * Capital gains attributed by trusts (AMMA statements), already grossed up:
   * a discounted trust gain enters at twice the distributed amount (s 115-215(3)).
   */
  trustGains?: GainItem[];
  /** Net capital losses carried forward from earlier years (s 102-15). */
  priorYearLosses: number;
  priorYearLossesStatus?: Status;
  priorYearLossesReasons?: ReviewReason[];
  entity: EntityType;
}

export interface NetCapitalGainResult {
  /** 18H: total current year capital gains, before losses and discount. */
  totalCurrentYearGains: number;
  currentYearLosses: number;
  currentYearLossesApplied: number;
  priorYearLossesApplied: number;
  discountableAfterLosses: number;
  nonDiscountableAfterLosses: number;
  discountPercentage: number;
  discountAmount: number;
  /** 18A: net capital gain. */
  netCapitalGain: number;
  /** 18V: net capital losses carried forward to later income years. */
  lossesCarriedForward: number;
  status: Status;
  reasons?: ReviewReason[];
}

/**
 * CGT discount percentage for CGT events before 1 July 2027, s 115-100:
 * 50% for individuals and trusts, 33⅓% for complying super funds. Companies get
 * none (s 115-10).
 */
export function discountPercentage(entity: EntityType): number {
  switch (entity) {
    case 'individual':
    case 'trust':
      return 0.5;
    case 'smsf':
    case 'super_member_direct':
      return 1 / 3;
    case 'company':
      return 0;
  }
}

/**
 * Apply `losses` to the gains, mutating their amounts. Order: gains that cannot be
 * discounted first, then discountable gains, largest first within each. s 102-5(1)
 * step 1 lets the taxpayer choose the order; this order leaves the most gain to be
 * discounted (ATO Guide to capital gains tax, "Applying capital losses").
 */
function applyLosses(gains: GainItem[], losses: number): number {
  let remaining = losses;
  const order = [...gains].sort((a, b) =>
    a.discountable === b.discountable ? b.amount - a.amount : a.discountable ? 1 : -1,
  );
  for (const g of order) {
    if (remaining <= 0) break;
    const used = Math.min(g.amount, remaining);
    g.amount -= used;
    remaining -= used;
  }
  return losses - remaining;
}

export function netCapitalGain(input: NetCapitalGainInput): NetCapitalGainResult {
  const gains: GainItem[] = [];
  let currentYearLosses = 0;
  const figures: { status: Status; reasons?: ReviewReason[] }[] = [];

  for (const d of input.disposals) {
    figures.push(d);
    if (d.gainOrLoss > 0) {
      gains.push({
        amount: d.gainOrLoss,
        discountable: d.discountEligible,
        status: d.status,
        ref: d.activityId,
      });
    } else if (d.gainOrLoss < 0) {
      currentYearLosses += -d.gainOrLoss;
    }
  }
  for (const g of input.trustGains ?? []) {
    figures.push(g);
    if (g.amount > 0) gains.push({ ...g });
  }

  const totalCurrentYearGains = gains.reduce((t, g) => t + g.amount, 0);

  // Step 1: current year capital losses.
  const currentYearLossesApplied = applyLosses(gains, currentYearLosses);
  // Step 2: net capital losses from earlier years (s 102-5(1) step 2, s 102-15).
  const priorYearLossesApplied = applyLosses(gains, input.priorYearLosses);
  if (input.priorYearLosses > 0)
    figures.push({
      status: input.priorYearLossesStatus ?? 'confirmed',
      reasons: input.priorYearLossesReasons,
    });

  // Step 3: discount the remaining discountable gains (s 115-100).
  const discountableAfterLosses = gains
    .filter((g) => g.discountable)
    .reduce((t, g) => t + g.amount, 0);
  const nonDiscountableAfterLosses = gains
    .filter((g) => !g.discountable)
    .reduce((t, g) => t + g.amount, 0);
  const pct = discountPercentage(input.entity);
  const discountAmount = discountableAfterLosses * pct;

  // Steps 4-5: small business concessions do not apply; the rest is the net capital gain.
  const net = discountableAfterLosses - discountAmount + nonDiscountableAfterLosses;

  // Unused losses carry forward (s 102-10, s 102-15).
  const lossesCarriedForward =
    currentYearLosses - currentYearLossesApplied + (input.priorYearLosses - priorYearLossesApplied);

  return {
    totalCurrentYearGains: roundCents(totalCurrentYearGains),
    currentYearLosses: roundCents(currentYearLosses),
    currentYearLossesApplied: roundCents(currentYearLossesApplied),
    priorYearLossesApplied: roundCents(priorYearLossesApplied),
    discountableAfterLosses: roundCents(discountableAfterLosses),
    nonDiscountableAfterLosses: roundCents(nonDiscountableAfterLosses),
    discountPercentage: pct,
    discountAmount: roundCents(discountAmount),
    netCapitalGain: roundCents(net),
    lossesCarriedForward: roundCents(lossesCarriedForward),
    ...combine(figures),
  };
}
