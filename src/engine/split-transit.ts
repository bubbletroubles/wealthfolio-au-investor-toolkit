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
  // Each account's own record stands alone: the two are never added together, as nothing says
  // which of their entries are the same split.
  const recorded = [out, tin]
    .map((leg) => pending.filter((x) => x.accountId === leg.accountId))
    .filter((list) => list.length > 0);
  const total = (list: typeof pending) => list.reduce((t, x) => t * x.ratio, 1);
  // Rounding goes to the latest split, whatever order the records came in.
  const applying = (list: typeof pending, rounding = 1) =>
    [...list]
      .sort((x, y) => x.date.localeCompare(y.date))
      .map(({ date, ratio }, i) => ({
        date,
        ratio: i === list.length - 1 ? ratio * rounding : ratio,
      }));
  // The old count fits only splits that cancel out, in every account: rounding never explains it.
  if (isZeroUnits(arrived - sent))
    return recorded.every((list) => isZeroUnits(sent * total(list) - sent))
      ? applying(recorded[0]!)
      : 'mismatch';
  // Otherwise within a unit: registries round to whole units.
  const list = recorded.find((l) => arrived > 0 && Math.abs(arrived - sent * total(l)) < 1);
  return list ? applying(list, arrived / (sent * total(list))) : 'mismatch';
}
