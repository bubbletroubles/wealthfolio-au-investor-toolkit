// Unrealised CGT report (design spec, "Portfolio reports"): open parcels at market value,
// with the tax cost base (AMIT changes applied), the first day a sale gets the 12-month
// discount, and the estimated taxable gain if sold on the date. An estimate for planning,
// not a CGT event. For a date on or after 1 July 2027 it follows the CGT changes from the
// Treasury Laws Amendment (Tax Reform No. 1) Act 2026 (design spec, "CGT changes from
// 1 July 2027"), except CPI indexation, which needs the ABS series the add-on doesn't read yet.
import {
  cgtRulesFor,
  type CgtRules,
  FOREIGN_RESIDENT_DISCOUNT_END,
  isForeignResidentIndividual,
  resetCostBase,
  laterAdjustments,
  splitPost2027Gain,
  unitsAtTransition,
} from './cgt-2027';
import { isPreCgt, NOTE_PRE_CGT_K6 } from './cgt-1985';
import { indexedCostBase } from './cpi';
import { POST_2027_START } from './dates';
import { discountToday } from './discount-wording';
import { discountEligibleFrom, discountTest, requiresPost2027Rules } from './discount';
import { roundCents, UNIT_EPSILON } from './money';
import { missingPriceReason, priceText, quoteOn, type PriceQuote } from './prices';
import { becauseOf, combine, noFix, reasonsOf, uniqueReasons, withReasons } from './review';
import { worstStatus } from './status';
import { TRANSITION_DATE } from './transition';
import type {
  CostAdjustment,
  IsoDate,
  Issue,
  Parcel,
  ReviewReason,
  Status,
  Taxpayer,
} from './types';
import { type HoldingHistory, type OldPrice, oldPriceLookup, oldPriceText } from './unpriced';

/** Which CGT rules decide a parcel's estimated taxable gain. */
export type UnrealisedRule =
  /** Sale before 1 July 2027, or a taxpayer the 2027 changes don't reach (super funds, companies). */
  | 'current'
  /**
   * Held at 30 June 2027 by an individual or trust: deemed sale that day (Subdiv 112-E), the
   * deferred gain discounted if held 12 months to the sale.
   */
  | 'deemed_sale'
  /** From 1 July 2027, a foreign-resident individual: no deemed sale (s 112-155(1)(d)), no discount, no indexation. */
  | 'foreign_resident'
  /** Bought on or after 1 July 2027: no discount; indexed after 12 months (s 110-36(1A)). */
  | 'post_2027_purchase'
  /**
   * Bought before 20 September 1985: the gain to 30 June 2027 is disregarded (s 104-10(5)),
   * and from 1 July 2027 the cost base is the market value then (s 112-175).
   */
  | 'pre_cgt';

export interface UnrealisedRow {
  parcelId: string;
  accountId: string;
  assetId: string;
  symbol: string | null;
  acquired: IsoDate;
  units: number;
  costBase: number;
  /** Null when there is no price on or just before the date. */
  price: number | null;
  marketValue: number;
  /** marketValue - costBase. */
  gain: number;
  /** First day a sale gets the discount (s 115-25(1)); from 1 July 2027 also the deemed sale test. */
  discountEligibleFrom: IsoDate;
  discountEligibleNow: boolean;
  /** What the discount covers and from when, in words (discountToday). */
  discount: string;
  rule: UnrealisedRule;
  /** Deemed sale only: 30 June 2027 value less the cost base at that date (s 112-160). */
  deferredGain: number | null;
  /** Deemed sale, or a pre-CGT parcel from 1 July 2027: the gain after 30 June 2027 (not indexed here). */
  post2027Gain: number | null;
  /**
   * The gain that would count if sold on the date: the discount applied where the rules
   * allow it, before capital losses from other parcels. A loss is shown as a negative.
   */
  estimatedTaxableGain: number;
  status: Status;
  /** Why it needs review, while it does (design spec, "Why a figure needs review"). */
  reasons?: ReviewReason[];
  notes: string[];
}

