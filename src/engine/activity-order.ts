// The order activities are replayed in, shared by the parcels and the performance report so
// both count the same units on the same day (design spec, "Parcel management").
import { STEP_ORDER, stepOf } from './activity-steps';
import type { TransferPair } from './transfers';
import type { IsoDate, TaxActivity } from './types';

/**
 * The date an activity takes effect: its own date, except a paired transfer, whose
 * departure is the earlier of the two dates and arrival the later (pairTransfers).
 */
export function effectiveDate(a: TaxActivity, pairs: Map<string, TransferPair>): IsoDate {
  const pair = pairs.get(a.id);
  if (!pair) return a.date;
  return a.id === pair.outId ? pair.outDate : pair.inDate;
}

/**
 * Activities with a holding, by effective date, then by step (STEP_ORDER), then by when
 * they were created. Activities that change nothing (stepOf 'ignore') are left out.
 */
export function orderActivities(
  activities: TaxActivity[],
  pairs: Map<string, TransferPair>,
): TaxActivity[] {
  const sortKey = (a: TaxActivity) => effectiveDate(a, pairs);
  // A sale in the account units arrive in on the same day comes after the arrival;
  // other same-day sales keep their place before transfers.
  const arrivals = new Set(
    activities
      .filter((a) => a.type === 'TRANSFER_IN' && pairs.has(a.id))
      .map((a) => `${pairs.get(a.id)!.inDate}|${a.accountId}|${a.assetId}`),
  );
  const rankOf = (a: TaxActivity) => {
    const step = stepOf(a);
    if (step === 'sell' && arrivals.has(`${sortKey(a)}|${a.accountId}|${a.assetId}`))
      return STEP_ORDER.transfer_in + 0.5;
    return STEP_ORDER[step];
  };
  return activities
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
}
