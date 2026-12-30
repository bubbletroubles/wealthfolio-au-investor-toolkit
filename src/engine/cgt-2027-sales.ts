// CGT events from 1 July 2027 (design spec, "CGT changes from 1 July 2027"): the deemed sale at
// 30 June 2027 split from the gain after it (ITAA 1997 Subdiv 112-E), the gain categories of
// s 102-6, the end of the discount for individuals and trusts (s 115-100(aa), (ab)) and CPI
// indexation of the cost base (s 110-36(1A), s 960-275(1B)).
import { isZeroAmount } from './money';
import { isPreCgt } from './cgt-1985';
import { type CgtRules, resetCostBase, unitsAtTransition } from './cgt-2027';
import { CPI_INDEX, indexedCostBase } from './cpi';
import { POST_2027_START } from './dates';
import { discountTest } from './discount';
import { gainOrLoss } from './parcels';
import { becauseOf, combine, noFix, withReasons } from './review';
import { TRANSITION_DATE } from './transition';
import type { Disposal, Issue, Post2027Parts, ReviewReason, Status } from './types';

export interface Post2027Context {
  /** The CGT rules of the taxpayer who owns the account. */
  rulesFor: (accountId: string) => CgtRules;
  /** Saved 30 June 2027 values by asset (Transition snapshots). */
  transitionValues: ReadonlyMap<string, { valuePerUnitAud: number; status: Status }>;
  /** Needs data items, for the one asking for a missing 30 June 2027 value. */
  issues: readonly Issue[];
  /** CPI index numbers by quarter; the bundled table unless a test gives its own. */
  cpi?: Readonly<Record<string, number>>;
}

export const NOTE_DEEMED_SALE =
  'Held on 30 June 2027: treated as sold and bought back at its value that day (s 112-155, s 112-165). The gain to then is a deferred gain, discounted if held 12 months (s 112-160); the gain after it is worked from that value, indexed.';
export const NOTE_PRE_CGT_RESET =
  'Bought before 20 September 1985 (pre-CGT): treated as sold and bought back at its value on 30 June 2027, the gain to then disregarded (s 112-175).';
const NOTE_NO_VALUE =
  'No 30 June 2027 value recorded, so the gain is worked from the purchase cost, with no deferred gain or indexation: record the value in Parcels.';
const NOTE_CPI_MISSING =
  'The CPI for the quarter of the sale is not in the add-on yet, so the cost base is not indexed and the gain may be too high. Update the add-on once the ABS has published it.';
const NOTE_RETURN_AFTER_2027 =
  'From 1 July 2027 the cost base of units held on 30 June 2027 is their value that day (s 112-155, s 112-175), so a return of capital is a gain only once it exceeds that. The gain shown uses the purchase cost: check it.';
const NOTE_RIGHT_OVER_2027 =
  'You sold these units with this return of capital still to be paid, and held the right to it on 30 June 2027. Its value that day could make most of this a deferred gain (s 112-155), which can be discounted. The gain shown has no discount: check it with your tax agent.';
const NOTE_PRE_CGT_RIGHT_OVER_2027 =
  'Bought before 20 September 1985 (pre-CGT). You sold these units with this return of capital still to be paid, and held the right to it on 30 June 2027. The gain up to that day could be disregarded (s 112-175), so the gain shown may be too high: check it with your tax agent.';

/**
 * Applies the rules for CGT events from 1 July 2027 to each line that needs them, by the
 * rules of the taxpayer who owns the account. Earlier lines are returned unchanged.
 */
export function applyPost2027Rules(disposals: Disposal[], ctx: Post2027Context): Disposal[] {
  return disposals.map((d) => (d.disposed < POST_2027_START ? d : post2027Line(d, ctx)));
}

/**
 * A line's gains and losses as the method statement takes them: from 1 July 2027 the deferred
 * gain or loss to 30 June 2027 and the one after it (s 112-160(3), (4)), else the line's own.
 */
