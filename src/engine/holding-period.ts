// The holding period rule for franking credits (design spec, "45-day holding period
// rule"). ITAA 1997 s 207-145(1)(a) denies the gross-up and tax offset to an entity
// that is "not a qualified person in relation to the distribution for the purposes of
// Division 1A of former Part IIIAA" of ITAA 1936. Division 1A is no longer printed in
// current compilations; its text is in the compilation of 1 July 2006 (s 160APHO,
// s 160APHT), and the ATO states it in You and your shares 2026, "Holding period rule",
// and "Franking credit trading", "Qualified person test".
//
// - Shares must be held for "a continuous period ... of not less than 45 days", not
//   counting the day of acquisition or the day of disposal (former s 160APHO(2)).
//   Days of materially diminished risk don't count (s 160APHO(3)): not modelled.
// - Primary qualification period: from the day after acquisition to 45 days after the
//   ex-dividend date. Because it starts at acquisition, the test is met once per parcel
//   and then holds for later dividends on those shares.
// - With a related payment, the secondary qualification period: 45 days before to 45
//   days after the ex-dividend date, tested for each dividend.
// - Substantially identical shares are taken to be sold last in, first out, and the
//   credit is denied only on the shares that fail (You and your shares 2026, Example 7).
// Not modelled: preference shares (90 days) and days of materially diminished risk
// (hedges, options, futures). Shares are taken to be ordinary shares held at risk.
import { addDays, daysBetween } from './dates';
import { isZeroUnits } from './money';
import { SUBTYPE_DRIP } from './activity-steps';
import { pairTransfers } from './transfers';
import { becauseOf, combine, noFix, type Reviewed, withReasons } from './review';
import type { IsoDate, OpeningParcel, ReviewReason, Status, TaxActivity } from './types';

/** The result's acquisition fields from the units' statuses and reasons. */
const acquisition = (r: Reviewed) => ({
  acquisitionStatus: r.status,
  ...(r.status === 'needs_review' && { acquisitionReasons: r.reasons ?? [] }),
});

/** Days required for shares that are not preference shares (former ITAA 1936 s 160APHO(2)(a)(i)). */
export const HOLDING_PERIOD_DAYS = 45;

export interface HoldingPeriodResult {
  outcome: 'pass' | 'fail' | 'partial' | 'no_units';
  /** Units held at the start of the ex-dividend day: the units the dividend was paid on. */
  unitsAtEx: number;
  /** Of those, units that meet the test. */
  qualifyingUnits: number;
  /** Units still held whose 45 days haven't run yet: a sale before then would change the result. */
  pending: boolean;
  /**
   * Least certain acquisition date used (an estimated opening parcel makes it estimated):
   * of the units held at the ex-date, and of any units a sale took, since those decide
   * which units last in, first out leaves.
   */
  acquisitionStatus: Status;
  /** Why the acquisition dates need review, while they do (design spec, "Why a figure needs review"). */
  acquisitionReasons?: ReviewReason[];
}

export interface HoldingPeriodInput {
  /** Every activity of the taxpayer (POSTED); only the dividend's asset is read. */
  activities: TaxActivity[];
  openingParcels?: OpeningParcel[];
  accountId: string;
  assetId: string;
  exDate: IsoDate;
  /** A related payment was made: the secondary qualification period applies. */
  secondary?: boolean;
  /** Today: a window that hasn't closed can still change. */
  asOf: IsoDate;
}

interface Lot {
  /** The account the units are in (for splits and transfers); qualification ignores it. */
  accountId: string;
  /** Where acquired came from: an opening parcel carries its own status. */
  status: Status;
  reasons?: ReviewReason[];
  acquired: IsoDate;
  units: number;
  seq: number;
  /** Held at the ex-dividend date: these units carry the dividend. */
  tagged: boolean;
  /** Units per tagged unit since tagging (splits scale it). */
  scale: number;
}

interface TaggedPortion {
  status: Status;
  reasons?: ReviewReason[];
  acquired: IsoDate;
  /** In units as at the ex-dividend date. */
  units: number;
  disposed?: IsoDate;
}

