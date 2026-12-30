// CGT parcels: every event that adds units creates a parcel, every event that
// removes units consumes parcels (design spec, "CGT parcels").
import {
  feeOutsideValue,
  holdingKey,
  stepOf,
  STEP_ORDER,
  SUBTYPE_NOTIONAL_DISTRIBUTION,
  unitsValue,
} from './activity-steps';
import { splitsOnTheWay } from './split-transit';
import { discountPercentage } from './cgt';
import { addDays, POST_2027_START } from './dates';
import { discountTest, requiresPost2027Rules } from './discount';
import { exDateForRecordDate } from './ex-dates';
import { conversionText, isUnconverted, RATE_MAX_AGE_DAYS } from './foreign-currency';
import {
  defaultFor,
  effectiveMethod,
  methodOrigin,
  METHOD_LABEL,
  orderParcels,
  samePicks,
} from './matching';
import { isZeroAmount, isZeroUnits } from './money';
import {
  type CapitalReturn,
  gainOnSoldUnits,
  returnDateIssue,
  returnWeighting,
  returnWithoutUnits,
} from './capital-returns';
import { datingReasons, weightedReview } from './parcel-reasons';
import { becauseOf, combine, type Reviewed, withReasons } from './review';
import { effectiveDate, orderActivities } from './activity-order';
import { unitsChangedNear } from './record-dates';
import { applyPreCgt, isPreCgt } from './cgt-1985';
import { pairTransfers } from './transfers';
import type {
  CostAdjustment,
  Disposal,
  Issue,
  OpeningParcel,
  Parcel,
  ParcelResult,
  ParcelSelection,
  ReviewReason,
  Settings,
  IsoDate,
  MatchingLabel,
  MatchingMethod,
  SalePool,
  Status,
  TaxActivity,
  MethodOrigin,
} from './types';

export interface ParcelInput {
  activities: TaxActivity[];
  parcelSelections?: ParcelSelection[];
  openingParcels?: OpeningParcel[];
  settings?: Partial<
    Pick<
      Settings,
      'accounts' | 'taxpayers' | 'matchingDefaults' | 'holdingMatching' | 'matchingLocks'
    >
  >;
  /**
   * AMIT cost base adjustments (ADJUSTMENT activity id → fund year and record dates),
   * spread by the record dates each parcel was on the register for (design spec,
   * "AMIT apportionment across parcels"). Adjustments not listed are spread by units
   * held on their own date.
   */
  amitWeighting?: Map<string, AmitWeighting>;
  /**
   * Returns of capital shared by who held the units at the record date, with the dates saved for
   * them (capital-returns.ts).
   */
  capitalReturns?: Map<string, CapitalReturn>;
  /** Cost base activities needing review for a reason found elsewhere, however they are spread. */
  inDoubt?: Map<string, Reviewed>;
}

/** How one AMIT cost base adjustment is spread across parcels. */
export interface AmitWeighting {
  /** The fund's income year the adjustment is for, with its first and last day. */
  fy: number;
  fyStart: IsoDate;
  fyEnd: IsoDate;
  /**
   * Record dates of that year's distributions. Null when any is missing: then units held
   * at 30 June are used, which is exact only when units didn't change during the year.
   */
  recordDates: { recordDate: IsoDate; exDate?: IsoDate }[] | null;
  /** No units bought, sold or moved in the account during the year (to just past its end). */
  unitsSteady: boolean;
  /** Not matched to an annual tax statement: the fund year is taken from its date. */
  yearEstimated?: boolean;
  /** Another item speaks for this entry, or the user has: none asks for its statement. */
  said?: boolean;
  /** The year has a statement with a cost base change, so its editor takes the record dates. */
  statementTakesDates?: boolean;
  /** Status of the saved details the dates come from (stale details: needs_review). */
  datesStatus?: Status;
  /** Why those details need review. */
  datesReasons?: ReviewReason[];
  /** Without record dates, while units changed during the year: the items asking for them. */
  datesMissing?: Issue[];
}