export function gainParts(
  d: Pick<Disposal, 'gainOrLoss' | 'discountEligible' | 'post2027'>,
): { amount: number; discountable: boolean; deferred: boolean }[] {
  const p = d.post2027;
  if (p?.deferred == null)
    return [{ amount: d.gainOrLoss, discountable: d.discountEligible, deferred: false }];
  return [
    { amount: p.deferred, discountable: p.deferredDiscountable, deferred: true },
    { amount: p.gain, discountable: d.discountEligible, deferred: false },
  ];
}

function post2027Line(d: Disposal, ctx: Post2027Context): Disposal {
  const rules = ctx.rulesFor(d.accountId);
  const cpi = ctx.cpi ?? CPI_INDEX;
  // Individuals and trusts get no discount for a CGT event from 1 July 2027 (s 115-100(aa),
  // (ab)); super funds keep theirs (s 115-100(b)) and companies never had one.
  const discountEligible = rules.post2027Regime ? false : d.discountEligible;
  const preCgt = isPreCgt(d.acquired);
  const heldAtTransition = d.acquired <= TRANSITION_DATE;
  // The deemed sale: pre-CGT assets for everyone (s 112-175); others for individuals and
  // trusts (s 112-155, s 112-165).
  const deemed = heldAtTransition && (preCgt || rules.post2027Regime);
  const plain: Post2027Parts = {
    deferred: null,
    deferredDiscountable: false,
    transitionValue: null,
    gain: d.gainOrLoss,
    costBase: d.costBase,
    indexationFactor: null,
  };
  const notes: string[] = [];
  const reasons: ReviewReason[] = [];
  let status: Status | undefined;

  // A return of capital paid after the units were sold (CGT event C2, s 104-25): all of it is a gain
  // on the right to be paid. A right that began after 30 June 2027 has nothing to split at that day.
  if (d.paidAfterSale) {
    if (deemed && d.paidAfterSale.exDate < POST_2027_START) {
      const note = preCgt ? NOTE_PRE_CGT_RIGHT_OVER_2027 : NOTE_RIGHT_OVER_2027;
      notes.push(note);
      reasons.push(...noFix(note, d.assetId));
    }
    // Pre-CGT units were reacquired on 1 July 2027 (s 112-175), which starts a super fund's 12
    // months, as for a sale.
    const discounted = preCgt
      ? !rules.post2027Regime && discountTest(POST_2027_START, d.disposed).eligible
      : discountEligible;
    return finish(d, { ...plain }, discounted, notes, reasons, status);
  }

  // E4, E10 and G1 aren't realisation events (s 977-5): no deferred gain is made.
  if (d.kind === 'capital_return_excess') {
    if (deemed) {
      notes.push(NOTE_RETURN_AFTER_2027);
      reasons.push(...noFix(NOTE_RETURN_AFTER_2027, d.assetId));
    }
    return finish(d, { ...plain }, discountEligible, notes, reasons, status);
  }

  if (!deemed) {
    // Bought from 1 July 2027: indexed after 12 months from each amount's quarter (s 114-10).
    if (
      !heldAtTransition &&
      rules.post2027Regime &&
      discountTest(d.acquired, d.disposed).eligible
    ) {
      const laterSum = (d.adjustments ?? []).reduce((t, a) => t + a.amountAud, 0);
      const ix = indexedCostBase(
        d.costBase - laterSum,
        d.acquired,
        d.adjustments ?? [],
        d.disposed,
        false,
        cpi,
      );
      const line = waitingOn(d, ix.missing, d.costBase);
      if (line.cpiMissing) {
        notes.push(NOTE_CPI_MISSING);
        status = 'estimated';
      }
      const gain = gainOrLoss(d.proceeds, ix.costBase, d.reducedCostBase);
      const parts = { ...plain, gain, costBase: ix.costBase, indexationFactor: ix.factor };
      return finish(line, parts, discountEligible, notes, reasons, status);
    }
    return finish(d, { ...plain }, discountEligible, notes, reasons, status);
  }

  const saved = ctx.transitionValues.get(d.assetId);
  if (!saved) {
    notes.push(NOTE_NO_VALUE);
    const item = ctx.issues.find(
      (i) => i.code === 'transition_value_missing' && i.assetId === d.assetId,
    );
    reasons.push(...(item ? becauseOf(item) : noFix(NOTE_NO_VALUE, d.assetId)));
    return finish(d, { ...plain }, discountEligible, notes, reasons, status);
  }
  if (saved.status === 'needs_review')
    reasons.push(...noFix('The saved 30 June 2027 value needs checking.', d.assetId));
  status = saved.status === 'confirmed' ? undefined : saved.status;

  const adjustments = d.adjustments ?? [];
  const after = adjustments.filter((a) => (a.effective ?? a.date) > TRANSITION_DATE);
  const laterSum = after.reduce((t, a) => t + a.amountAud, 0);
  const transitionValue =
    unitsAtTransition({ units: d.units, splits: d.splits }) * saved.valuePerUnitAud;
  // The reduced cost base isn't indexed (s 110-55(3)), and losses never are (s 100-40(2)).
  const resetBase = resetCostBase({ adjustments }, transitionValue);
  // Indexation needs 12 months' ownership, counted over the whole period: the deemed sale
  // and reacquisition are disregarded (s 114-10(9)).
  const indexed = rules.post2027Regime && discountTest(d.acquired, d.disposed).eligible;
  const ix = indexed
    ? indexedCostBase(transitionValue, POST_2027_START, after, d.disposed, true, cpi)
    : { costBase: resetBase, factor: null, known: true };
  const line = waitingOn(d, 'missing' in ix ? ix.missing : undefined, resetBase);
  if (line.cpiMissing) {
    notes.push(NOTE_CPI_MISSING);
    status = 'estimated';
  }
  const gain = gainOrLoss(d.proceeds, ix.costBase, resetBase);

  if (preCgt) {
    notes.push(NOTE_PRE_CGT_RESET);
    // The reacquisition on 1 July 2027 starts the 12 months for a super fund's discount
    // (design spec, "Pre-CGT assets").
    const smsfDiscount =
      !rules.post2027Regime && discountTest(POST_2027_START, d.disposed).eligible;
    const parts = {
      ...plain,
      transitionValue,
      gain,
      costBase: ix.costBase,
      indexationFactor: ix.factor,
    };
    return finish(line, parts, smsfDiscount, notes, reasons, status);
  }

  // The deferred gain or loss: the 30 June 2027 value less the cost base then (s 112-160(3),
  // (4)). The deemed event is treated as happening on the day of the sale for the 12 months
  // (s 112-160(3)(c)), so the deferred gain is discounted when the parcel was held 12 months
  // to the sale.
  const deferred = gainOrLoss(
    transitionValue,
    d.costBase - laterSum,
    Math.max(0, d.reducedCostBase - laterSum),
  );
  notes.push(NOTE_DEEMED_SALE);
  const parts: Post2027Parts = {
    deferred,
    deferredDiscountable:
      deferred > 0 && rules.discountRate > 0 && discountTest(d.acquired, d.disposed).eligible,
    transitionValue,
    gain,
    costBase: ix.costBase,
    indexationFactor: ix.factor,
  };
  return finish(line, parts, false, notes, reasons, status);
}

/**
 * Notes the CPI quarter a line waits on, when indexing could change it: a cost base already at
 * or over the proceeds leaves no gain to reduce (s 960-270 indexes the cost base only).
 */
const waitingOn = (d: Disposal, missing: string | undefined, costBase: number): Disposal =>
  missing && d.proceeds > costBase && !isZeroAmount(d.proceeds - costBase)
    ? { ...d, cpiMissing: missing }
    : d;

function finish(
  d: Disposal,
  parts: Post2027Parts,
  discountEligible: boolean,
  notes: string[],
  reasons: ReviewReason[],
  status: Status | undefined,
): Disposal {
  const review = combine([d, status ? { status } : undefined], reasons.length > 0 && reasons);
  return {
    ...d,
    gainOrLoss: (parts.deferred ?? 0) + parts.gain,
    discountEligible,
    post2027: parts,
    ...withReasons(review),
    notes: [...d.notes, ...notes],
  };
}