/** Qualifying days for units acquired `acquired` and disposed `disposed` (undefined: still held). */
export function qualifyingDays(
  acquired: IsoDate,
  disposed: IsoDate | undefined,
  exDate: IsoDate,
  secondary: boolean,
): number {
  const windowEnd = addDays(exDate, HOLDING_PERIOD_DAYS);
  // The day of acquisition and the day of disposal don't count (ATO, You and your shares 2026, "Holding period rule").
  const afterAcquisition = addDays(acquired, 1);
  const start =
    secondary && addDays(exDate, -HOLDING_PERIOD_DAYS) > afterAcquisition
      ? addDays(exDate, -HOLDING_PERIOD_DAYS)
      : afterAcquisition;
  const lastHeld = disposed ? addDays(disposed, -1) : windowEnd;
  const end = lastHeld < windowEnd ? lastHeld : windowEnd;
  return end < start ? 0 : daysBetween(start, end) + 1;
}

/**
 * Run the holding period test for one dividend: which units were held at the
 * ex-dividend date, which of them were later disposed of (last in, first out), and
 * whether each was held for 45 qualifying days.
 *
 * Last in, first out applies to the shareholder, across all their substantially
 * identical shares, not to the account a sale came from (ATO, "Last in first out method
 * for the holding period requirement"; You and your shares 2026, Example 7). So the
 * units are one pool for qualification: every unit the taxpayer held at the ex-date is
 * tested, a sale from any account takes the most recently acquired units, and the
 * share of units that pass applies to this dividend. Accounts are kept only to apply
 * splits and transfers to the right units.
 */