export interface UnrealisedReport {
  asOf: IsoDate;
  rows: UnrealisedRow[];
  totals: {
    costBase: number;
    marketValue: number;
    gain: number;
    estimatedTaxableGain: number;
    status: Status;
    reasons?: ReviewReason[];
  };
}

export interface UnrealisedOptions {
  /** The taxpayer's entity and residency decide the discount and the 2027 rules. */
  taxpayer: Pick<Taxpayer, 'entity' | 'residency'>;
  /** Needs data items, so a row in review links to the one asking for its 30 June 2027 value. */
  issues?: Issue[];
  /** 30 June 2027 values per unit saved in the Parcels tab, by asset id (Subdiv 112-E). */
  transitionValues?: Record<string, { valuePerUnitAud: number; status: Status }>;
  /**
   * The holdings' activities and income, which say whether an old price can still be used (design
   * spec, "Holdings with no recent price"). Without them only a recent price is.
   */
  history?: HoldingHistory;
  /** CPI index numbers by quarter (CPI_INDEX, the bundled table, when left out). */
  cpi?: Readonly<Record<string, number>>;
}

const NOTE_NO_TRANSITION =
  'No 30 June 2027 value, so the deemed sale (Subdiv 112-E) cannot be worked out; no discount is applied.';
const NOTE_NO_TRANSITION_PRE_CGT =
  'No 30 June 2027 value, so the reset cost base (s 112-175) cannot be worked out; the gain shown is from the purchase cost.';
const NOTE_FOREIGN_RESIDENT =
  'Bought by 8 May 2012: a foreign resident keeps part of the discount for the gain up to then (s 115-115), which needs the 8 May 2012 value; no discount is applied here.';
const NOTE_INDEXATION =
  'The CPI for this quarter is not in the add-on yet, so the gain after 1 July 2027 is not indexed (s 110-36(1A)) and may be too high.';

/**
 * The gain over a cost base indexed to `asOf` (indexedCostBase: the first amount from the
 * quarter of `from`, each later increase from its own, reductions not indexed). A loss is
 * worked out on the unindexed `cost` (s 110-36(1A) is for working out a gain).
 */
function indexedGain(
  value: number,
  cost: number,
  first: number,
  from: IsoDate,
  adjustments: readonly CostAdjustment[],
  asOf: IsoDate,
  full: boolean,
  cpi: Readonly<Record<string, number>> | undefined,
) {
  const ix = indexedCostBase(first, from, adjustments, asOf, full, cpi);
  const gain = value > ix.costBase ? value - ix.costBase : value < cost ? value - cost : 0;
  return { gain, known: ix.known, costBase: ix.costBase };
}

/** Open parcels valued on a date (design spec, "Unrealised CGT report"). */
export function unrealisedReport(
  parcels: Parcel[],
  prices: Record<string, PriceQuote[]>,
  asOf: IsoDate,
  options: UnrealisedOptions,
): UnrealisedReport {
  const rules = cgtRulesFor(options.taxpayer);
  const { history } = options;
  const oldPrice = history ? oldPriceLookup({ ...history, prices }) : () => null;
  const rows = parcels
    .filter((p) => p.units > UNIT_EPSILON && p.acquired <= asOf)
    .map((p) => {
      const r = row(p, prices, asOf, rules, options, oldPrice);
      return { ...r, discount: discountCover(r, asOf, rules) };
    })
    .sort(
      (a, b) =>
        (a.symbol ?? a.assetId).localeCompare(b.symbol ?? b.assetId) ||
        a.acquired.localeCompare(b.acquired),
    );
  return {
    asOf,
    rows,
    totals: unrealisedTotals(rows),
  };
}

