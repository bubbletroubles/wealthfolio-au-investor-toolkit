// The CGT changes from 1 July 2027 (Treasury Laws Amendment (Tax Reform No. 1) Act 2026;
// design spec, "CGT changes from 1 July 2027"): who they reach, and the split of a gain on
// an asset held at 30 June 2027 into a deferred gain and a post-2027 gain. CPI indexation
// itself is Phase 2: callers learn when it would change the figure.
import { discountPercentage } from './cgt';
import { parseIsoDate, POST_2027_START } from './dates';
import { TRANSITION_DATE } from './transition';
import type { IsoDate, Parcel, Taxpayer } from './types';

export interface CgtRules {
  /**
   * s 115-100: 50% individuals and trusts (before 1 July 2027), 33 1/3% super funds, none for
   * companies. A foreign-resident individual gets none for gains after 8 May 2012 (s 115-105,
   * s 115-115); an earlier gain's share is left to the caller to flag.
   */
  discountRate: number;
  /**
   * Individuals and trusts get the deemed sale (s 112-155, s 112-165), lose the discount on
   * post-2027 gains and get indexation. Super funds keep the discount with no end date
   * (s 115-100(b)); companies are unchanged (Bills Digest No. 67, 2025-26).
   */
  post2027Regime: boolean;
  /** Indexation (s 110-36(1A)); foreign and temporary residents get none. */
  indexation: boolean;
}

export function cgtRulesFor(taxpayer: Pick<Taxpayer, 'entity' | 'residency'>): CgtRules {
  const post2027Regime = taxpayer.entity === 'individual' || taxpayer.entity === 'trust';
  return {
    discountRate: isForeignResidentIndividual(taxpayer) ? 0 : discountPercentage(taxpayer.entity),
    post2027Regime,
    indexation: post2027Regime && taxpayer.residency !== 'foreign_resident',
  };
}

/** s 115-105: the discount is reduced for an individual who was a foreign resident after 8 May 2012. */
export function isForeignResidentIndividual(
  taxpayer: Pick<Taxpayer, 'entity' | 'residency'>,
): boolean {
  return taxpayer.entity === 'individual' && taxpayer.residency === 'foreign_resident';
}

/** Last day a foreign resident's gain could still get the discount (s 115-115, item 1: 8 May 2012). */
export const FOREIGN_RESIDENT_DISCOUNT_END = '2012-05-08';

/** Calendar quarter number, for the indexation factor (s 960-275(1B): quarter of sale ÷ quarter incurred). */
export function quarterOf(date: IsoDate): number {
  const { y, m } = parseIsoDate(date);
  return y * 4 + Math.floor((m - 1) / 3);
}

export interface Post2027Split {
  /** 30 June 2027 value less the cost base at that date (s 112-160); not indexed. */
  deferredGain: number;
  /** Value on the sale date less the reset cost base (30 June 2027 value plus later adjustments). */
  post2027Gain: number;
  /**
   * The gain that counts: losses applied to deferred gains first, then post-2027 gains
   * (s 102-5 step 1 as amended), then the discount on what is left of the deferred gain
   * (s 112-160(3), s 102-5 step 5). Negative when the losses are bigger.
   */
  taxable: number;
  /**
   * Whether CPI indexation would change the post-2027 gain for a sale on this date: the
   * factor is 1 while the sale is in the quarter the reset cost base was incurred, the one
   * starting 1 July 2027 (s 960-270(2), s 960-275).
   */
  indexationNeeded: (saleDate: IsoDate) => boolean;
}

/**
 * The parcel's units at the end of 30 June 2027: its units now, undoing splits since then
 * (a split changes units, not cost base: s 112-25, ATO "Share splits and consolidations"),
 * so they match the 30 June 2027 price per unit.
 */
export function unitsAtTransition(parcel: Parcel): number {
  const later = (parcel.splits ?? [])
    .filter((s) => s.date > TRANSITION_DATE)
    .reduce((r, s) => r * s.ratio, 1);
  return parcel.units / later;
}

/**
 * Cost base adjustments that take effect after 30 June 2027, so belong to the reset cost
 * base. An AMIT adjustment takes effect at the end of the fund's income year (s 104-107B(4)),
 * whenever it is posted: a shortfall for the year ending 30 June 2027 posted in August is
 * part of the cost base at 30 June 2027.
 */
export function adjustmentsAfterTransition(parcel: Parcel): number {
  return later(parcel).reduce((s, a) => s + a.amountAud, 0);
}

/**
 * The cost base after the 30 June 2027 reset: the value then plus later adjustments in full,
 * in date order. A return of capital the historical cost base stopped at nil still lowers the
 * reset cost base by all of it. A reduction below nil is a gain when it happens (E4 s 104-70,
 * E10 s 104-107A(3), G1 s 104-135) and the cost base stays at nil, so a later increase starts
 * from nil, as the parcels apply them.
 */
export function resetCostBase(parcel: Parcel, transitionValue: number): number {
  const dated = later(parcel)
    .map((a, i) => ({ a, i, on: a.effective ?? a.date }))
    .sort((x, y) => (x.on < y.on ? -1 : x.on > y.on ? 1 : x.i - y.i));
  return dated.reduce(
    (base, { a }) => Math.max(0, base + (a.requestedAud ?? a.amountAud)),
    transitionValue,
  );
}

const later = (parcel: Parcel) =>
  parcel.adjustments.filter((a) => (a.effective ?? a.date) > TRANSITION_DATE);

/**
 * Splits the gain on a parcel held at 30 June 2027 and sold (or valued) from 1 July 2027,
 * for an individual or trust that held it 12 months or more at the sale (Subdiv 112-E).
 * valuePerUnit is the 30 June 2027 value; saleValue the proceeds for the parcel's units.
 * Cost base adjustments after 30 June 2027 belong to the reset cost base.
 */
export function splitPost2027Gain(
  parcel: Parcel,
  valuePerUnit: number,
  saleValue: number,
  discountRate: number,
): Post2027Split {
  const laterAdjustments = adjustmentsAfterTransition(parcel);
  const transitionValue = unitsAtTransition(parcel) * valuePerUnit;
  const deferredGain = transitionValue - (parcel.costBase - laterAdjustments);
  const post2027Gain = saleValue - resetCostBase(parcel, transitionValue);

  // Losses are never indexed (s 100-40(2)); they go to deferred gains first.
  let deferredLeft = Math.max(deferredGain, 0);
  let postLeft = Math.max(post2027Gain, 0);
  let losses = Math.max(-deferredGain, 0) + Math.max(-post2027Gain, 0);
  const fromDeferred = Math.min(losses, deferredLeft);
  deferredLeft -= fromDeferred;
  losses -= fromDeferred;
  const fromPost = Math.min(losses, postLeft);
  postLeft -= fromPost;
  losses -= fromPost;
  const taxable = deferredLeft * (1 - discountRate) + postLeft - losses;

  const baseQuarter = quarterOf(POST_2027_START);
  return {
    deferredGain,
    post2027Gain,
    taxable,
    indexationNeeded: (saleDate) => quarterOf(saleDate) > baseQuarter,
  };
}
