// The holding period rule for franking credits (design spec, "45-day holding period
// rule"). ITAA 1997 s 207-145(1)(a) denies the gross-up and tax offset to an entity
// that is "not a qualified person in relation to the distribution for the purposes of
// Division 1A of former Part IIIAA" of ITAA 1936. Division 1A is no longer printed in
// the ITAA 1936 compilations, so the rule below follows the ATO's statement of it:
// ATO, You and your shares 2026, "Holding period rule", and ATO, "Franking credit trading", "Qualified person test".
//
// - Shares must be held at risk for a continuous period of at least 45 days, not
//   counting the day of acquisition or the day of disposal.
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
import { pairTransfers, SUBTYPE_DRIP } from './parcels';
import type { IsoDate, OpeningParcel, TaxActivity } from './types';

/** Days required for ordinary shares (ATO, You and your shares 2026, "Holding period rule"). */
export const HOLDING_PERIOD_DAYS = 45;

export interface HoldingPeriodResult {
  outcome: 'pass' | 'fail' | 'partial' | 'no_units';
  /** Units held at the start of the ex-dividend day: the units the dividend was paid on. */
  unitsAtEx: number;
  /** Of those, units that meet the test. */
  qualifyingUnits: number;
  /** Units still held whose 45 days haven't run yet: a sale before then would change the result. */
  pending: boolean;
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
  acquired: IsoDate;
  units: number;
  seq: number;
  /** Held at the ex-dividend date: these units carry the dividend. */
  tagged: boolean;
  /** Units per tagged unit since tagging (splits scale it). */
  scale: number;
}

interface TaggedPortion {
  acquired: IsoDate;
  /** In units as at the ex-dividend date. */
  units: number;
  disposed?: IsoDate;
}

/** Qualifying days for units acquired `acquired` and disposed `disposed` (undefined: still held). */
export function qualifyingDays(acquired: IsoDate, disposed: IsoDate | undefined, exDate: IsoDate, secondary: boolean): number {
  const windowEnd = addDays(exDate, HOLDING_PERIOD_DAYS);
  // The day of acquisition and the day of disposal don't count (ATO, You and your shares 2026, "Holding period rule").
  const afterAcquisition = addDays(acquired, 1);
  const start = secondary && addDays(exDate, -HOLDING_PERIOD_DAYS) > afterAcquisition ? addDays(exDate, -HOLDING_PERIOD_DAYS) : afterAcquisition;
  const lastHeld = disposed ? addDays(disposed, -1) : windowEnd;
  const end = lastHeld < windowEnd ? lastHeld : windowEnd;
  return end < start ? 0 : daysBetween(start, end) + 1;
}

/**
 * Run the holding period test for one dividend: which units were held at the
 * ex-dividend date, which of them were later disposed of (last in, first out), and
 * whether each was held for 45 qualifying days.
 */
