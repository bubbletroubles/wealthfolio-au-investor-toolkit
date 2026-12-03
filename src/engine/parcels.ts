// CGT parcels: every event that adds units creates a parcel, every event that
// removes units consumes parcels (design spec, "CGT parcels").
import { discountPercentage } from './cgt';
import { addDays, daysBetween, parseIsoDate, POST_2027_START } from './dates';
import { discountTest, requiresPost2027Rules } from './discount';
import { fingerprintMatches } from './fingerprint';
import { defaultMethodFor, effectiveMethod, keptDiscountRate, METHOD_LABEL, orderParcels, samePicks } from './matching';
import { isZeroAmount, isZeroUnits } from './money';
import { worstStatus } from './status';
import type {
  CostAdjustment,
  Disposal,
  Issue,
  OpeningParcel,
  Parcel,
  ParcelResult,
  ParcelSelection,
  Settings,
  IsoDate,
  MatchingLabel,
  MatchingMethod,
  SalePool,
  Status,
  TaxActivity,
} from './types';

export interface ParcelInput {
  activities: TaxActivity[];
  parcelSelections?: ParcelSelection[];
  openingParcels?: OpeningParcel[];
  settings?: Partial<Pick<Settings, 'accounts' | 'taxpayers' | 'matchingDefaults' | 'accountMatching'>>;
  /**
   * AMIT cost base adjustments (ADJUSTMENT activity id → fund year and record dates),
   * spread by the record dates each parcel was on the register for (design spec,
   * "AMIT apportionment across parcels"). Adjustments not listed are spread by units
   * held on their own date.
   */
  amitWeighting?: Map<string, AmitWeighting>;
}

/** How one AMIT cost base adjustment is spread across parcels. */
export interface AmitWeighting {
  /** First and last day of the fund's income year the adjustment is for. */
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
  /** Status of the saved details the dates come from (stale details: needs_review). */
  datesStatus?: Status;
}

/**
 * The ex-date for a record date: one business day before it under ASX T+2 settlement
 * (ASX Settlement Operating Rules), so units held at the start of the ex-date are on the
 * register. Weekends and ASX trading holidays are skipped. `certain` is false when a day
 * in between might be a substitute holiday (a fixed-date holiday falling on a weekend),
 * which the ASX calendar decides year by year: the result is then an estimate.
 */
export function exDateForRecordDate(recordDate: IsoDate): { date: IsoDate; certain: boolean } {
  let d = addDays(recordDate, -1);
  let certain = true;
  for (;;) {
    const { y, m, d: day } = parseIsoDate(d);
    const dow = new Date(Date.UTC(y, m - 1, day)).getUTCDay();
    const kind = asxHoliday(d);
    if (dow === 0 || dow === 6 || kind === 'holiday') {
      d = addDays(d, -1);
      continue;
    }
    if (kind === 'maybe') {
      certain = false;
      d = addDays(d, -1);
      continue;
    }
    return { date: d, certain };
  }
}

/**
 * ASX trading holidays: New Year's Day, Australia Day, Good Friday, Easter Monday, Anzac
 * Day, the King's Birthday (second Monday in June), Christmas Day and Boxing Day. When a
 * fixed-date one falls on a weekend, the following Monday or Tuesday may be a substitute
 * holiday: 'maybe'.
 */
export function asxHoliday(date: IsoDate): 'holiday' | 'maybe' | null {
  const { y, m, d } = parseIsoDate(date);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const md = date.slice(5);
  if (['01-01', '01-26', '04-25', '12-25', '12-26'].includes(md)) return 'holiday';
  const easter = easterSunday(y);
  if (date === addDays(easter, -2) || date === addDays(easter, 1)) return 'holiday';
  if (m === 6 && dow === 1 && d >= 8 && d <= 14) return 'holiday';
  // A Monday or Tuesday within two days after a fixed-date holiday on a weekend.
  if (dow === 1 || dow === 2) {
    for (const fixed of ['01-01', '01-26', '04-25', '12-25', '12-26']) {
      const h = `${y}-${fixed}`;
      const hd = new Date(Date.UTC(y, Number(fixed.slice(0, 2)) - 1, Number(fixed.slice(3)))).getUTCDay();
      const gap = daysBetween(h, date);
      if ((hd === 0 || hd === 6) && gap >= 1 && gap <= 3) return 'maybe';
    }
  }
  return null;
}