export function buildParcels(input: ParcelInput): ParcelResult {
  const { activities } = input;
  const selections = new Map((input.parcelSelections ?? []).map((s) => [s.activityId, s]));
  const openings = new Map<string, OpeningParcel[]>();
  for (const op of input.openingParcels ?? []) {
    const list = openings.get(op.activityId) ?? [];
    list.push(op);
    openings.set(op.activityId, list);
  }
  const taxpayerOf = new Map(
    (input.settings?.accounts ?? []).map((a) => [a.accountId, a.taxpayerId]),
  );
  // The CGT discount of the account's taxpayer (s 115-100), for "lowest gain first".
  const discountRateOf = (accountId: string) => {
    const tps = input.settings?.taxpayers ?? [];
    const tp = tps.find((t) => t.id === taxpayerOf.get(accountId)) ?? tps[0];
    return discountPercentage(tp?.entity ?? 'individual');
  };
  const taxpayerOfAccount = (accountId: string) => {
    const tps = input.settings?.taxpayers ?? [];
    return tps.find((t) => t.id === taxpayerOf.get(accountId)) ?? tps[0];
  };
  /**
   * Whether a CGT event on `date` can get the discount. Individuals and trusts lose it from
   * 1 July 2027 (s 115-100(aa), (ab)); super funds and companies keep their rules.
   */
  const keepsDiscountOn = (accountId: string, date: IsoDate) => {
    if (!requiresPost2027Rules(date)) return true;
    const tp = taxpayerOfAccount(accountId);
    return tp != null && tp.entity !== 'individual' && tp.entity !== 'trust';
  };
  /** A sale from 1 July 2027 makes a deferred gain on units held on 30 June 2027 (s 112-155(1)(d)). */
  const deemedSaleFor = (accountId: string, date: IsoDate) => !keepsDiscountOn(accountId, date);
  const salePools: Record<string, SalePool> = {};
  const pairs = pairTransfers(activities);

  const parcels: Parcel[] = [];
  const open = new Map<string, Parcel[]>(); // holdingKey → open parcels in acquisition order
  const disposals: Disposal[] = [];
  const issues: Issue[] = [];
  const inTransit = new Map<string, Parcel[]>(); // TRANSFER_OUT id → parcels removed
  const completeOut = new Set<string>(); // TRANSFER_OUT ids that found all their units
  const createdSeq = new Map<string, number>();

  const holding = (accountId: string, assetId: string): Parcel[] => {
    const key = holdingKey(accountId, assetId);
    let list = open.get(key);
    if (!list) {
      list = [];
      open.set(key, list);
    }
    return list;
  };

  const addParcel = (p: Parcel) => {
    createdSeq.set(p.id, parcels.length);
    parcels.push(p);
    const list = holding(p.accountId, p.assetId);
    list.push(p);
    // Keep FIFO order: acquisition date, then creation order.
    list.sort((x, y) =>
      x.acquired === y.acquired
        ? (createdSeq.get(x.id) ?? 0) - (createdSeq.get(y.id) ?? 0)
        : x.acquired < y.acquired
          ? -1
          : 1,
    );
  };

  const prune = (accountId: string, assetId: string) => {
    const key = holdingKey(accountId, assetId);
    open.set(
      key,
      holding(accountId, assetId).filter((p) => !isZeroUnits(p.units)),
    );
  };

  /** Adds a Needs data item, and gives it as the reason for what it makes Needs review. */
  const flag = (issue: Issue) => {
    issues.push(issue);
    return becauseOf(issue);
  };

  /** What an activity's currency does to its status: converted trades carry the rate's. */
  const currencyStatus = (a: TaxActivity): Reviewed => {
    if (a.converted) {
      if (a.converted.status === 'needs_review')
        return {
          status: 'needs_review',
          reasons: flag({
            code: 'fx_rate_check',
            activityId: a.id,
            assetId: a.assetId,
            message: conversionText(a.converted),
          }),
        };
      return { status: a.converted.status };
    }
    if (isUnconverted(a, pairs.has(a.id))) {
      const reasons = flag({
        code: 'non_aud_currency',
        activityId: a.id,
        assetId: a.assetId,
        message:
          a.type === 'BUY' || a.type === 'SELL'
            ? `Trade in ${a.currency} with no exchange rate to Australian dollars, on the trade or in Wealthfolio within ${RATE_MAX_AGE_DAYS} days before it: the amounts are used as entered.`
            : `Activity in ${a.currency}: foreign currency conversion is not supported yet for this kind, so the amounts are used as entered.`,
      });
      return { status: 'needs_review', reasons };
    }
    return { status: 'confirmed' };
  };

  const sortKey = (a: TaxActivity) => effectiveDate(a, pairs);

  const ordered = orderActivities(activities, pairs);

  // AMIT adjustments spread by record dates (design spec, "AMIT apportionment across
  // parcels"): each parcel's weight is the units it held at each record date of the fund
  // year, so a parcel sold during the year still takes its share, applied just before the
  // sale (s 104-107B(4): the adjustment is made at the end of the income year or, if earlier,
  // just before a CGT event happens to the unit).
  interface Weighted {
    activity: TaxActivity;
    w: AmitWeighting;
    accountId: string;
    assetId: string;
    amount: number;
    increase: boolean;
    /** Dates before which units are counted: the ex-date of each record date, or 1 July. */
    snapshots: IsoDate[];
    taken: number;
    /** Weight still on each parcel's open units. */
    weights: Map<string, number>;
    totalWeight: number;
    /** Splits so far: units are weighed as they were before any of them, so all weigh alike. */
    splitSoFar: number;
    reached: boolean;
    applied: boolean;
    review: Reviewed;
    /** Weight on units that left the taxpayer's accounts (an unpaired transfer out). */
    lost: number;
    /** A return of capital: the units sold since its ex-date, which are paid but not lowered. */
    soldBeforePaid?: { parcel: Parcel; weight: number; saleId: string; choice: Reviewed }[];
  }
  const weighted: Weighted[] = [];
  for (const a of ordered) {
    const paid = input.capitalReturns?.get(a.id);
    const w = paid?.recordDate ? returnWeighting(a, paid) : input.amitWeighting?.get(a.id);
    if (!w || stepOf(a) !== 'cost' || (!paid && a.type !== 'ADJUSTMENT')) continue;
    const holdingActs = ordered.filter(
      (x) => x.accountId === a.accountId && x.assetId === a.assetId,
    );
    // An ex-date entered from the payment advice wins. One worked out (one business day
    // before the record date) can be wrong: a substitute holiday, or an exchange closure
    // no calendar rule knows. It only matters if units changed in the days just before the
    // record date; with none, every candidate day sees the same units.
    const changedNear = (recordDate: IsoDate) =>
      unitsChangedNear(
        { activities: holdingActs, pairs },
        { accountId: a.accountId, assetId: a.assetId! },
        recordDate,
      );
    const exDates = w.recordDates?.map((r) =>
      r.exDate
        ? { date: r.exDate, certain: true }
        : { date: exDateForRecordDate(r.recordDate).date, certain: !changedNear(r.recordDate) },
    );
    // One snapshot per distribution, even when two share an ex-date: each counts.
    const snapshots = exDates ? exDates.map((e) => e.date).sort() : [addDays(w.fyEnd, 1)];
    const datesCertain = exDates?.every((e) => e.certain) ?? false;
    const totals = unitsHeldBefore(holdingActs, snapshots, sortKey, (x) => {
      // A paired transfer moves parcels; only an unpaired one is made of opening parcels.
      if (pairs.has(x.id)) return undefined;
      const ops = openings.get(x.id);
      return ops?.length ? ops.reduce((t, op) => t + op.units, 0) : undefined;
    });
    weighted.push({
      activity: a,
      w,
      accountId: a.accountId,
      assetId: a.assetId!,
      amount: Math.abs(a.amount ?? 0),
      increase: a.subtype === SUBTYPE_NOTIONAL_DISTRIBUTION,
      snapshots,
      taken: 0,
      weights: new Map(),
      totalWeight: totals.reduce((t, u) => t + u, 0),
      splitSoFar: 1,
      reached: false,
      applied: false,
      review: combine([
        paid
          ? combine([paid.review, { status: datesCertain ? 'confirmed' : 'estimated' }])
          : weightedReview(a, w, datesCertain),
        input.inDoubt?.get(a.id),
      ]),
      lost: 0,
      ...(paid && { soldBeforePaid: [] }),
    });
    if (paid && !datesCertain) issues.push(returnDateIssue(a, 'exDate'));
    if (w.yearEstimated && !w.said) {
      issues.push({
        code: 'amit_adjustment_unmatched',
        activityId: a.id,
        assetId: a.assetId,
        // Its fix opens that year's statement.
        accountId: a.accountId,
        fy: w.fy,
        message: `AMIT cost base change not matched to an annual tax statement: taken as the change for the year ending ${w.fyEnd}. Enter that year's statement to confirm it.`,
      });
    }
  }
  const weightedById = new Map(weighted.map((x) => [x.activity.id, x]));
  /** AMIT weight on units between a paired transfer out and its transfer in. */
  const weightsInTransit = new Map<string, { x: Weighted; parcelId: string; weight: number }[]>();
  const takeSnapshots = (before: IsoDate | null) => {
    for (const x of weighted) {
      while (x.taken < x.snapshots.length && (before == null || x.snapshots[x.taken]! <= before)) {
        for (const p of holding(x.accountId, x.assetId))
          x.weights.set(p.id, (x.weights.get(p.id) ?? 0) + p.units / x.splitSoFar);
        x.taken++;
      }
      if (x.reached && !x.applied && x.taken === x.snapshots.length) applyWeighted(x);
    }
  };

  // Holdings at the end of 30 June 2027, in the accounts that held them then (design spec,
  // "CGT changes from 1 July 2027"): taken before the first activity from 1 July 2027.
  let heldAtTransition: { accountId: string; assetId: string; symbol: string | null }[] | null =
    null;
  const captureHeldAtTransition = () => {
    if (heldAtTransition) return;
    heldAtTransition = [];
    const held = heldAtTransition;
    const note = (accountId: string, p: Parcel) => {
      if (
        p.units > 1e-9 &&
        !held.some((h) => h.accountId === accountId && h.assetId === p.assetId)
      ) {
        held.push({ accountId, assetId: p.assetId, symbol: p.symbol });
      }
    };
    for (const list of open.values()) for (const p of list) note(p.accountId, p);
    // On their way to the taxpayer's other account: listed under the account they arrive in.
    for (const [outId, moving] of inTransit) {
      const inId = pairs.get(outId)?.inId;
      const to = activities.find((x) => x.id === inId)?.accountId;
      for (const p of moving) note(to ?? p.accountId, p);
    }
  };

  for (const a of ordered) {
    takeSnapshots(sortKey(a));
    if (sortKey(a) >= POST_2027_START) captureHeldAtTransition();
    const assetId = a.assetId!;
    const step = stepOf(a);
    const base = currencyStatus(a);

    if (step === 'add') {
      const units = Math.abs(a.quantity ?? 0);
      if (isZeroUnits(units)) continue;
      // Cost base first element plus incidental costs (s 110-25(2), (3)): brokerage is the fee.
      // A DRP allotment's cost base is the amount reinvested (ATO, "Dividend reinvestment plans").
      const known = unitsValue(a);
      // No price and no amount: the cost is unknown, which is not the same as zero.
      const unknown =
        known == null &&
        flag({
          code: 'cost_base_unknown',
          activityId: a.id,
          assetId,
          message:
            'This acquisition has no price or amount in Wealthfolio, so its cost base is unknown: add it to the activity.',
        });
      const value = known ?? 0;
      const cost = value + (a.type === 'BUY' ? feeOutsideValue(a) : 0);
      addParcel({
        id: `p_${a.id}`,
        accountId: a.accountId,
        assetId,
        symbol: a.symbol,
        acquired: a.date,
        units,
        originalUnits: units,
        costBase: cost,
        reducedCostBase: cost,
        adjustments: [],
        sourceActivityId: a.id,
        via: [],
        ...(a.converted && { converted: a.converted }),
        // A new cause joins the reasons the activity already had (design spec, "Why a figure needs review").
        ...withReasons(combine([base], unknown)),
      });
      continue;
    }

    if (step === 'split') {
      // SPLIT carries the ratio in amount (Wealthfolio R1.5). Units scale; cost base and
      // acquisition date are kept (ATO, "Share splits and consolidations": no CGT event, s 112-25).
      const ratio = a.amount ?? a.quantity;
      if (ratio == null || !(ratio > 0)) {
        issues.push({
          code: 'split_without_ratio',
          activityId: a.id,
          assetId,
          message: 'Split has no usable ratio.',
        });
        continue;
      }
      for (const p of holding(a.accountId, assetId)) splitParcel(p, a.date, ratio);
      for (const x of weighted)
        if (x.accountId === a.accountId && x.assetId === assetId) x.splitSoFar *= ratio;
      continue;
    }

    if (step === 'cost') {
      applyCostAdjustment(a, assetId, base);
      continue;
    }

    if (step === 'sell') {
      sell(a, assetId, base);
      continue;
    }

    if (step === 'transfer_out') {
      const pair = pairs.get(a.id);
      const units = Math.abs(a.quantity ?? 0);
      const moved = takeFifo(a.accountId, assetId, units, pair ? a.id : undefined);
      if (!pair) {
        issues.push({
          code: 'transfer_unpaired',
          activityId: a.id,
          assetId,
          message:
            'Transfer out has no matching transfer in. If the units left your ownership (gift, off-market transfer) it is a CGT event; record it as a sale.',
        });
        continue;
      }
      inTransit.set(a.id, moved.taken);
      if (moved.shortfall === 0) completeOut.add(a.id);
      if (moved.shortfall > 0) {
        issues.push({
          code: 'oversold',
          activityId: a.id,
          assetId,
          message: `Transfer out of ${units} units but only ${units - moved.shortfall} held in the account.`,
        });
      }
      continue;
    }

    if (step === 'transfer_in') {
      const pair = pairs.get(a.id);
      const moved = pair ? inTransit.get(pair.outId) : undefined;
      if (pair && moved) {
        const outAccount = activities.find((x) => x.id === pair.outId)?.accountId;
        const fromTp = outAccount ? taxpayerOf.get(outAccount) : undefined;
        const toTp = taxpayerOf.get(a.accountId);
        const crossesTaxpayers = fromTp != null && toTp != null && fromTp !== toTp;
        const crossing =
          crossesTaxpayers &&
          flag({
            code: 'transfer_between_taxpayers',
            activityId: a.id,
            assetId,
            message:
              'Units moved between accounts of different taxpayers: a change of ownership is a CGT event (s 104-10). In Wealthfolio, replace the transfer with a sale in one account and a purchase in the other, both at the market value that day.',
          });
        // Same owner: no CGT event; parcels keep their dates and cost (Wealthfolio R2.4).
        const movedWeights = weightsInTransit.get(pair.outId) ?? [];
        const out = activities.find((x) => x.id === pair.outId);
        // Only when the out leg found all its units, so none are invented.
        const splits =
          out && completeOut.has(pair.outId)
            ? splitsOnTheWay(
                activities,
                out,
                a,
                moved.reduce((t, p) => t + p.units, 0),
              )
            : undefined;
        const mismatch =
          splits === 'mismatch' &&
          flag({
            code: 'transfer_split_mismatch',
            activityId: a.id,
            assetId,
            message:
              'A split is dated between this transfer’s two legs, and the units transferred in don’t match it. The units are kept as they left: in Wealthfolio, check the transfer in’s quantity and each split’s ratio, and record every split made on the way in one of the two accounts.',
          });
        const doubts = [...(crossing || []), ...(mismatch || [])];
        for (const p of moved) {
          if (Array.isArray(splits)) for (const s of splits) splitParcel(p, s.date, s.ratio);
          const id = `${p.id}@${a.id}`;
          addParcel({
            ...p,
            id,
            accountId: a.accountId,
            adjustments: [...p.adjustments],
            via: [...p.via, pair.outId, a.id],
            ...withReasons(combine([p], doubts.length > 0 && doubts)),
          });
          // The units keep the AMIT weight they earned on the source account's record dates.
          for (const m of movedWeights) {
            if (m.parcelId !== p.id) continue;
            if (!m.x.applied) {
              m.x.weights.set(id, (m.x.weights.get(id) ?? 0) + m.weight);
              continue;
            }
            const arrived = open.get(holdingKey(a.accountId, assetId))?.find((q) => q.id === id);
            if (arrived && m.x.totalWeight > 0)
              applyShare(
                arrived,
                (m.x.amount * m.weight) / m.x.totalWeight,
                m.x.increase,
                m.x.activity,
                m.x.review,
                m.x.w.fyEnd,
              );
          }
        }
        inTransit.delete(pair.outId);
        weightsInTransit.delete(pair.outId);
        continue;
      }
      openingParcelsFor(a, assetId, base);
      continue;
    }
  }

  takeSnapshots(null);
  captureHeldAtTransition();
  for (const list of weightsInTransit.values()) for (const m of list) m.x.lost += m.weight;
  for (const x of weighted)
    if (
      x.applied &&
      x.lost > 0 &&
      !issues.some((i) => i.code === 'amit_share_unapplied' && i.activityId === x.activity.id)
    )
      reportLost(x);

  for (const [outId] of inTransit) {
    const pair = pairs.get(outId);
    if (pair) {
      issues.push({
        code: 'transfer_unpaired',
        activityId: outId,
        message: 'Transfer out was paired but its transfer in was never processed.',
      });
    }
  }

  return {
    parcels,
    // Pre-CGT parcels: the gain to 30 June 2027 is disregarded (cgt-1985.ts).
    disposals: disposals.map(applyPreCgt),
    issues,
    heldAtTransition: heldAtTransition ?? [],
    salePools,
  };

  // -------------------------------------------------------------------------

  /** `transferId`: a paired transfer out, whose units carry their AMIT weight to the new account. */
  function takeFifo(
    accountId: string,
    assetId: string,
    units: number,
    transferId?: string,
  ): { taken: Parcel[]; shortfall: number } {
    const taken: Parcel[] = [];
    let remaining = units;
    for (const p of holding(accountId, assetId)) {
      if (isZeroUnits(remaining)) break;
      const take = Math.min(p.units, remaining);
      const fraction = take / p.units;
      taken.push({
        ...p,
        units: take,
        originalUnits: take,
        costBase: p.costBase * fraction,
        reducedCostBase: p.reducedCostBase * fraction,
        adjustments: p.adjustments.map((adj) => scaleAdjustment(adj, fraction)),
      });
      // The units' share of AMIT weight goes with them (to the account they arrive in).
      for (const x of weighted) {
        const wgt = x.weights.get(p.id);
        if (!wgt) continue;
        x.weights.set(p.id, wgt * (1 - fraction));
        if (transferId) {
          const list = weightsInTransit.get(transferId) ?? [];
          list.push({ x, parcelId: p.id, weight: wgt * fraction });
          weightsInTransit.set(transferId, list);
        } else {
          x.lost += wgt * fraction;
        }
      }
      p.costBase -= p.costBase * fraction;
      p.reducedCostBase -= p.reducedCostBase * fraction;
      p.adjustments = p.adjustments.map((adj) => scaleAdjustment(adj, 1 - fraction));
      p.units -= take;
      remaining -= take;
    }
    prune(accountId, assetId);
    return { taken, shortfall: isZeroUnits(remaining) ? 0 : remaining };
  }

  function openingParcelsFor(a: TaxActivity, assetId: string, base: Reviewed) {
    const units = Math.abs(a.quantity ?? 0);
    const ops = openings.get(a.id);
    if (ops && ops.length > 0) {
      const total = ops.reduce((t, op) => t + op.units, 0);
      const mismatch = !isZeroUnits(total - units);
      const mismatched =
        mismatch &&
        flag({
          code: 'opening_parcel_units_mismatch',
          activityId: a.id,
          assetId,
          message: `Opening parcels cover ${total} units but the transfer in is ${units} units.`,
        });
      for (const op of ops) {
        addParcel({
          id: op.parcelId,
          accountId: a.accountId,
          assetId,
          symbol: a.symbol,
          acquired: op.acquired,
          units: op.units,
          originalUnits: op.units,
          costBase: op.costBaseAud,
          reducedCostBase: op.costBaseAud,
          adjustments: [],
          sourceActivityId: a.id,
          via: [],
          ...withReasons(combine([op, base], mismatched)),
        });
      }
      return;
    }
    if (isZeroUnits(units)) return;
    const missing = flag({
      code: 'missing_opening_parcel',
      activityId: a.id,
      assetId,
      message:
        'Transfer in with no history: add an opening parcel (acquisition date and cost base) for these units.',
    });
    const cost = unitsValue(a) ?? 0;
    addParcel({
      id: `p_${a.id}`,
      accountId: a.accountId,
      assetId,
      symbol: a.symbol,
      acquired: a.date,
      units,
      originalUnits: units,
      costBase: cost,
      reducedCostBase: cost,
      adjustments: [],
      sourceActivityId: a.id,
      via: [],
      ...withReasons(combine([base], missing)),
    });
  }

  /** Apply an AMIT adjustment to the parcels still holding weight for it (at the end of the year). */
  function applyWeighted(x: Weighted) {
    x.applied = true;
    if (isZeroAmount(x.amount)) return;
    if (!(x.totalWeight > 0)) {
      issues.push(
        x.soldBeforePaid
          ? returnWithoutUnits(x.activity, 'recordDate')
          : {
              code: 'cost_adjustment_without_parcels',
              activityId: x.activity.id,
              assetId: x.assetId,
              message:
                'AMIT cost base change on a holding with no units in this account on the year’s record dates.',
            },
      );
      return;
    }
    reportLost(x);
    for (const s of x.soldBeforePaid ?? []) {
      const amount = (x.amount * s.weight) / x.totalWeight;
      disposals.push(
        gainOnSoldUnits(x.activity, s.parcel, amount, combine([x.review, s.choice]), {
          saleId: s.saleId,
          exDate: x.snapshots[0]!,
        }),
      );
    }
    // Every open parcel still holding weight, including units since moved to another account.
    for (const list of open.values()) {
      for (const p of list) {
        if (p.assetId !== x.assetId) continue;
        const wgt = x.weights.get(p.id) ?? 0;
        if (!(wgt > 0)) continue;
        x.weights.set(p.id, 0);
        applyShare(
          p,
          (x.amount * wgt) / x.totalWeight,
          x.increase,
          x.activity,
          x.review,
          x.w.fyEnd,
        );
      }
    }
  }

  /** Units that left with no matching transfer in took a share nobody holds now. */
  function reportLost(x: Weighted) {
    if (!(x.lost > 0) || !(x.totalWeight > 0)) return;
    const missing = Math.round(((x.amount * x.lost) / x.totalWeight) * 100) / 100;
    const unapplied = flag({
      code: 'amit_share_unapplied',
      activityId: x.activity.id,
      assetId: x.assetId,
      message: `Units transferred out with no matching transfer in had a share of this ${x.soldBeforePaid ? 'return of capital' : 'AMIT cost base change'} (about $${missing.toFixed(2)}), which isn't applied to any parcel. If they left your ownership, record the transfer as a sale.`,
    });
    x.review = combine([x.review], unapplied);
  }

  /**
   * A parcel's shares per unit of the AMIT cost base changes not yet applied to it, as
   * amitShareBeforeSale would give them (positive raises the cost base), earliest year
   * first. Changes nothing.
   */
  function pendingAmitShares(p: Parcel): { perUnit: number; fyEnd: IsoDate }[] {
    const shares: { perUnit: number; fyEnd: IsoDate }[] = [];
    for (const x of weighted) {
      if (x.soldBeforePaid || x.applied || x.assetId !== p.assetId) continue;
      if (!(x.totalWeight > 0) || !(p.units > 0)) continue;
      const wgt = x.weights.get(p.id) ?? 0;
      if (!(wgt > 0)) continue;
      const share = (x.amount * wgt) / p.units / x.totalWeight;
      shares.push({ perUnit: x.increase ? share : -share, fyEnd: x.w.fyEnd });
    }
    return shares.sort((m, n) => (m.fyEnd < n.fyEnd ? -1 : m.fyEnd > n.fyEnd ? 1 : 0));
  }

  /**
   * The AMIT shares of units about to be sold, applied just before the sale
   * (s 104-107B(4)(b)): positive raises the sold units' cost base.
   */
  function amitShareBeforeSale(
    p: Parcel,
    take: number,
    sale: TaxActivity,
    /** How sure it is that the sale used this parcel. */
    choice: Reviewed,
  ): { shares: { amount: number; x: Weighted }[]; review: Reviewed; notes: string[] } {
    const shares: { amount: number; x: Weighted }[] = [];
    let review: Reviewed = { status: 'confirmed' };
    const notes: string[] = [];
    for (const x of weighted) {
      if (x.applied || x.assetId !== p.assetId) continue;
      const wgt = x.weights.get(p.id) ?? 0;
      if (wgt > 0 && x.totalWeight > 0) {
        const sold = (wgt * take) / p.units;
        x.weights.set(p.id, wgt - sold);
        // Sold with the return of capital still to be paid: a gain of its own when it is.
        if (x.soldBeforePaid) {
          x.soldBeforePaid.push({ parcel: { ...p }, weight: sold, saleId: sale.id, choice });
          continue;
        }
        const share = (x.amount * sold) / x.totalWeight;
        shares.push({ amount: x.increase ? share : -share, x });
        review = combine([review, x.review]);
        notes.push(
          'Includes its share of the AMIT cost base change for the year, applied before the sale',
        );
      } else if (
        x.accountId === sale.accountId &&
        !x.w.recordDates &&
        !x.w.unitsSteady &&
        sale.date >= x.w.fyStart &&
        sale.date <= x.w.fyEnd
      ) {
        // Units at 30 June can't give a share to units sold during the year.
        notes.push(
          'Sold during a year with an AMIT cost base change: enter the record dates of that year’s distributions to work out its share',
        );
        const datesMissing = flag({
          code: 'amit_record_dates_missing',
          activityId: sale.id,
          assetId: p.assetId,
          accountId: sale.accountId,
          // Its fix opens the statement, where every date is entered. With no statement, each
          // payment's own item asks for its date.
          ...(x.w.statementTakesDates && { fy: x.w.fy }),
          message:
            'Sold during a year with an AMIT cost base change. Enter the record date on each of that year’s distributions, so the sold units take their share of it.',
        });
        review = combine([review], datesMissing);
      }
    }
    shares.sort((m, n) => (m.x.w.fyEnd < n.x.w.fyEnd ? -1 : m.x.w.fyEnd > n.x.w.fyEnd ? 1 : 0));
    return { shares, review, notes };
  }

  /**
   * Raise or lower one parcel's cost base by its share of an adjustment. `eventDate`:
   * when a gain from a reduction larger than the cost base happens; for an AMIT excess,
   * just before the end of the fund year (s 104-107B(4)), whatever date the adjustment
   * carries in Wealthfolio.
   */
  function applyShare(
    p: Parcel,
    share: number,
    increase: boolean,
    a: TaxActivity,
    review: Reviewed,
    eventDate: IsoDate = a.date,
  ) {
    const doubt = input.inDoubt?.get(a.id);
    if (doubt) review = combine([review, doubt]);
    if (increase) {
      // AMIT cost base net amount shortfall raises cost base and reduced cost base
      // (ITAA 1997 s 104-107B(3)-(4)).
      p.costBase += share;
      p.reducedCostBase += share;
      p.adjustments.push({
        ...adjustmentDates(a.date, eventDate),
        activityId: a.id,
        amountAud: share,
        ...withReasons(review),
      });
      return;
    }
    // Return of capital / tax-deferred / AMIT excess lowers both bases. Any excess over
    // the cost base is a capital gain: CGT event G1 (s 104-135) for a company, E4
    // (s 104-70) for a trust, E10 (s 104-107E) for an AMIT. Discount eligible when held
    // 12 months (none of these is excluded by s 115-25(3)).
    const applied = Math.min(share, p.costBase);
    const excess = share - applied;
    p.costBase -= applied;
    p.reducedCostBase = Math.max(0, p.reducedCostBase - share);
    p.adjustments.push({
      ...adjustmentDates(a.date, eventDate),
      activityId: a.id,
      amountAud: -applied,
      ...(isZeroAmount(excess) ? {} : { requestedAud: -share }),
      ...withReasons(review),
    });
    if (!isZeroAmount(excess)) {
      const dt = discountTest(p.acquired, eventDate);
      disposals.push({
        activityId: a.id,
        kind: 'capital_return_excess',
        accountId: p.accountId,
        assetId: p.assetId,
        symbol: p.symbol,
        parcelId: p.id,
        ...(p.via.length > 0 && { via: p.via }),
        acquired: p.acquired,
        disposed: eventDate,
        units: 0,
        proceeds: excess,
        costBase: 0,
        reducedCostBase: 0,
        gainOrLoss: excess,
        heldDays: dt.heldDays,
        // From 1 July 2027 the taxpayer's rules decide (applyPost2027Rules).
        discountEligible: dt.eligible,
        // Not part of a sale: no parcels were matched.
        matching: null,
        ...withReasons(combine([review, p, ...p.adjustments], datingReasons(dt, p.assetId))),
        notes: ['Return of capital exceeded the cost base'],
      });
    }
  }

  function applyCostAdjustment(a: TaxActivity, assetId: string, base: Reviewed) {
    const weightedAdj = weightedById.get(a.id);
    if (weightedAdj) {
      weightedAdj.reached = true;
      // The payment's currency is as unsure as any other amount's.
      if (weightedAdj.soldBeforePaid) weightedAdj.review = combine([weightedAdj.review, base]);
      // Applied once the year's last record date has passed (a June-quarter record date
      // can fall in July, after the adjustment's own date).
      if (weightedAdj.taken === weightedAdj.snapshots.length) applyWeighted(weightedAdj);
      return;
    }
    const amount = Math.abs(a.amount ?? 0);
    if (isZeroAmount(amount)) return;
    const list = holding(a.accountId, assetId);
    const totalUnits = list.reduce((t, p) => t + p.units, 0);
    if (isZeroUnits(totalUnits)) {
      issues.push(
        input.capitalReturns?.has(a.id)
          ? returnWithoutUnits(a, 'paid')
          : {
              code: 'cost_adjustment_without_parcels',
              activityId: a.id,
              assetId,
              message: 'Cost base adjustment on a holding with no open parcels in this account.',
            },
      );
      return;
    }
    const increase = a.subtype === SUBTYPE_NOTIONAL_DISTRIBUTION;
    // Not tied to a fund year or a record date: spread by units held on the activity's date,
    // marked Estimated.
    const review = combine([base, { status: 'estimated' }]);
    issues.push(
      input.capitalReturns?.has(a.id)
        ? returnDateIssue(a, 'recordDate')
        : {
            code: 'cost_adjustment_by_units',
            activityId: a.id,
            assetId,
            message:
              'This cost base change is shared by the units held on its date, because the holding isn’t set as an ETF or managed fund. Set its type in Settings → Holdings. If it is a company share, check the transaction in Wealthfolio.',
          },
    );
    for (const p of list) applyShare(p, (amount * p.units) / totalUnits, increase, a, review);
  }

  function sell(a: TaxActivity, assetId: string, activity: Reviewed) {
    const units = Math.abs(a.quantity ?? 0);
    if (isZeroUnits(units)) return;
    // No price and no amount: the proceeds are unknown, which is not the same as zero.
    const proceedsKnown = unitsValue(a) != null;
    const unknownProceeds =
      !proceedsKnown &&
      flag({
        code: 'proceeds_unknown',
        activityId: a.id,
        assetId,
        message:
          'This sale has no price or amount in Wealthfolio, so its proceeds are unknown: add them to the activity.',
      });
    const base = combine([activity], unknownProceeds);
    // Capital proceeds net of brokerage: brokerage on sale is a cost base element
    // (s 110-25(2)); netting it off proceeds gives the same gain, as the ATO shows it.
    const proceedsTotal = (unitsValue(a) ?? 0) - feeOutsideValue(a);
    const post2027 = requiresPost2027Rules(a.date);

    const list = holding(a.accountId, assetId);
    // The parcels as the sale sees them: each with its share of any AMIT cost base change
    // still to apply, which is applied just before the sale (s 104-107B(4)(b)), so a method
    // ranks parcels on the gain the sale will realise. Copies: the parcels are not changed.
    // As at the sale: each year's share in turn, an excess over the cost base being an E10
    // gain at the sale or the fund year end if earlier, and the base staying at 0 (s 104-107E),
    // exactly as the sale applies them below.
    // The taxpayer's discount (s 115-100).
    const taxpayerRate = discountRateOf(a.accountId);
    const excess: Record<string, { perUnit: number; taxablePerUnit: number }> = {};
    const atSale = list.map((p) => {
      let cost = p.units > 0 ? p.costBase / p.units : 0;
      let reduced = p.units > 0 ? p.reducedCostBase / p.units : 0;
      let gain = 0;
      let taxable = 0;
      for (const sh of pendingAmitShares(p)) {
        cost += sh.perUnit;
        reduced = Math.max(0, reduced + sh.perUnit);
        if (cost >= 0) continue;
        const when = a.date < sh.fyEnd ? a.date : sh.fyEnd;
        gain += -cost;
        // Discounted at its own date, even when the sale is from 1 July 2027.
        taxable +=
          discountTest(p.acquired, when).eligible && keepsDiscountOn(a.accountId, when)
            ? -cost * (1 - taxpayerRate)
            : -cost;
        cost = 0;
      }
      if (gain > 0) excess[p.id] = { perUnit: gain, taxablePerUnit: taxable };
      return {
        ...p,
        costBase: cost * p.units,
        reducedCostBase: reduced * p.units,
        adjustments: p.adjustments.map((x) => ({ ...x })),
      };
    });
    const byId = new Map(list.map((p) => [p.id, p]));
    const pick = (m: MatchingMethod) =>
      takeInOrder(orderParcels(m, atSale, saleContext), units).map((x) => ({
        parcel: byId.get(x.parcel.id)!,
        units: x.units,
      }));
    let picks: { parcel: Parcel; units: number }[] | null = null;
    // No selection: the holding's method, else the taxpayer's default, each from its date, else FIFO
    // (design spec, "Parcel management").
    const keepsDiscount = keepsDiscountOn(a.accountId, a.date);
    const saleContext = {
      date: a.date,
      proceedsPerUnit: proceedsKnown ? proceedsTotal / units : null,
      discountRate: keepsDiscount ? taxpayerRate : 0,
      keepsDiscount,
      excess,
    };
    // A gain-based method needs the proceeds; without them, oldest first (effectiveMethod).
    const byDefault = defaultFor(input.settings, a.accountId, a.date, assetId);
    const method = effectiveMethod(byDefault.method, saleContext);
    let matching: MatchingLabel = METHOD_LABEL[method];
    let selection: Reviewed | undefined;
    const pool: SalePool = {
      activityId: a.id,
      accountId: a.accountId,
      assetId,
      date: a.date,
      units,
      proceedsPerUnit: saleContext.proceedsPerUnit,
      discountRate: saleContext.discountRate,
      keepsDiscount,
      deemedSale: deemedSaleFor(a.accountId, a.date),
      parcels: atSale,
      matching,
      excess,
      chosenForSale: false,
      defaultMethod: method,
      defaultFrom: methodOrigin(byDefault.from, byDefault.method, method),
    };
    salePools[a.id] = pool;

    const sel = selections.get(a.id);
    const selMethod = sel?.method ? effectiveMethod(sel.method, saleContext) : undefined;
    // What the sale's own method picks from what the account holds now.
    const methodPicks = selMethod ? pick(selMethod) : null;
    if (sel && (!sel.method || sel.picks.length > 0)) {
      // The parcels recorded when the choice was saved. Picks are combined per parcel, so
      // two picks can't take more than a parcel holds.
      const perParcel = new Map<string, number>();
      for (const pk of sel.picks)
        perParcel.set(pk.parcelId, (perParcel.get(pk.parcelId) ?? 0) + pk.units);
      const resolved = [...perParcel].map(([parcelId, u]) => ({
        parcel: list.find((p) => p.id === parcelId),
        units: u,
      }));
      const valid =
        resolved.every((r) => r.parcel && r.units > 0 && r.units <= r.parcel.units + 1e-9) &&
        isZeroUnits(resolved.reduce((t, r) => t + r.units, 0) - units);
      if (valid) {
        picks = resolved as { parcel: Parcel; units: number }[];
        matching = selMethod ? METHOD_LABEL[selMethod] : 'SPECIFIC';
        selection = sel;
        pool.chosenForSale = true;
        pool.savedPicksFit = true;
        // The method would now take other parcels: an earlier activity or choice changed.
        if (
          methodPicks &&
          !samePicks(
            sel.picks,
            methodPicks.map((x) => ({ parcelId: x.parcel.id, units: x.units })),
          )
        ) {
          // The saved parcels are no longer the method's: say they were chosen, not the method.
          matching = 'SPECIFIC';
          selection = combine(
            [],
            flag({
              code: 'parcel_choice_changed',
              activityId: a.id,
              assetId,
              message: `The parcels saved for this sale are no longer the ones ${METHOD_LABEL[selMethod!]} picks, because an earlier activity or parcel choice changed: open it and save again.`,
            }),
          );
        }
      } else if (methodPicks) {
        // Still on the sale's own method, so a change of default doesn't reach it.
        picks = methodPicks;
        matching = METHOD_LABEL[selMethod!];
        pool.chosenForSale = true;
        selection = combine(
          [],
          flag({
            code: 'bad_parcel_selection',
            activityId: a.id,
            assetId,
            message: `The parcels saved for this sale are no longer all held before it: ${METHOD_LABEL[selMethod!]} now picks others. Open it and save again.`,
          }),
        );
      } else {
        selection = combine(
          [],
          flag({
            code: 'bad_parcel_selection',
            activityId: a.id,
            assetId,
            message: `Saved parcel selection no longer matches the open parcels or the units sold: the default method (${METHOD_LABEL[method]}) was used instead. Choose the parcels again.`,
          }),
        );
      }
    } else if (sel && methodPicks) {
      // A method with no parcels recorded: it picks each time.
      picks = methodPicks;
      matching = METHOD_LABEL[selMethod!];
      selection = sel;
      pool.chosenForSale = true;
      pool.savedPicksFit = true;
    }

    pool.matching = matching;
    // Parcels saved for the sale stay while they fit, so only a method picking afresh changes
    // once unknown proceeds are entered.
    const picksAfresh = sel?.method && (sel.picks.length === 0 || !pool.savedPicksFit);
    const matchingFrom: MethodOrigin = !pool.chosenForSale
      ? pool.defaultFrom
      : picksAfresh
        ? methodOrigin('sale', sel.method!, selMethod!)
        : { source: 'sale' };
    // From 1 July 2027 Minimise CGT ranks on the gain from the purchase cost with no discount,
    // not the deferred gain (discounted) and the indexed gain after it, so the parcels it picks
    // may not give the least CGT (design spec, "Parcel management").
    // A pre-CGT parcel sold from then ranks on its purchase cost too, not its 30 June 2027 value
    // (s 112-175), for every kind of taxpayer.
    const roughRanking =
      matching === 'MINIMISE_CGT' &&
      (!keepsDiscount || (post2027 && list.some((p) => isPreCgt(p.acquired))))
        ? { status: 'estimated' as const }
        : undefined;
    // The portfolio default within the account (design spec, "Matching sales to parcels").
    if (!picks) picks = pick(method);

    let matched = 0;
    for (const { parcel: p, units: take } of picks) {
      const fraction = take / p.units;
      const amit = amitShareBeforeSale(p, take, a, combine([selection, roughRanking]));
      // Each year's share in turn (s 104-107B(4)(b)): an excess larger than the cost base at
      // that point is a capital gain, CGT event E10 (s 104-107E), and the base stays at 0.
      // It happens just before the sale, or at the end of the fund year if that was earlier.
      let costBase = p.costBase * fraction;
      let reducedCostBase = p.reducedCostBase * fraction;
      // Each share as applied, the cost base stopping at nil, for the line's adjustments.
      const amitApplied: CostAdjustment[] = [];
      for (const sh of amit.shares) {
        const was = costBase;
        costBase += sh.amount;
        reducedCostBase = Math.max(0, reducedCostBase + sh.amount);
        const applied = Math.max(costBase, 0) - was;
        amitApplied.push({
          activityId: sh.x.activity.id,
          ...adjustmentDates(sh.x.activity.date, a.date < sh.x.w.fyEnd ? a.date : sh.x.w.fyEnd),
          amountAud: applied,
          ...(isZeroAmount(applied - sh.amount) ? {} : { requestedAud: sh.amount }),
          ...withReasons(sh.x.review),
        });
        if (costBase >= 0) continue;
        const gain = -costBase;
        costBase = 0;
        if (isZeroAmount(gain)) continue;
        const when = a.date < sh.x.w.fyEnd ? a.date : sh.x.w.fyEnd;
        const dt = discountTest(p.acquired, when);
        disposals.push({
          activityId: sh.x.activity.id,
          kind: 'capital_return_excess',
          accountId: a.accountId,
          assetId,
          symbol: p.symbol,
          parcelId: p.id,
          ...(p.via.length > 0 && { via: p.via }),
          acquired: p.acquired,
          disposed: when,
          units: 0,
          proceeds: gain,
          costBase: 0,
          reducedCostBase: 0,
          gainOrLoss: gain,
          heldDays: dt.heldDays,
          discountEligible: dt.eligible,
          // Part of this sale, so its parcels were chosen the same way.
          matching,
          matchingFrom,
          atSale: a.id,
          ...withReasons(combine([sh.x.review, p], datingReasons(dt, assetId))),
          notes: ['AMIT excess exceeded the cost base of the units sold'],
        });
      }
      const proceeds = (proceedsTotal * take) / units;
      const dt = discountTest(p.acquired, a.date);
      const notes: string[] = [...amit.notes];
      if (roughRanking) notes.push(NOTE_ROUGH_RANKING);
      if (p.converted) notes.push(`Cost: ${conversionText(p.converted)}`);
      if (a.converted) notes.push(`Proceeds: ${conversionText(a.converted)}`);
      if (dt.leapDayAmbiguous)
        notes.push('Acquired 29 February; sold the day after the 28 February anniversary');
      disposals.push({
        activityId: a.id,
        kind: 'sale',
        accountId: a.accountId,
        assetId,
        symbol: p.symbol ?? a.symbol,
        parcelId: p.id,
        ...(p.via.length > 0 && { via: p.via }),
        acquired: p.acquired,
        disposed: a.date,
        units: take,
        proceeds,
        costBase,
        reducedCostBase,
        gainOrLoss: gainOrLoss(proceeds, costBase, reducedCostBase),
        heldDays: dt.heldDays,
        discountEligible: dt.eligible,
        matching,
        matchingFrom,
        ...(post2027 && {
          adjustments: [
            ...p.adjustments.map((adj) => scaleAdjustment(adj, fraction)),
            ...amitApplied,
          ],
          ...(p.splits && { splits: p.splits }),
        }),
        ...withReasons(
          combine(
            [base, p, selection, amit.review, roughRanking, ...p.adjustments],
            datingReasons(dt, assetId),
          ),
        ),
        notes,
      });
      p.costBase -= p.costBase * fraction;
      p.reducedCostBase -= p.reducedCostBase * fraction;
      p.adjustments = p.adjustments.map((adj) => scaleAdjustment(adj, 1 - fraction));
      p.units -= take;
      matched += take;
    }
    prune(a.accountId, assetId);

    const shortfall = units - matched;
    if (!isZeroUnits(shortfall)) {
      const oversold = flag({
        code: 'oversold',
        activityId: a.id,
        assetId,
        message: `Sale of ${units} units but only ${matched} held in the account: ${shortfall} units have no parcel.`,
      });
      const proceeds = (proceedsTotal * shortfall) / units;
      disposals.push({
        activityId: a.id,
        kind: 'sale',
        accountId: a.accountId,
        assetId,
        symbol: a.symbol,
        parcelId: 'unmatched',
        acquired: a.date,
        disposed: a.date,
        units: shortfall,
        proceeds,
        costBase: 0,
        reducedCostBase: 0,
        gainOrLoss: proceeds,
        heldDays: 0,
        discountEligible: false,
        matching,
        matchingFrom,
        ...withReasons(combine([base], oversold)),
        notes: ['No parcel found for these units'],
      });
    }
  }
}