/**
 * What the discount covers, as the Parcels page says it, except where the 30 June 2027 value
 * decides it: without the value the gain to then isn't known, and with no gain to then there is
 * nothing to discount (s 112-160(3), s 102-5 step 5).
 */
function discountCover(r: Omit<UnrealisedRow, 'discount'>, asOf: IsoDate, rules: CgtRules): string {
  const reset = r.rule === 'pre_cgt' && requiresPost2027Rules(asOf);
  if ((r.rule === 'deemed_sale' && r.deferredGain == null) || (reset && r.post2027Gain == null))
    return 'Needs the 30 June 2027 value';
  if (r.rule === 'deemed_sale' && r.deferredGain! <= 0) return 'None (no gain to 30 June 2027)';
  return discountToday(r.acquired, asOf, rules).short;
}

/** The total of some of the report's rows: all of them, or those a filter leaves on screen. */
export function unrealisedTotals(rows: UnrealisedRow[]): UnrealisedReport['totals'] {
  const total = (k: 'costBase' | 'marketValue' | 'gain' | 'estimatedTaxableGain') =>
    roundCents(rows.reduce((s, r) => s + r[k], 0));
  return {
    costBase: total('costBase'),
    marketValue: total('marketValue'),
    gain: total('gain'),
    estimatedTaxableGain: total('estimatedTaxableGain'),
    ...withReasons(combine(rows)),
  };
}