/** Easter Sunday (Gregorian), by the anonymous Gregorian algorithm. */
function easterSunday(y: number): IsoDate {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Calendar days before a record date in which a trade makes the exact ex-date matter.
 * A judgement, not a rule: the ex-date is one business day before the record date (ASX
 * T+2 settlement), and the worst calendar cases put it 5 calendar days earlier (a record
 * date on the Tuesday after Easter has its ex-date on the Thursday before Good Friday;
 * Christmas and Boxing Day near a weekend, with a substitute holiday, are similar). Seven
 * covers those with a margin for one unforeseen closure (such as the National Day of
 * Mourning, 22 September 2022). A trade earlier than this is before any possible
 * ex-date, so it can't change who was on the register.
 */
const EX_DATE_WINDOW_DAYS = 7;

/** Core subtypes that move the cost base (Wealthfolio portfolio-engine-rules R7.4). */
export const SUBTYPE_RETURN_OF_CAPITAL = 'RETURN_OF_CAPITAL';
export const SUBTYPE_NOTIONAL_DISTRIBUTION = 'NOTIONAL_DISTRIBUTION';
export const SUBTYPE_DRIP = 'DRIP';

/** Transfers more than this many days apart are not paired automatically. */
const TRANSFER_PAIR_WINDOW_DAYS = 7;

type Step = 'add' | 'cost' | 'split' | 'sell' | 'transfer_out' | 'transfer_in' | 'ignore';

function stepOf(a: TaxActivity): Step {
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
      if (a.subtype === SUBTYPE_RETURN_OF_CAPITAL || a.subtype === SUBTYPE_NOTIONAL_DISTRIBUTION) return 'cost';
      return 'ignore';
    default:
      return 'ignore';
  }
}

/**
 * Same-day order: additions, cost base adjustments, splits, sales, then
 * transfers out before transfers in so a same-day pair finds its units.
 */