/** Whole parcels in order, and part of the last, until `units` are covered. */
function takeInOrder(parcels: Parcel[], units: number): { parcel: Parcel; units: number }[] {
  const picks: { parcel: Parcel; units: number }[] = [];
  let remaining = units;
  for (const p of parcels) {
    if (isZeroUnits(remaining)) break;
    const take = Math.min(p.units, remaining);
    picks.push({ parcel: p, units: take });
    remaining -= take;
  }
  return picks;
}

/** Units scale; cost base and acquisition date are kept (s 112-25). */
function splitParcel(p: Parcel, date: IsoDate, ratio: number) {
  p.units *= ratio;
  p.originalUnits *= ratio;
  // A new array: copies of a parcel (transfers, sales) must not share one.
  p.splits = [...(p.splits ?? []), { date, ratio }];
}

/**
 * Units held in one holding before each of `dates` (sorted): additions less
 * disposals, counted as before any split (as the parcels' weights are). Used for the AMIT weighting's total, which doesn't depend
 * on which parcels a sale takes.
 */
function unitsHeldBefore(
  activities: TaxActivity[],
  dates: IsoDate[],
  dateOf: (a: TaxActivity) => IsoDate,
  /** Units a transfer in adds when the parcels use other figures (its opening parcels). */
  unitsIn: (a: TaxActivity) => number | undefined = () => undefined,
): number[] {
  const out: number[] = [];
  let total = 0;
  let split = 1;
  let i = 0;
  for (const d of dates) {
    while (i < activities.length && dateOf(activities[i]!) < d) {
      const a = activities[i]!;
      const units = Math.abs(a.quantity ?? 0);
      switch (stepOf(a)) {
        case 'add':
          total += units;
          break;
        case 'transfer_in':
          total += unitsIn(a) ?? units;
          break;
        case 'sell':
        case 'transfer_out':
          total = Math.max(0, total - units);
          break;
        case 'split': {
          const ratio = a.amount ?? a.quantity;
          if (ratio != null && ratio > 0) {
            total *= ratio;
            split *= ratio;
          }
          break;
        }
      }
      i++;
    }
    out.push(total / split);
  }
  return out;
}