export function holdingPeriodTest(input: HoldingPeriodInput): HoldingPeriodResult {
  const { exDate, assetId, secondary = false } = input;
  const activities = input.activities.filter((a) => a.assetId === assetId);
  const pairs = pairTransfers(activities);
  const openings = new Map<string, OpeningParcel[]>();
  for (const op of input.openingParcels ?? []) openings.set(op.activityId, [...(openings.get(op.activityId) ?? []), op]);

  const dateOf = (a: TaxActivity) => {
    const pair = pairs.get(a.id);
    if (!pair) return a.date;
    return a.id === pair.outId ? pair.outDate : pair.inDate;
  };
  // Where each paired transfer's units arrive, and on which day.
  const arrivalAccount = new Map<string, string>();
  const arrivals = new Set<string>();
  for (const a of activities) {
    const pair = pairs.get(a.id);
    if (a.type !== 'TRANSFER_IN' || !pair) continue;
    arrivalAccount.set(pair.outId, a.accountId);
    arrivals.add(`${pair.inDate}|${a.accountId}`);
  }
  // Same-day order as the parcels (buildParcels): additions, splits, sales, then transfers
  // out before in; a sale in the account units arrive in that day comes after the arrival.
  const rank = (a: TaxActivity) =>
    a.type === 'BUY' || (a.type === 'DIVIDEND' && a.subtype === SUBTYPE_DRIP)
      ? 0
      : a.type === 'SPLIT'
      ? 2
      : a.type === 'SELL'
      ? arrivals.has(`${dateOf(a)}|${a.accountId}`)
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

  const holdings = new Map<string, Lot[]>();
  const lotsIn = (accountId: string) => {
    let l = holdings.get(accountId);
    if (!l) holdings.set(accountId, (l = []));
    return l;
  };
  const inTransit = new Map<string, Lot[]>();
  const portions: TaggedPortion[] = [];
  let seq = 0;
  let tagged = false;

  // Units on their way between the taxpayer's own accounts are still held; those arriving
  // in the dividend's account carry it.
  const tag = () => {
    tagged = true;
    for (const lot of lotsIn(input.accountId)) lot.tagged = true;
    for (const [outId, lots] of inTransit) if (arrivalAccount.get(outId) === input.accountId) for (const lot of lots) lot.tagged = true;
  };

  /** Remove units last in, first out; tagged units removed are recorded as disposed on `date`. */
  const takeLifo = (accountId: string, units: number, date: IsoDate | undefined): Lot[] => {
    const list = lotsIn(accountId);
    list.sort((x, y) => (x.acquired === y.acquired ? x.seq - y.seq : x.acquired < y.acquired ? -1 : 1));
    const taken: Lot[] = [];
    let remaining = units;
    for (let i = list.length - 1; i >= 0 && !isZeroUnits(remaining); i--) {
      const lot = list[i]!;
      const take = Math.min(lot.units, remaining);
      taken.push({ ...lot, units: take });
      if (lot.tagged && date) portions.push({ acquired: lot.acquired, units: take / lot.scale, disposed: date });
      lot.units -= take;
      remaining -= take;
    }
    holdings.set(
      accountId,
      list.filter((l) => !isZeroUnits(l.units)),
    );
    return taken;
  };

  for (const a of ordered) {
    if (!tagged && dateOf(a) >= exDate) tag();
    const units = Math.abs(a.quantity ?? 0);
    switch (a.type) {
      case 'BUY':
      case 'DIVIDEND':
        if (!isZeroUnits(units)) lotsIn(a.accountId).push({ acquired: a.date, units, seq: seq++, tagged: false, scale: 1 });
        break;
      case 'SPLIT': {
        const ratio = a.amount ?? a.quantity;
        if (ratio != null && ratio > 0) {
          for (const lot of lotsIn(a.accountId)) {
            lot.units *= ratio;
            if (lot.tagged) lot.scale *= ratio;
          }
        }
        break;
      }
      case 'SELL':
        takeLifo(a.accountId, units, a.date);
        break;
      case 'TRANSFER_OUT': {
        // Between the taxpayer's own accounts the shares are still held: they move with
        // their dates. An unpaired transfer out is a disposal.
        const pair = pairs.get(a.id);
        const moved = takeLifo(a.accountId, units, pair ? undefined : a.date);
        if (pair) inTransit.set(a.id, moved);
        break;
      }
      case 'TRANSFER_IN': {
        const pair = pairs.get(a.id);
        const moved = pair ? inTransit.get(pair.outId) : undefined;
        if (moved) {
          for (const lot of moved) lotsIn(a.accountId).push({ ...lot, seq: seq++ });
          inTransit.delete(pair!.outId);
          break;
        }
        const ops = openings.get(a.id);
        if (ops?.length) {
          for (const op of ops) lotsIn(a.accountId).push({ acquired: op.acquired, units: op.units, seq: seq++, tagged: false, scale: 1 });
        } else if (!isZeroUnits(units)) {
          lotsIn(a.accountId).push({ acquired: a.date, units, seq: seq++, tagged: false, scale: 1 });
        }
        break;
      }
    }
  }
  if (!tagged) tag();
  // Tagged units still held, in whichever of the taxpayer's accounts they are now.
  for (const list of holdings.values()) {
    for (const lot of list) if (lot.tagged) portions.push({ acquired: lot.acquired, units: lot.units / lot.scale });
  }
  for (const list of inTransit.values()) {
    for (const lot of list) if (lot.tagged) portions.push({ acquired: lot.acquired, units: lot.units / lot.scale });
  }

  const unitsAtEx = portions.reduce((t, p) => t + p.units, 0);
  if (isZeroUnits(unitsAtEx)) return { outcome: 'no_units', unitsAtEx: 0, qualifyingUnits: 0, pending: false };
  let qualifyingUnits = 0;
  let pending = false;
  for (const p of portions) {
    if (qualifyingDays(p.acquired, p.disposed, exDate, secondary) < HOLDING_PERIOD_DAYS) continue;
    qualifyingUnits += p.units;
    // Still held, and the 45th qualifying day hasn't passed: selling now would fail it.
    if (!p.disposed) {
      const firstDay = secondary && addDays(exDate, -HOLDING_PERIOD_DAYS) > addDays(p.acquired, 1) ? addDays(exDate, -HOLDING_PERIOD_DAYS) : addDays(p.acquired, 1);
      if (input.asOf < addDays(firstDay, HOLDING_PERIOD_DAYS)) pending = true;
    }
  }
  const outcome = isZeroUnits(qualifyingUnits) ? 'fail' : isZeroUnits(unitsAtEx - qualifyingUnits) ? 'pass' : 'partial';
  return { outcome, unitsAtEx, qualifyingUnits, pending };
}