const STEP_ORDER: Record<Step, number> = {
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
function unitsValue(a: TaxActivity): number | null {
  if (a.quantity != null && a.unitPrice != null) return Math.abs(a.quantity * a.unitPrice);
  if (a.amount != null) return Math.abs(a.amount);
  return null;
}

/** Fee to add to cost (BUY) or subtract from proceeds (SELL): zero when only the amount is known, since it may already include the fee. */
function feeOutsideValue(a: TaxActivity): number {
  return a.quantity != null && a.unitPrice != null ? Math.abs(a.fee ?? 0) : 0;
}

function holdingKey(accountId: string, assetId: string): string {
  return `${accountId}|${assetId}`;
}

interface TransferPair {
  outId: string;
  inId: string;
  /**
   * Units leave the source account on the earlier of the two dates and arrive on
   * the later, so a sale in the source account in between cannot use them.
   */
  outDate: string;
  inDate: string;
}

/**
 * Pair TRANSFER_OUT with TRANSFER_IN: by shared sourceGroupId (a linked transfer),
 * else same asset and units, a different account, within a few days.
 */
export function pairTransfers(activities: TaxActivity[]): Map<string, TransferPair> {
  const outs = activities.filter((a) => a.type === 'TRANSFER_OUT' && a.assetId);
  const ins = activities.filter((a) => a.type === 'TRANSFER_IN' && a.assetId);
  const used = new Set<string>();
  const pairs = new Map<string, TransferPair>();

  const link = (o: TaxActivity, i: TaxActivity) => {
    used.add(o.id);
    used.add(i.id);
    const [early, late] = o.date <= i.date ? [o.date, i.date] : [i.date, o.date];
    const pair = { outId: o.id, inId: i.id, outDate: early, inDate: late };
    pairs.set(o.id, pair);
    pairs.set(i.id, pair);
  };

  for (const i of ins) {
    if (!i.sourceGroupId) continue;
    const o = outs.find((x) => !used.has(x.id) && x.sourceGroupId === i.sourceGroupId && x.assetId === i.assetId);
    if (o) link(o, i);
  }
  for (const i of ins) {
    if (used.has(i.id)) continue;
    const candidates = outs
      .filter(
        (o) =>
          !used.has(o.id) &&
          o.assetId === i.assetId &&
          o.accountId !== i.accountId &&
          o.quantity != null &&
          i.quantity != null &&
          isZeroUnits(Math.abs(o.quantity) - Math.abs(i.quantity)) &&
          Math.abs(daysBetween(o.date, i.date)) <= TRANSFER_PAIR_WINDOW_DAYS,
      )
      .sort((x, y) => Math.abs(daysBetween(x.date, i.date)) - Math.abs(daysBetween(y.date, i.date)));
    const o = candidates[0];
    if (o) link(o, i);
  }
  return pairs;
}

/**
 * The status of a transfer in's saved opening parcels, as the parcels see them
 * (openingParcelsFor): Needs review when the transfer changed since they were saved
 * (CLAUDE.md, fingerprints), when they don't add up to the units transferred, or when
 * the transfer is now paired with a transfer out, so they aren't used at all.
 */
export function openingSetStatus(transfer: TaxActivity, parcels: OpeningParcel[], activities: TaxActivity[]): Status {
  const units = Math.abs(transfer.quantity ?? 0);
  const total = parcels.reduce((t, p) => t + p.units, 0);
  const review =
    parcels.some((p) => !fingerprintMatches(transfer, p.fingerprint)) ||
    !isZeroUnits(total - units) ||
    pairTransfers(activities.filter((a) => a.assetId === transfer.assetId)).has(transfer.id);
  return worstStatus(...parcels.map((p) => p.status), review ? 'needs_review' : undefined);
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
  const taxpayerOf = new Map((input.settings?.accounts ?? []).map((a) => [a.accountId, a.taxpayerId]));
  // The CGT discount of the account's taxpayer (s 115-100), for "lowest gain first".
  const discountRateOf = (accountId: string) => {
    const tps = input.settings?.taxpayers ?? [];
    const tp = tps.find((t) => t.id === taxpayerOf.get(accountId)) ?? tps[0];
    return discountPercentage(tp?.entity ?? 'individual');
  };
  const salePools: Record<string, SalePool> = {};
  const pairs = pairTransfers(activities);

  const parcels: Parcel[] = [];
  const open = new Map<string, Parcel[]>(); // holdingKey → open parcels in acquisition order
  const disposals: Disposal[] = [];
  const issues: Issue[] = [];
  const inTransit = new Map<string, Parcel[]>(); // TRANSFER_OUT id → parcels removed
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
      x.acquired === y.acquired ? (createdSeq.get(x.id) ?? 0) - (createdSeq.get(y.id) ?? 0) : x.acquired < y.acquired ? -1 : 1,
    );
  };

  const prune = (accountId: string, assetId: string) => {
    const key = holdingKey(accountId, assetId);
    open.set(
      key,
      holding(accountId, assetId).filter((p) => !isZeroUnits(p.units)),
    );
  };

  const flagCurrency = (a: TaxActivity) => {
    if (a.currency && a.currency !== 'AUD') {
      issues.push({
        code: 'non_aud_currency',
        activityId: a.id,
        assetId: a.assetId,
        message: `Activity in ${a.currency}: foreign currency conversion is not supported yet, amounts are used as entered.`,
      });
      return true;
    }
    return false;
  };

  // A sale in the account units arrive in on the same day comes after the arrival;
  // other same-day sales keep their place before transfers.
  const arrivals = new Set(
    activities.filter((a) => a.type === 'TRANSFER_IN' && pairs.has(a.id)).map((a) => `${pairs.get(a.id)!.inDate}|${a.accountId}|${a.assetId}`),
  );
  const rankOf = (a: TaxActivity) => {
    const step = stepOf(a);
    if (step === 'sell' && arrivals.has(`${sortKey(a)}|${a.accountId}|${a.assetId}`)) return STEP_ORDER.transfer_in + 0.5;
    return STEP_ORDER[step];
  };
  const sortKey = (a: TaxActivity) => {
    const pair = pairs.get(a.id);
    if (!pair) return a.date;
    return a.id === pair.outId ? pair.outDate : pair.inDate;
  };
  const ordered = activities
    .filter((a) => stepOf(a) !== 'ignore' && a.assetId)
    .sort((x, y) => {
      const dx = sortKey(x);
      const dy = sortKey(y);
      if (dx !== dy) return dx < dy ? -1 : 1;
      const sx = rankOf(x);
      const sy = rankOf(y);
      if (sx !== sy) return sx - sy;
      if (x.createdAt !== y.createdAt) return x.createdAt < y.createdAt ? -1 : 1;
      return x.id < y.id ? -1 : 1;
    });

  // AMIT adjustments spread by record dates (design spec, "AMIT apportionment across
  // parcels"): each parcel's weight is the units it held at each record date of the fund
  // year, so a parcel sold during the year still takes its share, applied just before the
  // sale (s 104-107A: the adjustment is made at the end of the income year or, if earlier,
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
    reached: boolean;
    applied: boolean;
    status: Status;
    /** Weight on units that left the taxpayer's accounts (an unpaired transfer out). */
    lost: number;
  }
  const weighted: Weighted[] = [];
  for (const a of ordered) {
    const w = input.amitWeighting?.get(a.id);
    if (!w || stepOf(a) !== 'cost' || a.type !== 'ADJUSTMENT') continue;
    const holdingActs = ordered.filter((x) => x.accountId === a.accountId && x.assetId === a.assetId);
    // An ex-date entered from the payment advice wins. One worked out (one business day
    // before the record date) can be wrong: a substitute holiday, or an exchange closure
    // no calendar rule knows. It only matters if units changed in the days just before the
    // record date; with none, every candidate day sees the same units.
    const changedNear = (recordDate: IsoDate) =>
      holdingActs.some((x) => {
        const step = stepOf(x);
        const d = sortKey(x);
        // A split counts: units at each record date are counted as they stood then, so a
        // split on the wrong side of the ex-date changes the share.
        return step !== 'cost' && d >= addDays(recordDate, -EX_DATE_WINDOW_DAYS) && d <= recordDate;
      });
    const exDates = w.recordDates?.map((r) =>
      r.exDate ? { date: r.exDate, certain: true } : { date: exDateForRecordDate(r.recordDate).date, certain: !changedNear(r.recordDate) },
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
      reached: false,
      applied: false,
      status: worstStatus(
        a.currency && a.currency !== 'AUD'
          ? 'needs_review'
          : w.recordDates
          ? datesCertain && !w.yearEstimated
            ? 'confirmed'
            : 'estimated'
          : // No record dates: exact when units were steady all year; otherwise not known.
          w.unitsSteady
          ? w.yearEstimated
            ? 'estimated'
            : 'confirmed'
          : 'needs_review',
        w.datesStatus,
      ),
      lost: 0,
    });
    if (exDates && !datesCertain) {
      issues.push({
        code: 'amit_ex_date_estimated',
        activityId: a.id,
        assetId: a.assetId,
        message:
          'Units changed in the days before a record date for this AMIT cost base change, so the exact ex-date decides who was on the register: enter the ex-date from the payment advice to confirm it.',
      });
    }
    if (w.yearEstimated) {
      issues.push({
        code: 'amit_adjustment_unmatched',
        activityId: a.id,
        assetId: a.assetId,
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
        for (const p of holding(x.accountId, x.assetId)) x.weights.set(p.id, (x.weights.get(p.id) ?? 0) + p.units);
        x.taken++;
      }
      if (x.reached && !x.applied && x.taken === x.snapshots.length) applyWeighted(x);
    }
  };

  // Holdings at the end of 30 June 2027, in the accounts that held them then (design spec,
  // "CGT changes from 1 July 2027"): taken before the first activity from 1 July 2027.
  let heldAtTransition: { accountId: string; assetId: string; symbol: string | null }[] | null = null;
  const captureHeldAtTransition = () => {
    if (heldAtTransition) return;
    heldAtTransition = [];
    const held = heldAtTransition;
    const note = (accountId: string, p: Parcel) => {
      if (p.units > 1e-9 && !held.some((h) => h.accountId === accountId && h.assetId === p.assetId)) {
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
    const foreign = flagCurrency(a);
    const baseStatus: Status = foreign ? 'needs_review' : 'confirmed';

    if (step === 'add') {
      const units = Math.abs(a.quantity ?? 0);
      if (isZeroUnits(units)) continue;
      // Cost base first element plus incidental costs (s 110-25(2), (3)): brokerage is the fee.
      // A DRP allotment's cost base is the amount reinvested (ATO, "Dividend reinvestment plans").
      const known = unitsValue(a);
      // No price and no amount: the cost is unknown, which is not the same as zero.
      if (known == null) {
        issues.push({
          code: 'cost_base_unknown',
          activityId: a.id,
          assetId,
          message: 'This acquisition has no price or amount in Wealthfolio, so its cost base is unknown: add it to the activity.',
        });
      }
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
        status: known == null ? 'needs_review' : baseStatus,
      });
      continue;
    }

    if (step === 'split') {
      // SPLIT carries the ratio in amount (Wealthfolio R1.5). Units scale; cost base and
      // acquisition date are kept (ATO, "Share splits and consolidations": no CGT event, s 112-25).
      const ratio = a.amount ?? a.quantity;
      if (ratio == null || !(ratio > 0)) {
        issues.push({ code: 'split_without_ratio', activityId: a.id, assetId, message: 'Split has no usable ratio.' });
        continue;
      }
      for (const p of holding(a.accountId, assetId)) {
        p.units *= ratio;
        p.originalUnits *= ratio;
      }
      continue;
    }

    if (step === 'cost') {
      applyCostAdjustment(a, assetId, baseStatus);
      continue;
    }

    if (step === 'sell') {
      sell(a, assetId, baseStatus);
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
      // A problem on the outgoing leg (say a foreign currency) travels with the units.
      inTransit.set(
        a.id,
        moved.taken.map((p) => ({ ...p, status: worstStatus(p.status, baseStatus) })),
      );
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
        if (crossesTaxpayers) {
          issues.push({
            code: 'transfer_between_taxpayers',
            activityId: a.id,
            assetId,
            message:
              'Units moved between accounts of different taxpayers: a change of ownership is a CGT event (s 104-10), which is not handled yet.',
          });
        }
        // Same owner: no CGT event; parcels keep their dates and cost (Wealthfolio R2.4).
        const movedWeights = weightsInTransit.get(pair.outId) ?? [];
        for (const p of moved) {
          const id = `${p.id}@${a.id}`;
          addParcel({
            ...p,
            id,
            accountId: a.accountId,
            adjustments: [...p.adjustments],
            via: [...p.via, pair.outId, a.id],
            status: crossesTaxpayers ? 'needs_review' : worstStatus(p.status, baseStatus),
          });
          // The units keep the AMIT weight they earned on the source account's record dates.
          for (const m of movedWeights) {
            if (m.parcelId !== p.id) continue;
            if (!m.x.applied) {
              m.x.weights.set(id, (m.x.weights.get(id) ?? 0) + m.weight);
              continue;
            }
            const arrived = open.get(holdingKey(a.accountId, assetId))?.find((q) => q.id === id);
            if (arrived && m.x.totalWeight > 0) applyShare(arrived, (m.x.amount * m.weight) / m.x.totalWeight, m.x.increase, m.x.activity, m.x.status, m.x.w.fyEnd);
          }
        }
        inTransit.delete(pair.outId);
        weightsInTransit.delete(pair.outId);
        continue;
      }
      openingParcelsFor(a, assetId, baseStatus);
      continue;
    }
  }

  takeSnapshots(null);
  captureHeldAtTransition();
  for (const list of weightsInTransit.values()) for (const m of list) m.x.lost += m.weight;
  for (const x of weighted) if (x.applied && x.lost > 0 && !issues.some((i) => i.code === 'amit_share_unapplied' && i.activityId === x.activity.id)) reportLost(x);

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

  return { parcels, disposals, issues, heldAtTransition: heldAtTransition ?? [], salePools };

  // -------------------------------------------------------------------------

  /** `transferId`: a paired transfer out, whose units carry their AMIT weight to the new account. */
  function takeFifo(accountId: string, assetId: string, units: number, transferId?: string): { taken: Parcel[]; shortfall: number } {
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
        adjustments: p.adjustments.map((adj) => ({ ...adj, amountAud: adj.amountAud * fraction })),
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
      p.adjustments = p.adjustments.map((adj) => ({ ...adj, amountAud: adj.amountAud * (1 - fraction) }));
      p.units -= take;
      remaining -= take;
    }
    prune(accountId, assetId);
    return { taken, shortfall: isZeroUnits(remaining) ? 0 : remaining };
  }

  function openingParcelsFor(a: TaxActivity, assetId: string, baseStatus: Status) {
    const units = Math.abs(a.quantity ?? 0);
    const ops = openings.get(a.id);
    if (ops && ops.length > 0) {
      const total = ops.reduce((t, op) => t + op.units, 0);
      const mismatch = !isZeroUnits(total - units);
      if (mismatch) {
        issues.push({
          code: 'opening_parcel_units_mismatch',
          activityId: a.id,
          assetId,
          message: `Opening parcels cover ${total} units but the transfer in is ${units} units.`,
        });
      }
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
          status: worstStatus(op.status, baseStatus, mismatch ? 'needs_review' : undefined),
        });
      }
      return;
    }
    if (isZeroUnits(units)) return;
    issues.push({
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
      status: 'needs_review',
    });
  }

  /** Apply an AMIT adjustment to the parcels still holding weight for it (at the end of the year). */
  function applyWeighted(x: Weighted) {
    x.applied = true;
    if (isZeroAmount(x.amount)) return;
    if (!(x.totalWeight > 0)) {
      issues.push({
        code: 'cost_adjustment_without_parcels',
        activityId: x.activity.id,
        assetId: x.assetId,
        message: 'AMIT cost base change on a holding with no units in this account on the year’s record dates.',
      });
      return;
    }
    reportLost(x);
    // Every open parcel still holding weight, including units since moved to another account.
    for (const list of open.values()) {
      for (const p of list) {
        if (p.assetId !== x.assetId) continue;
        const wgt = x.weights.get(p.id) ?? 0;
        if (!(wgt > 0)) continue;
        x.weights.set(p.id, 0);
        applyShare(p, (x.amount * wgt) / x.totalWeight, x.increase, x.activity, x.status, x.w.fyEnd);
      }
    }
  }

  /** Units that left with no matching transfer in took a share nobody holds now. */
  function reportLost(x: Weighted) {
    if (!(x.lost > 0) || !(x.totalWeight > 0)) return;
    x.status = 'needs_review';
    const missing = Math.round(((x.amount * x.lost) / x.totalWeight) * 100) / 100;
    issues.push({
      code: 'amit_share_unapplied',
      activityId: x.activity.id,
      assetId: x.assetId,
      message: `Units transferred out with no matching transfer in had a share of this AMIT cost base change (about $${missing.toFixed(2)}), which isn't applied to any parcel. If they left your ownership, record the transfer as a sale.`,
    });
  }

  /**
   * A parcel's shares per unit of the AMIT cost base changes not yet applied to it, as
   * amitShareBeforeSale would give them (positive raises the cost base), earliest year
   * first. Changes nothing.
   */
  function pendingAmitShares(p: Parcel): { perUnit: number; fyEnd: IsoDate }[] {
    const shares: { perUnit: number; fyEnd: IsoDate }[] = [];
    for (const x of weighted) {
      if (x.applied || x.assetId !== p.assetId || !(x.totalWeight > 0) || !(p.units > 0)) continue;
      const wgt = x.weights.get(p.id) ?? 0;
      if (!(wgt > 0)) continue;
      const share = (x.amount * wgt) / p.units / x.totalWeight;
      shares.push({ perUnit: x.increase ? share : -share, fyEnd: x.w.fyEnd });
    }
    return shares.sort((m, n) => (m.fyEnd < n.fyEnd ? -1 : m.fyEnd > n.fyEnd ? 1 : 0));
  }

  /**
   * The AMIT shares of units about to be sold, applied just before the sale
   * (s 104-107A(4)): positive raises the sold units' cost base.
   */
  function amitShareBeforeSale(
    p: Parcel,
    take: number,
    sale: TaxActivity,
  ): { shares: { amount: number; x: Weighted }[]; status: Status | undefined; notes: string[] } {
    const shares: { amount: number; x: Weighted }[] = [];
    let status: Status | undefined;
    const notes: string[] = [];
    for (const x of weighted) {
      if (x.applied || x.assetId !== p.assetId) continue;
      const wgt = x.weights.get(p.id) ?? 0;
      if (wgt > 0 && x.totalWeight > 0) {
        const sold = (wgt * take) / p.units;
        x.weights.set(p.id, wgt - sold);
        const share = (x.amount * sold) / x.totalWeight;
        shares.push({ amount: x.increase ? share : -share, x });
        status = worstStatus(status, x.status);
        notes.push('Includes its share of the AMIT cost base change for the year, applied before the sale');
      } else if (x.accountId === sale.accountId && !x.w.recordDates && !x.w.unitsSteady && sale.date >= x.w.fyStart && sale.date <= x.w.fyEnd) {
        // Units at 30 June can't give a share to units sold during the year.
        status = 'needs_review';
        notes.push('Sold during a year with an AMIT cost base change: enter the record dates of that year’s distributions to work out its share');
        issues.push({
          code: 'amit_record_dates_missing',
          activityId: sale.id,
          assetId: p.assetId,
          message:
            'Sold during a year with an AMIT cost base change. Enter the record date on each of that year’s distributions, so the sold units take their share of it.',
        });
      }
    }
    shares.sort((m, n) => (m.x.w.fyEnd < n.x.w.fyEnd ? -1 : m.x.w.fyEnd > n.x.w.fyEnd ? 1 : 0));
    return { shares, status, notes };
  }

  /**
   * Raise or lower one parcel's cost base by its share of an adjustment. `eventDate`:
   * when a gain from a reduction larger than the cost base happens; for an AMIT excess,
   * just before the end of the fund year (s 104-107B(4)), whatever date the adjustment
   * carries in Wealthfolio.
   */
  function applyShare(p: Parcel, share: number, increase: boolean, a: TaxActivity, status: Status, eventDate: IsoDate = a.date) {
    if (increase) {
      // AMIT cost base net amount shortfall raises cost base and reduced cost base
      // (ITAA 1997 s 104-107B(3)-(4)).
      p.costBase += share;
      p.reducedCostBase += share;
      p.adjustments.push({ activityId: a.id, date: a.date, amountAud: share, status });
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
    p.adjustments.push({ activityId: a.id, date: a.date, amountAud: -applied, status });
    if (!isZeroAmount(excess)) {
      const dt = discountTest(p.acquired, eventDate);
      const post2027 = requiresPost2027Rules(eventDate);
      disposals.push({
        activityId: a.id,
        kind: 'capital_return_excess',
        accountId: p.accountId,
        assetId: p.assetId,
        symbol: p.symbol,
        parcelId: p.id,
        acquired: p.acquired,
        disposed: eventDate,
        units: 0,
        proceeds: excess,
        costBase: 0,
        reducedCostBase: 0,
        gainOrLoss: excess,
        heldDays: dt.heldDays,
        discountEligible: dt.eligible && !post2027,
        // Not part of a sale: no parcels were matched.
        matching: null,
        status: worstStatus(status, p.status, ...p.adjustments.map((x) => x.status), post2027 || dt.leapDayAmbiguous ? 'needs_review' : undefined),
        notes: ['Return of capital exceeded the cost base'],
      });
    }
  }

  function applyCostAdjustment(a: TaxActivity, assetId: string, baseStatus: Status) {
    const weightedAdj = weightedById.get(a.id);
    if (weightedAdj) {
      weightedAdj.reached = true;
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
      issues.push({
        code: 'cost_adjustment_without_parcels',
        activityId: a.id,
        assetId,
        message: 'Cost base adjustment on a holding with no open parcels in this account.',
      });
      return;
    }
    const increase = a.subtype === SUBTYPE_NOTIONAL_DISTRIBUTION;
    // Not tied to a fund year (a cash return of capital, or a holding not set up as a
    // trust): spread by units held on the activity's date, marked Estimated.
    const status: Status = worstStatus(baseStatus, 'estimated');
    issues.push({
      code: 'cost_adjustment_by_units',
      activityId: a.id,
      assetId,
      message: 'Cost base adjustment spread across parcels by units held on the activity date. If this holding is an ETF or managed fund, set its type in Settings → Holdings.',
    });
    for (const p of list) applyShare(p, (amount * p.units) / totalUnits, increase, a, status);
  }

  function sell(a: TaxActivity, assetId: string, activityStatus: Status) {
    const units = Math.abs(a.quantity ?? 0);
    if (isZeroUnits(units)) return;
    // No price and no amount: the proceeds are unknown, which is not the same as zero.
    const proceedsKnown = unitsValue(a) != null;
    if (!proceedsKnown) {
      issues.push({
        code: 'proceeds_unknown',
        activityId: a.id,
        assetId,
        message: 'This sale has no price or amount in Wealthfolio, so its proceeds are unknown: add them to the activity.',
      });
    }
    const baseStatus: Status = proceedsKnown ? activityStatus : 'needs_review';
    // Capital proceeds net of brokerage: brokerage on sale is a cost base element
    // (s 110-25(2)); netting it off proceeds gives the same gain, as the ATO shows it.
    const proceedsTotal = (unitsValue(a) ?? 0) - feeOutsideValue(a);
    const post2027 = requiresPost2027Rules(a.date);
    if (post2027) {
      issues.push({
        code: 'post_2027_rules_required',
        activityId: a.id,
        assetId,
        message: 'Sale on or after 1 July 2027 requires the post-2027 CGT rules, which are not applied yet.',
      });
    }

    const list = holding(a.accountId, assetId);
    // The parcels as the sale sees them: each with its share of any AMIT cost base change
    // still to apply, which is applied just before the sale (s 104-107A(4)), so a method
    // ranks parcels on the gain the sale will realise. Copies: the parcels are not changed.
    // As at the sale: each year's share in turn, an excess over the cost base being an E10
    // gain at the sale or the fund year end if earlier, and the base staying at 0 (s 104-107E),
    // exactly as the sale applies them below.
    // The taxpayer's discount (s 115-100): the one kept if the account's methods were kept on a
    // move or an entity change, so the sale ranks its parcels as it did when reported.
    const taxpayerRate = keptDiscountRate(input.settings, a.accountId, a.date) ?? discountRateOf(a.accountId);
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
        // Discounted at its own date, even when the sale is from 1 July 2027: the taxpayer's
        // discount then, kept if the entity or taxpayer changed between it and the sale.
        const whenRate = keptDiscountRate(input.settings, a.accountId, when) ?? discountRateOf(a.accountId);
        taxable += discountTest(p.acquired, when).eligible && !requiresPost2027Rules(when) ? -cost * (1 - whenRate) : -cost;
        cost = 0;
      }
      if (gain > 0) excess[p.id] = { perUnit: gain, taxablePerUnit: taxable };
      return { ...p, costBase: cost * p.units, reducedCostBase: reduced * p.units, adjustments: p.adjustments.map((x) => ({ ...x })) };
    });
    const byId = new Map(list.map((p) => [p.id, p]));
    const pick = (m: MatchingMethod) => takeInOrder(orderParcels(m, atSale, saleContext), units).map((x) => ({ parcel: byId.get(x.parcel.id)!, units: x.units }));
    let picks: { parcel: Parcel; units: number }[] | null = null;
    // No selection: the taxpayer's default method from the date it was chosen, else FIFO
    // (design spec, "Parcel management").
    const saleContext = {
      date: a.date,
      proceedsPerUnit: proceedsKnown ? proceedsTotal / units : null,
      discountRate: post2027 ? 0 : taxpayerRate,
      excess,
    };
    // A gain-based method needs the proceeds; without them, oldest first (effectiveMethod).
    const method = effectiveMethod(defaultMethodFor(input.settings, a.accountId, a.date), saleContext);
    let matching: MatchingLabel = METHOD_LABEL[method];
    let selectionStatus: Status | undefined;
    const pool: SalePool = {
      activityId: a.id,
      accountId: a.accountId,
      assetId,
      date: a.date,
      units,
      proceedsPerUnit: saleContext.proceedsPerUnit,
      discountRate: saleContext.discountRate,
      parcels: atSale,
      matching,
      excess,
      chosenForSale: false,
      defaultMethod: method,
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
      for (const pk of sel.picks) perParcel.set(pk.parcelId, (perParcel.get(pk.parcelId) ?? 0) + pk.units);
      const resolved = [...perParcel].map(([parcelId, u]) => ({ parcel: list.find((p) => p.id === parcelId), units: u }));
      const valid =
        resolved.every((r) => r.parcel && r.units > 0 && r.units <= r.parcel.units + 1e-9) &&
        isZeroUnits(resolved.reduce((t, r) => t + r.units, 0) - units);
      if (valid) {
        picks = resolved as { parcel: Parcel; units: number }[];
        matching = selMethod ? METHOD_LABEL[selMethod] : 'SPECIFIC';
        selectionStatus = sel.status;
        pool.chosenForSale = true;
        // The method would now take other parcels: an earlier activity or choice changed.
        if (methodPicks && !samePicks(sel.picks, methodPicks.map((x) => ({ parcelId: x.parcel.id, units: x.units })))) {
          selectionStatus = 'needs_review';
          // The saved parcels are no longer the method's: say they were chosen, not the method.
          matching = 'SPECIFIC';
          issues.push({
            code: 'parcel_choice_changed',
            activityId: a.id,
            assetId,
            message: `The parcels saved for this sale are no longer the ones ${METHOD_LABEL[selMethod!]} picks, because an earlier activity or parcel choice changed: open it and save again.`,
          });
        }
      } else if (methodPicks) {
        picks = methodPicks;
        matching = METHOD_LABEL[selMethod!];
        selectionStatus = 'needs_review';
        issues.push({
          code: 'bad_parcel_selection',
          activityId: a.id,
          assetId,
          message: `The parcels saved for this sale are no longer all held before it: ${METHOD_LABEL[selMethod!]} now picks others. Open it and save again.`,
        });
      } else {
        issues.push({
          code: 'bad_parcel_selection',
          activityId: a.id,
          assetId,
          message: `Saved parcel selection no longer matches the open parcels or the units sold: the default method (${METHOD_LABEL[method]}) was used instead. Choose the parcels again.`,
        });
        selectionStatus = 'needs_review';
      }
    } else if (sel && methodPicks) {
      // A method with no parcels recorded: it picks each time.
      picks = methodPicks;
      matching = METHOD_LABEL[selMethod!];
      selectionStatus = sel.status;
      pool.chosenForSale = true;
    }

    pool.matching = matching;
    // The portfolio default within the account (design spec, "Matching sales to parcels").
    if (!picks) picks = pick(method);

    let matched = 0;
    for (const { parcel: p, units: take } of picks) {
      const fraction = take / p.units;
      const amit = amitShareBeforeSale(p, take, a);
      // Each year's share in turn (s 104-107A(4)): an excess larger than the cost base at
      // that point is a capital gain, CGT event E10 (s 104-107E), and the base stays at 0.
      // It happens just before the sale, or at the end of the fund year if that was earlier.
      let costBase = p.costBase * fraction;
      let reducedCostBase = p.reducedCostBase * fraction;
      for (const sh of amit.shares) {
        costBase += sh.amount;
        reducedCostBase = Math.max(0, reducedCostBase + sh.amount);
        if (costBase >= 0) continue;
        const gain = -costBase;
        costBase = 0;
        if (isZeroAmount(gain)) continue;
        const when = a.date < sh.x.w.fyEnd ? a.date : sh.x.w.fyEnd;
        const dt = discountTest(p.acquired, when);
        const post2027 = requiresPost2027Rules(when);
        disposals.push({
          activityId: sh.x.activity.id,
          kind: 'capital_return_excess',
          accountId: a.accountId,
          assetId,
          symbol: p.symbol,
          parcelId: p.id,
          acquired: p.acquired,
          disposed: when,
          units: 0,
          proceeds: gain,
          costBase: 0,
          reducedCostBase: 0,
          gainOrLoss: gain,
          heldDays: dt.heldDays,
          discountEligible: dt.eligible && !post2027,
          // Part of this sale, so its parcels were chosen the same way.
          matching,
          atSale: a.id,
          status: worstStatus(sh.x.status, p.status, post2027 || dt.leapDayAmbiguous ? 'needs_review' : undefined),
          notes: ['AMIT excess exceeded the cost base of the units sold'],
        });
      }
      const proceeds = (proceedsTotal * take) / units;
      const dt = discountTest(p.acquired, a.date);
      const notes: string[] = [...amit.notes];
      if (dt.leapDayAmbiguous) notes.push('Acquired 29 February; sold the day after the 28 February anniversary');
      disposals.push({
        activityId: a.id,
        kind: 'sale',
        accountId: a.accountId,
        assetId,
        symbol: p.symbol ?? a.symbol,
        parcelId: p.id,
        acquired: p.acquired,
        disposed: a.date,
        units: take,
        proceeds,
        costBase,
        reducedCostBase,
        gainOrLoss: gainOrLoss(proceeds, costBase, reducedCostBase),
        heldDays: dt.heldDays,
        discountEligible: dt.eligible && !post2027,
        matching,
        status: worstStatus(
          baseStatus,
          p.status,
          selectionStatus,
          amit.status,
          ...p.adjustments.map((x) => x.status),
          post2027 || dt.leapDayAmbiguous ? 'needs_review' : undefined,
        ),
        notes,
      });
      p.costBase -= p.costBase * fraction;
      p.reducedCostBase -= p.reducedCostBase * fraction;
      p.adjustments = p.adjustments.map((adj) => ({ ...adj, amountAud: adj.amountAud * (1 - fraction) }));
      p.units -= take;
      matched += take;
    }
    prune(a.accountId, assetId);

    const shortfall = units - matched;
    if (!isZeroUnits(shortfall)) {
      issues.push({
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
        status: 'needs_review',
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

/**
 * Units held in one holding before each of `dates` (sorted): additions less
 * disposals, scaled by splits. Used for the AMIT weighting's total, which doesn't depend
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
          if (ratio != null && ratio > 0) total *= ratio;
          break;
        }
      }
      i++;
    }
    out.push(total);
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
  choice: { method: MatchingMethod; picks?: { parcelId: string; units: number }[] } | { picks: { parcelId: string; units: number }[] } | null,
): { disposals: Disposal[]; applied: boolean } {
  const sale = input.activities.find((a) => a.id === saleId);
  if (!sale?.assetId) return { disposals: [], applied: false };
  const selection: ParcelSelection | null = choice
    ? { kind: 'parcel_selection', activityId: saleId, fingerprint: '', status: 'confirmed', updatedAt: '', ...('method' in choice ? { method: choice.method, picks: choice.picks ?? [] } : { picks: choice.picks }) }
    : null;
  const r = buildParcels({
    ...input,
    activities: input.activities.filter((a) => a.assetId === sale.assetId),
    parcelSelections: [...(input.parcelSelections ?? []).filter((s) => s.activityId !== saleId), ...(selection ? [selection] : [])],
  });
  return {
    // The sale's lines, and any E10 gain its parcels make just before it.
    disposals: r.disposals.filter((d) => (d.activityId === saleId && d.kind === 'sale') || d.atSale === saleId),
    applied: !r.issues.some((i) => i.code === 'bad_parcel_selection' && i.activityId === saleId),
  };
}