/**
 * Gain if proceeds exceed the cost base (s 104-10(4)); loss if below the reduced
 * cost base (s 104-10(4)); otherwise neither.
 */
export function gainOrLoss(proceeds: number, costBase: number, reducedCostBase: number): number {
  if (proceeds > costBase) return proceeds - costBase;
  if (proceeds < reducedCostBase) return proceeds - reducedCostBase;
  return 0;
}

/**
 * A sale's CGT lines with a choice of parcels (design spec, "Parcel management"): a method,
 * the parcels themselves, or null for the portfolio default. The parcels are rebuilt for the
 * sale's holding with that choice in place of any saved one, so the figures are the ones
 * saving it would give, AMIT shares included. `applied` is false when chosen parcels don't
 * fit the open parcels or the units sold (then the default method's lines are returned).
 */
export function previewSale(
  input: ParcelInput,
  saleId: string,
  choice:
    | { method: MatchingMethod; picks?: { parcelId: string; units: number }[] }
    | { picks: { parcelId: string; units: number }[] }
    | null,
): { disposals: Disposal[]; applied: boolean } {
  const sale = input.activities.find((a) => a.id === saleId);
  if (!sale?.assetId) return { disposals: [], applied: false };
  const selection: ParcelSelection | null = choice
    ? {
        kind: 'parcel_selection',
        activityId: saleId,
        fingerprint: '',
        status: 'confirmed',
        updatedAt: '',
        ...('method' in choice
          ? { method: choice.method, picks: choice.picks ?? [] }
          : { picks: choice.picks }),
      }
    : null;
  const r = buildParcels({
    ...input,
    activities: input.activities.filter((a) => a.assetId === sale.assetId),
    parcelSelections: [
      ...(input.parcelSelections ?? []).filter((s) => s.activityId !== saleId),
      ...(selection ? [selection] : []),
    ],
  });
  return {
    // The sale's lines, and any E10 gain its parcels make just before it.
    disposals: r.disposals.filter(
      (d) => (d.activityId === saleId && d.kind === 'sale') || d.atSale === saleId,
    ),
    applied: !r.issues.some((i) => i.code === 'bad_parcel_selection' && i.activityId === saleId),
  };
}

const NOTE_ROUGH_RANKING =
  'Minimise CGT ranked these parcels on the gain from the purchase cost, without the deferred gain at 30 June 2027, the 30 June 2027 value of a pre-CGT parcel, or indexation: other parcels may give less CGT.';

/** An adjustment's dates: `effective` only when it takes effect on another day. */
function adjustmentDates(
  date: IsoDate,
  effective: IsoDate,
): { date: IsoDate; effective?: IsoDate } {
  return effective === date ? { date } : { date, effective };
}

/** A part of a parcel's adjustment, for the units that go with that part (a sale or transfer). */
function scaleAdjustment(adj: CostAdjustment, fraction: number): CostAdjustment {
  return {
    ...adj,
    amountAud: adj.amountAud * fraction,
    ...(adj.requestedAud == null ? {} : { requestedAud: adj.requestedAud * fraction }),
  };
}