export function holdingPeriodTest(input: HoldingPeriodInput): HoldingPeriodResult {
  const { exDate, assetId, secondary = false } = input;
  const activities = input.activities.filter((a) => a.assetId === assetId);
  const pairs = pairTransfers(activities);
  const openings = new Map<string, OpeningParcel[]>();
  for (const op of input.openingParcels ?? [])
    openings.set(op.activityId, [...(openings.get(op.activityId) ?? []), op]);

  const dateOf = (a: TaxActivity) => {
    const pair = pairs.get(a.id);
    if (!pair) return a.date;
    return a.id === pair.outId ? pair.outDate : pair.inDate;
  };
  // Same-day order as the parcels (buildParcels): additions, splits, sales, then transfers
  // out before in. A sale in the account units arrive in that day comes after the arrival,
  // so it can take them.
  const arrivals = new Set(
    activities
      .filter((a) => a.type === 'TRANSFER_IN' && pairs.has(a.id))
      .map((a) => `${pairs.get(a.id)!.inDate}|${a.accountId}`),
  );
  const rank = (a: TaxActivity) =>
    a.type === 'BUY' || (a.type === 'DIVIDEND' && a.subtype === SUBTYPE_DRIP)
      ? 0
      : a.type === 'SPLIT'
        ? 2
        : a.type === 'SELL'
          ? arrivals.has(`${a.date}|${a.accountId}`)
            ? 5.5
            : 3
          : a.type === 'TRANSFER_OUT'
            ? 4
            : a.type === 'TRANSFER_IN'
              ? 5
              : 9;
  const ordered = activities
    .filter((a) => rank(a) < 9)
    .sort((x, y) => {
      const dx = dateOf(x);
      const dy = dateOf(y);
      if (dx !== dy) return dx < dy ? -1 : 1;
      if (rank(x) !== rank(y)) return rank(x) - rank(y);
      return x.createdAt < y.createdAt ? -1 : x.createdAt > y.createdAt ? 1 : 0;
    });

  let lots: Lot[] = [];
  /** Units of a paired transfer between leaving one account and arriving in the other. */
  const inTransit = new Map<string, Lot[]>();
  /** Paired transfers whose out leg found all its units (only those can carry a split). */
  const completeOut = new Set<string>();
  const portions: TaggedPortion[] = [];
  /** Statuses of units a disposal took that weren't held at the ex-date (they still steer LIFO). */
  const takenStatuses: Reviewed[] = [];
  let seq = 0;
  let tagged = false;
  const add = (lot: Omit<Lot, 'seq' | 'tagged' | 'scale'>) =>
    lots.push({ ...lot, seq: seq++, tagged: false, scale: 1 });
  const byAcquired = (x: Lot, y: Lot) =>
    x.acquired === y.acquired ? x.seq - y.seq : x.acquired < y.acquired ? -1 : 1;

  // Every unit held at the start of the ex-date carries a dividend, wherever it is.
  const tag = () => {
    tagged = true;
    for (const lot of lots) lot.tagged = true;
    for (const list of inTransit.values()) for (const lot of list) lot.tagged = true;
  };

  /**
   * A disposal from `seller`'s account: the taxpayer's most recently acquired units go
   * first, from any account. The units physically left the seller's account, so when the
   * units taken were labelled with another account, the same number of the seller's units
   * take that label: each account still holds the right count for its later transfers and
   * splits.
   */
  const dispose = (units: number, date: IsoDate, seller: string) => {
    lots.sort(byAcquired);
    let remaining = units;
    const takenFrom = new Map<string, number>();
    for (let i = lots.length - 1; i >= 0 && !isZeroUnits(remaining); i--) {
      const lot = lots[i]!;
      const take = Math.min(lot.units, remaining);
      if (lot.tagged)
        portions.push({
          status: lot.status,
          reasons: lot.reasons,
          acquired: lot.acquired,
          units: take / lot.scale,
          disposed: date,
        });
      // A stand-in or estimated date on units taken decides which units are left: with the
      // real date the sale could have taken others.
      else takenStatuses.push(lot);
      if (lot.accountId !== seller)
        takenFrom.set(lot.accountId, (takenFrom.get(lot.accountId) ?? 0) + take);
      lot.units -= take;
      remaining -= take;
    }
    lots = lots.filter((l) => !isZeroUnits(l.units));
    for (const [account, count] of takenFrom) {
      let left = count;
      const own = lots.filter((l) => l.accountId === seller).sort(byAcquired);
      for (let i = own.length - 1; i >= 0 && !isZeroUnits(left); i--) {
        const lot = own[i]!;
        const move = Math.min(lot.units, left);
        if (isZeroUnits(move - lot.units)) lot.accountId = account;
        else {
          lot.units -= move;
          lots.push({ ...lot, accountId: account, units: move, seq: seq++ });
        }
        left -= move;
      }
    }
    // Before the ex-date, a disposal that leaves no units at all (none in transit either)
    // means earlier choices can't change which units are held on it: forget their statuses.
    if (!tagged && lots.length === 0 && [...inTransit.values()].every((list) => list.length === 0))
      takenStatuses.length = 0;
  };

  /** Units leaving one account for another of the taxpayer's: still held, dates kept. */
  const moveOut = (accountId: string, units: number): { lots: Lot[]; complete: boolean } => {
    const own = lots.filter((l) => l.accountId === accountId).sort(byAcquired);
    const moved: Lot[] = [];
    let remaining = units;
    for (let i = own.length - 1; i >= 0 && !isZeroUnits(remaining); i--) {
      const lot = own[i]!;
      const take = Math.min(lot.units, remaining);
      moved.push({ ...lot, units: take });
      lot.units -= take;
      remaining -= take;
    }
    lots = lots.filter((l) => !isZeroUnits(l.units));
    return { lots: moved, complete: isZeroUnits(remaining) };
  };

  for (const a of ordered) {
    if (!tagged && dateOf(a) >= exDate) tag();
    const units = Math.abs(a.quantity ?? 0);
    switch (a.type) {
      case 'BUY':
      case 'DIVIDEND':
        if (!isZeroUnits(units))
          add({ accountId: a.accountId, status: 'confirmed', acquired: a.date, units });
        break;
      case 'SPLIT': {
        const ratio = a.amount ?? a.quantity;
        if (ratio != null && ratio > 0) {
          for (const lot of lots) {
            if (lot.accountId !== a.accountId) continue;
            lot.units *= ratio;
            if (lot.tagged) lot.scale *= ratio;
          }
        }
        break;
      }
      case 'SELL':
        dispose(units, a.date, a.accountId);
        break;
      case 'TRANSFER_OUT': {
        // Between the taxpayer's own accounts the shares are still held. An unpaired
        // transfer out (the units left the taxpayer) is a disposal.
        if (pairs.get(a.id)) {
          const out = moveOut(a.accountId, units);
          inTransit.set(a.id, out.lots);
          if (out.complete) completeOut.add(a.id);
        } else dispose(units, a.date, a.accountId);
        break;
      }
      case 'TRANSFER_IN': {
        const pair = pairs.get(a.id);
        const moved = pair ? inTransit.get(pair.outId) : undefined;
        if (moved) {
          // A split while the units were on their way: the transfer in carries the new count.
          // Only when the out leg found all its units; otherwise the counts differ for
          // another reason, and scaling would invent units.
          const out = moved.reduce((t, l) => t + l.units, 0);
          const ratio =
            completeOut.has(pair!.outId) && out > 0 && units > 0 && !isZeroUnits(units - out)
              ? units / out
              : 1;
          for (const lot of moved) {
            lots.push({
              ...lot,
              accountId: a.accountId,
              units: lot.units * ratio,
              scale: lot.tagged ? lot.scale * ratio : lot.scale,
              seq: seq++,
            });
          }
          inTransit.delete(pair!.outId);
          break;
        }
        const ops = openings.get(a.id);
        if (ops?.length) {
          // Opening parcels that don't add up to the transfer are Needs review, as the parcels are.
          const mismatch = !isZeroUnits(ops.reduce((t, op) => t + op.units, 0) - units);
          for (const op of ops)
            add({
              accountId: a.accountId,
              ...withReasons(
                combine(
                  [
                    {
                      status: op.status,
                      // Its own reasons when it has them (a stale one carries its changed item).
                      ...(op.status === 'needs_review' && {
                        reasons: op.reasons?.length
                          ? op.reasons
                          : noFix('An opening parcel saved as Needs review.'),
                      }),
                    },
                  ],
                  mismatch &&
                    becauseOf({
                      code: 'opening_parcel_units_mismatch',
                      activityId: a.id,
                      assetId: a.assetId ?? undefined,
                      message: 'Opening parcels that don’t add up to the units transferred in.',
                    }),
                ),
              ),
              acquired: op.acquired,
              units: op.units,
            });
        } else if (!isZeroUnits(units)) {
          // No purchase history: the transfer date stands in for the real purchase date, which
          // may be earlier, so the result is Needs review until opening parcels are entered
          // (as the stand-in parcel is; parcels, missing_opening_parcel).
          add({
            accountId: a.accountId,
            status: 'needs_review',
            reasons: becauseOf({
              code: 'missing_opening_parcel',
              activityId: a.id,
              assetId: a.assetId ?? undefined,
              message: 'A transfer in with no purchase history: the transfer date stands in.',
            }),
            acquired: a.date,
            units,
          });
        }
        break;
      }
    }
  }
  if (!tagged) tag();
  // Tagged units still held, in whichever account (or on their way between accounts).
  for (const lot of [...lots, ...[...inTransit.values()].flat()]) {
    if (lot.tagged)
      portions.push({
        status: lot.status,
        reasons: lot.reasons,
        acquired: lot.acquired,
        units: lot.units / lot.scale,
      });
  }

  const unitsAtEx = portions.reduce((t, p) => t + p.units, 0);
  if (isZeroUnits(unitsAtEx))
    return {
      outcome: 'no_units',
      unitsAtEx: 0,
      qualifyingUnits: 0,
      pending: false,
      acquisitionStatus: 'confirmed',
    };
  let qualifyingUnits = 0;
  let pending = false;
  for (const p of portions) {
    if (qualifyingDays(p.acquired, p.disposed, exDate, secondary) < HOLDING_PERIOD_DAYS) continue;
    qualifyingUnits += p.units;
    // Still held, and the 45th qualifying day hasn't passed: selling now would fail it.
    if (!p.disposed) {
      const firstDay =
        secondary && addDays(exDate, -HOLDING_PERIOD_DAYS) > addDays(p.acquired, 1)
          ? addDays(exDate, -HOLDING_PERIOD_DAYS)
          : addDays(p.acquired, 1);
      if (input.asOf < addDays(firstDay, HOLDING_PERIOD_DAYS)) pending = true;
    }
  }
  const outcome = isZeroUnits(qualifyingUnits)
    ? 'fail'
    : isZeroUnits(unitsAtEx - qualifyingUnits)
      ? 'pass'
      : 'partial';
  return {
    outcome,
    unitsAtEx,
    qualifyingUnits,
    pending,
    ...acquisition(combine([...portions, ...takenStatuses])),
  };
}