function row(
  p: Parcel,
  prices: Record<string, PriceQuote[]>,
  asOf: IsoDate,
  rules: CgtRules,
  options: UnrealisedOptions,
  oldPrice: (assetId: string, date: IsoDate) => OldPrice | null,
): Omit<UnrealisedRow, 'discount'> {
  // With no recent price, the last one (design spec, "Holdings with no recent price").
  const recent = quoteOn(prices[p.assetId], asOf);
  const old = recent ? null : oldPrice(p.assetId, asOf);
  const quote = recent ?? old?.quote ?? null;
  const price = recent?.close ?? old?.price ?? null;
  const marketValue = price == null ? 0 : p.units * price;
  const gain = marketValue - p.costBase;
  const from = discountEligibleFrom(p.acquired);
  // s 115-25(1) and, for the deemed sale, s 112-155(1)(b) / s 112-160(3)(c): 12 months to the sale.
  const heldTwelveMonths = discountTest(p.acquired, asOf).eligible;
  const notes: string[] = [];
  let status: Status = worstStatus(p.status, ...p.adjustments.map((a) => a.status), 'estimated');
  let reasons = reasonsOf(p, ...p.adjustments);
  /** Needs review, with a note in the report and the reason behind it. */
  const flag = (note: string, why: ReviewReason[]) => {
    status = 'needs_review';
    notes.push(note);
    reasons = uniqueReasons(reasons, why);
  };
  /** No 30 June 2027 value: the Needs data item asking for one, when there is one. */
  const noTransition = (note: string) => {
    const item = options.issues?.find(
      (i) => i.code === 'transition_value_missing' && i.assetId === p.assetId,
    );
    flag(note, item ? becauseOf(item) : noFix(note, p.assetId));
  };
  const savedReview = (saved: { status: Status }) => {
    status = worstStatus(status, saved.status);
    if (saved.status === 'needs_review')
      reasons = uniqueReasons(
        reasons,
        noFix('The saved 30 June 2027 value needs checking.', p.assetId),
      );
  };
  if (price == null) {
    const missing = missingPriceReason(prices[p.assetId], p.assetId, asOf);
    flag(missing.message, [missing]);
  }
  if (old) {
    notes.push(oldPriceText(old, asOf));
    status = worstStatus(status, old.review.status);
    reasons = uniqueReasons(reasons, old.review.reasons ?? []);
  }
  if (quote?.converted) notes.push(priceText(quote));
  if (
    isForeignResidentIndividual(options.taxpayer) &&
    !isPreCgt(p.acquired) &&
    p.acquired <= FOREIGN_RESIDENT_DISCOUNT_END &&
    heldTwelveMonths &&
    gain > 0
  )
    flag(NOTE_FOREIGN_RESIDENT, noFix(NOTE_FOREIGN_RESIDENT, p.assetId));
  const base = {
    parcelId: p.id,
    accountId: p.accountId,
    assetId: p.assetId,
    symbol: p.symbol,
    acquired: p.acquired,
    units: p.units,
    costBase: roundCents(p.costBase),
    price,
    marketValue: roundCents(marketValue),
    gain: roundCents(gain),
    discountEligibleFrom: from,
  };
  /** The 30 June 2027 close, for a holding with no saved value, with its rate in the notes. */
  const transitionClose = (): number | null => {
    const q = quoteOn(prices[p.assetId], TRANSITION_DATE);
    if (q?.converted && q.date !== quote?.date) notes.push(priceText(q));
    return q?.close ?? null;
  };
  const discounted = (g: number) => (g > 0 ? g * (1 - rules.discountRate) : g);

  // Bought before 20 September 1985, for every kind of taxpayer (s 112-175 and s 104-10(5)
  // don't depend on the entity).
  if (isPreCgt(p.acquired)) {
    notes.push(NOTE_PRE_CGT_K6);
    // Before 1 July 2027 a sale's gain or loss is disregarded (s 104-10(5)(a)).
    if (!requiresPost2027Rules(asOf)) {
      return {
        ...base,
        discountEligibleNow: false,
        rule: 'pre_cgt',
        deferredGain: null,
        post2027Gain: null,
        estimatedTaxableGain: 0,
        ...withReasons({ status, reasons }),
        notes,
      };
    }
    // Deemed sale just before 1 July 2027 at market value, its gain disregarded, and
    // reacquisition on 1 July 2027 for that amount (s 112-175(2), (3)(a) and notes 3-4). The
    // discount and indexation then count from 1 July 2027, as for a purchase that day.
    const saved = options.transitionValues?.[p.assetId];
    const valuePerUnit = saved?.valuePerUnitAud ?? transitionClose();
    if (valuePerUnit == null) {
      noTransition(NOTE_NO_TRANSITION_PRE_CGT);
      return {
        ...base,
        discountEligibleNow: false,
        rule: 'pre_cgt',
        deferredGain: null,
        post2027Gain: null,
        estimatedTaxableGain: roundCents(gain),
        ...withReasons({ status, reasons }),
        notes,
      };
    }
    if (saved) savedReview(saved);
    const transitionValue = unitsAtTransition(p) * valuePerUnit;
    const resetBase = resetCostBase(p, transitionValue);
    const twelveMonths = discountTest(POST_2027_START, asOf).eligible;
    // Individuals and trusts: no discount for an asset acquired from 1 July 2027, and the
    // reset cost base indexed from 1 July 2027 (s 115-100 as amended, s 110-36(1A)); held since
    // 1985, so 12 months' ownership is met (s 114-10(9)). Super funds keep the discount
    // (s 115-100(b)); companies get neither.
    const discountNow = !rules.post2027Regime && rules.discountRate > 0 && twelveMonths;
    const ix = rules.indexation
      ? indexedGain(
          marketValue,
          resetBase,
          transitionValue,
          POST_2027_START,
          laterAdjustments(p),
          asOf,
          true,
          options.cpi,
        )
      : { gain: marketValue - resetBase, known: true };
    if (!ix.known && ix.gain > 0) notes.push(NOTE_INDEXATION);
    const post2027Gain = ix.gain;
    return {
      ...base,
      // Reacquired on 1 July 2027 (s 112-175(2)(b), note 4).
      discountEligibleFrom: discountEligibleFrom(POST_2027_START),
      discountEligibleNow: discountNow,
      rule: 'pre_cgt',
      deferredGain: null,
      post2027Gain: roundCents(post2027Gain),
      estimatedTaxableGain: roundCents(discountNow ? discounted(post2027Gain) : post2027Gain),
      ...withReasons({ status, reasons }),
      notes,
    };
  }

  // Before 1 July 2027, and always for super funds and companies: s 115-100 as it stands.
  // A foreign resident has no deemed sale (s 112-155(1)(d)).
  const foreign = requiresPost2027Rules(asOf) && rules.post2027Regime && !rules.indexation;
  if (!requiresPost2027Rules(asOf) || !rules.post2027Regime || foreign) {
    // A foreign resident, individual or trust, gets no discount from 1 July 2027 (s 115-100(aa), (ab)).
    const discountNow = !foreign && heldTwelveMonths && rules.discountRate > 0;
    return {
      ...base,
      discountEligibleNow: discountNow,
      rule: foreign ? 'foreign_resident' : 'current',
      deferredGain: null,
      post2027Gain: null,
      estimatedTaxableGain: roundCents(discountNow ? discounted(gain) : gain),
      ...withReasons({ status, reasons }),
      notes,
    };
  }

  // Bought on or after 1 July 2027: no discount (s 115-100 as amended); indexed after 12
  // months from the quarter of purchase (s 110-36(1A), s 114-10).
  if (requiresPost2027Rules(p.acquired)) {
    const ix =
      rules.indexation && heldTwelveMonths
        ? indexedGain(
            marketValue,
            p.costBase,
            p.costBase - p.adjustments.reduce((t, a) => t + a.amountAud, 0),
            p.acquired,
            p.adjustments,
            asOf,
            false,
            options.cpi,
          )
        : { gain, known: true };
    if (!ix.known && ix.gain > 0) notes.push(NOTE_INDEXATION);
    return {
      ...base,
      discountEligibleNow: false,
      rule: 'post_2027_purchase',
      deferredGain: null,
      post2027Gain: null,
      estimatedTaxableGain: roundCents(ix.gain),
      ...withReasons({ status, reasons }),
      notes,
    };
  }

  // Deemed sale and reacquisition at 30 June 2027 (s 112-155, s 112-165): a deferred gain
  // (s 112-160) and a post-2027 gain. Both need 12 months' ownership, counted from the
  // purchase: the deferred gain for the discount (s 112-160(3)(c)), the other for indexation
  // (s 114-10(9)).
  const saved = options.transitionValues?.[p.assetId];
  const valuePerUnit = saved?.valuePerUnitAud ?? transitionClose();
  if (valuePerUnit == null) {
    noTransition(NOTE_NO_TRANSITION);
    return {
      ...base,
      discountEligibleNow: false,
      rule: 'deemed_sale',
      deferredGain: null,
      post2027Gain: null,
      estimatedTaxableGain: roundCents(gain),
      ...withReasons({ status, reasons }),
      notes,
    };
  }
  if (saved) savedReview(saved);
  const ix =
    rules.indexation && heldTwelveMonths
      ? indexedCostBase(
          unitsAtTransition(p) * valuePerUnit,
          POST_2027_START,
          laterAdjustments(p),
          asOf,
          true,
          options.cpi,
        )
      : { costBase: undefined, known: true };
  const discountRate = heldTwelveMonths ? rules.discountRate : 0;
  const split = splitPost2027Gain(p, valuePerUnit, marketValue, discountRate, ix.costBase);
  if (!ix.known && split.post2027Gain > 0) notes.push(NOTE_INDEXATION);
  return {
    ...base,
    discountEligibleNow: split.deferredGain > 0 && discountRate > 0,
    rule: 'deemed_sale',
    deferredGain: roundCents(split.deferredGain),
    post2027Gain: roundCents(split.post2027Gain),
    estimatedTaxableGain: roundCents(split.taxable),
    ...withReasons({ status, reasons }),
    notes,
  };
}
