// A split dated between a transfer's two legs: the units on their way arrive in the new count
// (ATO, "Share splits and consolidations").
import { stepOf } from './activity-steps';
import type { IsoDate, TaxActivity } from './types';
import { isZeroUnits } from './money';

export interface Split {
  date: IsoDate;
  ratio: number;
}

/**
 * The splits to apply to the units arriving, or 'mismatch' when the transfer in says a number
 * the splits don't give: the units then keep their old count, for the user to check. A split
 * may be recorded in the account left, the account arrived in, or both.
 */
export function splitsOnTheWay(
  activities: TaxActivity[],
  out: TaxActivity,
  tin: TaxActivity,
  sent: number,
): Split[] | 'mismatch' | undefined {
  const arrived = Math.abs(tin.quantity ?? 0);
  if (!(sent > 0)) return;
  const splits = activities.flatMap((x) => {
    const ratio = x.amount ?? x.quantity;
    const between = x.date >= out.date && x.date <= tin.date;
    const either = x.accountId === out.accountId || x.accountId === tin.accountId;
    return stepOf(x) === 'split' && x.assetId === tin.assetId && between && either && ratio! > 0
      ? [{ date: x.date, ratio: ratio!, accountId: x.accountId }]
      : [];
  });
  // One in the account left, on the day the units left, is already in their count.
  const applied = new Set(
    splits.filter((x) => x.accountId === out.accountId && x.date === out.date).map((x) => x.date),
  );
  const pending = splits.filter((x) => !applied.has(x.date));
  if (!pending.length) return;
  // The old count fits only splits that cancel out: rounding never explains it.
  const unchanged = isZeroUnits(arrived - sent);
  // One split recorded in both accounts counts once; different ones on a day each count.
  const whole = [...new Map(pending.map((x) => [`${x.date} ${x.ratio}`, x])).values()];
  const perAccount = [out, tin].map((leg) => pending.filter((x) => x.accountId === leg.accountId));
  // An unchanged count must be explained by all of them: one account's may leave another out.
  for (const list of unchanged ? [whole] : [...perAccount, whole]) {
    const total = list.reduce((t, x) => t * x.ratio, 1);
    // Otherwise within a unit: registries round to whole units.
    const fits = unchanged
      ? isZeroUnits(sent * total - sent)
      : arrived > 0 && Math.abs(arrived - sent * total) < 1;
    if (!list.length || !fits) continue;
    const rounding = arrived / (sent * total);
    return list.map(({ date, ratio }, i) => ({
      date,
      ratio: i === list.length - 1 ? ratio * rounding : ratio,
    }));
  }
  return 'mismatch';
}
