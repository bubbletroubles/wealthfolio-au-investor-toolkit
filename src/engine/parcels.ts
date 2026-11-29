// CGT parcels: every event that adds units creates a parcel, every event that
// removes units consumes parcels (design spec, "CGT parcels").
import { daysBetween } from './dates';
import { discountTest, requiresPost2027Rules } from './discount';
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
  Status,
  TaxActivity,
} from './types';

export interface ParcelInput {
  activities: TaxActivity[];
  parcelSelections?: ParcelSelection[];
  openingParcels?: OpeningParcel[];
  settings?: Pick<Settings, 'accounts'>;
}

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

  for (const a of ordered) {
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
      const moved = takeFifo(a.accountId, assetId, units);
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
        for (const p of moved) {
          addParcel({
            ...p,
            id: `${p.id}@${a.id}`,
            accountId: a.accountId,
            adjustments: [...p.adjustments],
            status: crossesTaxpayers ? 'needs_review' : worstStatus(p.status, baseStatus),
          });
        }
        inTransit.delete(pair.outId);
        continue;
      }
      openingParcelsFor(a, assetId, baseStatus);
      continue;
    }
  }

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

  return { parcels, disposals, issues };

  // -------------------------------------------------------------------------

  function takeFifo(accountId: string, assetId: string, units: number): { taken: Parcel[]; shortfall: number } {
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
      p.costBase -= p.costBase * fraction;
      p.reducedCostBase -= p.reducedCostBase * fraction;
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
      status: 'needs_review',
    });
  }

  function applyCostAdjustment(a: TaxActivity, assetId: string, baseStatus: Status) {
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
    // Spread by units held on the activity date. The spec's default weights by the
    // fund-year's record dates each parcel was held for; until record dates are
    // captured this is the units-held fallback, so the result is Estimated.
    const status: Status = worstStatus(baseStatus, 'estimated');
    issues.push({
      code: 'amit_apportionment_estimated',
      activityId: a.id,
      assetId,
      message:
        'Cost base adjustment spread across parcels by units held on the activity date; record-date weighting is not applied yet.',
    });

    for (const p of list) {
      const share = (amount * p.units) / totalUnits;
      if (increase) {
        // AMIT cost base net amount shortfall raises cost base and reduced cost base
        // (ITAA 1997 s 104-107B(3)-(4)).
        p.costBase += share;
        p.reducedCostBase += share;
        p.adjustments.push({ activityId: a.id, date: a.date, amountAud: share, status });
        continue;
      }
      // Return of capital / tax-deferred / AMIT excess lowers both bases. Any excess over
      // the cost base is a capital gain: CGT event G1 (s 104-135) for a company, E4
      // (s 104-70) for a trust, E10 (s 104-107E) for an AMIT. Discount eligible when held
      // 12 months (none of these is excluded by s 115-25(3)).
      const applied = Math.min(share, p.costBase);
      const excess = share - applied;
      p.costBase -= applied;
      p.reducedCostBase = Math.max(0, p.reducedCostBase - share);
      const adj: CostAdjustment = { activityId: a.id, date: a.date, amountAud: -applied, status };
      p.adjustments.push(adj);
      if (!isZeroAmount(excess)) {
        const dt = discountTest(p.acquired, a.date);
        const post2027 = requiresPost2027Rules(a.date);
        disposals.push({
          activityId: a.id,
          kind: 'capital_return_excess',
          accountId: a.accountId,
          assetId,
          symbol: p.symbol,
          parcelId: p.id,
          acquired: p.acquired,
          disposed: a.date,
          units: 0,
          proceeds: excess,
          costBase: 0,
          reducedCostBase: 0,
          gainOrLoss: excess,
          heldDays: dt.heldDays,
          discountEligible: dt.eligible && !post2027,
          matching: 'FIFO',
          status: worstStatus(
            status,
            p.status,
            ...p.adjustments.map((x) => x.status),
            post2027 || dt.leapDayAmbiguous ? 'needs_review' : undefined,
          ),
          notes: ['Return of capital exceeded the cost base'],
        });
      }
    }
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
    let picks: { parcel: Parcel; units: number }[] | null = null;
    let matching: 'FIFO' | 'SPECIFIC' = 'FIFO';
    let selectionStatus: Status | undefined;

    const sel = selections.get(a.id);
    if (sel) {
      // Picks are combined per parcel, so two picks can't take more than a parcel holds.
      const perParcel = new Map<string, number>();
      for (const pk of sel.picks) perParcel.set(pk.parcelId, (perParcel.get(pk.parcelId) ?? 0) + pk.units);
      const resolved = [...perParcel].map(([parcelId, u]) => ({ parcel: list.find((p) => p.id === parcelId), units: u }));
      const valid =
        resolved.every((r) => r.parcel && r.units > 0 && r.units <= r.parcel.units + 1e-9) &&
        isZeroUnits(resolved.reduce((t, r) => t + r.units, 0) - units);
      if (valid) {
        picks = resolved as { parcel: Parcel; units: number }[];
        matching = 'SPECIFIC';
        selectionStatus = sel.status;
      } else {
        issues.push({
          code: 'bad_parcel_selection',
          activityId: a.id,
          assetId,
          message: 'Saved parcel selection no longer matches the open parcels or the units sold; FIFO used instead.',
        });
        selectionStatus = 'needs_review';
      }
    }

    if (!picks) {
      // Default FIFO within the account (design spec, "Matching sales to parcels").
      picks = [];
      let remaining = units;
      for (const p of list) {
        if (isZeroUnits(remaining)) break;
        const take = Math.min(p.units, remaining);
        picks.push({ parcel: p, units: take });
        remaining -= take;
      }
    }

    let matched = 0;
    for (const { parcel: p, units: take } of picks) {
      const fraction = take / p.units;
      const costBase = p.costBase * fraction;
      const reducedCostBase = p.reducedCostBase * fraction;
      const proceeds = (proceedsTotal * take) / units;
      const dt = discountTest(p.acquired, a.date);
      const notes: string[] = [];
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
          ...p.adjustments.map((x) => x.status),
          post2027 || dt.leapDayAmbiguous ? 'needs_review' : undefined,
        ),
        notes,
      });
      p.costBase -= costBase;
      p.reducedCostBase -= reducedCostBase;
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

/**
 * Gain if proceeds exceed the cost base (s 104-10(4)); loss if below the reduced
 * cost base (s 104-10(4)); otherwise neither.
 */
export function gainOrLoss(proceeds: number, costBase: number, reducedCostBase: number): number {
  if (proceeds > costBase) return proceeds - costBase;
  if (proceeds < reducedCostBase) return proceeds - reducedCostBase;
  return 0;
}
