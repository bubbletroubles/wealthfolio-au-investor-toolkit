// Transfers between a taxpayer's accounts: pairing a transfer out with its transfer in,
// and the status of a transfer in's saved opening parcels (design spec, "CGT parcels",
// "Onboarding existing holdings").
import { daysBetween } from './dates';
import { fingerprintMatches } from './fingerprint';
import { isZeroUnits } from './money';
import { worstStatus } from './status';
import type { OpeningParcel, Status, TaxActivity } from './types';

/** Transfers more than this many days apart are not paired automatically. */
const TRANSFER_PAIR_WINDOW_DAYS = 7;

export interface TransferPair {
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
    const o = outs.find(
      (x) => !used.has(x.id) && x.sourceGroupId === i.sourceGroupId && x.assetId === i.assetId,
    );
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
      .sort(
        (x, y) => Math.abs(daysBetween(x.date, i.date)) - Math.abs(daysBetween(y.date, i.date)),
      );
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
export function openingSetStatus(
  transfer: TaxActivity,
  parcels: OpeningParcel[],
  activities: TaxActivity[],
): Status {
  const units = Math.abs(transfer.quantity ?? 0);
  const total = parcels.reduce((t, p) => t + p.units, 0);
  const review =
    parcels.some((p) => !fingerprintMatches(transfer, p.fingerprint)) ||
    !isZeroUnits(total - units) ||
    pairTransfers(activities.filter((a) => a.assetId === transfer.assetId)).has(transfer.id);
  return worstStatus(...parcels.map((p) => p.status), review ? 'needs_review' : undefined);
}
