// Trust distributions that may belong to the year before the one they were put in, when nothing
// else would ask (design spec, "Financial year attribution").
import { effectiveDate } from './activity-order';
import { STEP_ORDER, type Step, stepOf } from './activity-steps';
import { addDays, daysBetween, fyLabel, fyRange } from './dates';
import { EX_DATE_WINDOW_DAYS } from './ex-dates';
import { isTrustStructure } from './franking';
import { EARLY_RECORD_DATE_DAYS, type IncomeItem } from './income';
import type { StatementResult } from './statements';
import { fingerprintMatches } from './fingerprint';
import { isZeroUnits } from './money';
import { pairTransfers, type TransferPair } from './transfers';
import type { IsoDate, Issue, OpeningParcel, TaxActivity } from './types';

/**
 * Days into a year (to 30 September) a payment can still be for the period that ended with the last
 * one: listed trusts and some funds pay it in August or September. By then the year's statement is
 * due too (ITAA 1997 s 276-455(2)). July's are already put in that year.
 */
const LATE_PAYMENT_DAYS = 92;

/** Where a holding's units came from. */
export interface UnitHistory {
  activities: TaxActivity[];
  pairs?: Map<string, TransferPair>;
  openingParcels?: OpeningParcel[];
}

/** Units moved in on a day come before that day's sales and transfers out, which can be of them. */
const sameDayOrder = (step: Step) =>
  step === 'transfer_in' ? STEP_ORDER.split + 0.5 : STEP_ORDER[step];

/** Units held after an activity, or NaN when it doesn't say how many it moved. */
function unitsAfter(held: number, a: TaxActivity, step: Step): number {
  if (step === 'split') {
    // SPLIT carries its ratio in amount; one that isn't above zero can't be used (parcels.ts).
    const ratio = a.amount ?? a.quantity ?? NaN;
    return ratio > 0 ? held * ratio : NaN;
  }
  const units = Math.abs(a.quantity ?? NaN);
  return step === 'sell' || step === 'transfer_out' ? held - units : held + units;
}

/**
 * Whether every unit a holding had by the end of `until` is known to have been bought too late for a
 * record date of the year that ended on `yearEnd`, which can be in early July (income.ts). A
 * transfer in from another of the user's accounts is as new as the units there, and one from
 * elsewhere as its opening parcels say. Without them, or where the records start with something
 * other than a purchase, the units may have been held before. Records from before a holding was last
 * empty don't matter, if that was too long before the year ended for a record date around it to count them.
 */
function allBoughtAfter(
  yearEnd: IsoDate,
  until: IsoDate,
  holding: { accountId: string; assetId: string },
  from: Required<UnitHistory>,
  seen = new Set<string>(),
): boolean {
  // Already checked, or being checked now (units moved there and back the same day). By day too: a
  // later transfer from the same account can bring units that reached it since the earlier one.
  const visit = `${holding.accountId}|${until}`;
  if (seen.has(visit)) return true;
  seen.add(visit);
  const all = from.activities
    .filter((a) => a.accountId === holding.accountId && a.assetId === holding.assetId)
    .map((a) => ({ a, step: stepOf(a), date: effectiveDate(a, from.pairs) }))
    .filter((m) => m.step !== 'ignore' && m.step !== 'cost' && m.date <= until)
    .sort((x, y) => x.date.localeCompare(y.date) || sameDayOrder(x.step) - sameDayOrder(y.step));
  const emptyBy = addDays(yearEnd, -EX_DATE_WINDOW_DAYS);
  const inTime = addDays(yearEnd, EARLY_RECORD_DATE_DAYS);
  let held = 0;
  let since = 0;
  all.forEach(({ a, step, date }, n) => {
    held = unitsAfter(held, a, step);
    // More gone than recorded: how many are left can't be told from then on.
    if (held < 0 && !isZeroUnits(held)) held = NaN;
    const left = step === 'sell' || step === 'transfer_out';
    if (left && isZeroUnits(held) && date < emptyBy) since = n + 1;
  });
  const moves = all.slice(since);
  const first = moves[0];
  if (!first || first.date <= inTime) return false;
  if (first.a.type !== 'BUY' && first.step !== 'transfer_in') return false;
  return moves
    .filter((m) => m.step === 'transfer_in')
    .every(({ a }) => {
      const pair = from.pairs.get(a.id);
      const source = pair && from.activities.find((x) => x.id === pair.outId);
      // Up to the day they left: what reached that account since isn't among them.
      if (source)
        return allBoughtAfter(
          yearEnd,
          pair.outDate,
          { accountId: source.accountId, assetId: holding.assetId },
          from,
          seen,
        );
      const parcels = from.openingParcels.filter((p) => p.activityId === a.id);
      const units = parcels.reduce((total, p) => total + p.units, 0);
      return (
        parcels.length > 0 &&
        isZeroUnits(units - Math.abs(a.quantity ?? 0)) &&
        parcels.every((p) => p.acquired > inTime && fingerprintMatches(a, p.fingerprint))
      );
    });
}

/**
 * A beneficiary is assessed for the income year the distribution is for (ITAA 1936 s 97; AMIT
 * members ITAA 1997 s 276-80). A payment with no statement and no period end has its year estimated,
 * and its year's statement settles that, so there is nothing to ask. The exception is a payment
 * early in a year with no record date, which would tell the two years apart (income.ts), unless the
 * units were all bought since the year before, when that year has neither a
 * statement nor another payment waiting for one: its income could be left out with nothing said.
 */
export function yearInDoubtIssues(
  income: IncomeItem[],
  statements: StatementResult[],
  { activities, pairs = pairTransfers(activities), openingParcels = [] }: UnitHistory,
  fyStart = '07-01',
): Issue[] {
  const key = (accountId: string, assetId: string, fy: number) => `${accountId}|${assetId}|${fy}`;
  const settled = new Set([
    ...statements.map(({ statement: s }) => key(s.accountId, s.assetId, s.fy)),
    ...income
      // One on a statement counts only through it, above: it can be another account's.
      .filter((i) => i.assetId && isTrustStructure(i.structure) && !i.onStatement)
      .map((i) => key(i.accountId, i.assetId!, i.fy)),
  ]);
  return income.flatMap((i): Issue[] => {
    if (!i.assetId || !isTrustStructure(i.structure) || i.fyStatus !== 'estimated') return [];
    if (i.recordDate) return [];
    if (settled.has(key(i.accountId, i.assetId, i.fy - 1))) return [];
    const daysIn = daysBetween(fyRange(i.fy, fyStart).start, i.paymentDate);
    if (daysIn < 0 || daysIn >= LATE_PAYMENT_DAYS) return [];
    const lastDay = fyRange(i.fy - 1, fyStart).end;
    const holding = { accountId: i.accountId, assetId: i.assetId };
    if (allBoughtAfter(lastDay, i.paymentDate, holding, { activities, pairs, openingParcels }))
      return [];
    return [
      {
        code: 'trust_distribution_without_period_end',
        activityId: i.activityId,
        assetId: i.assetId,
        accountId: i.accountId,
        fy: i.fy,
        message: `Taken as ${fyLabel(i.fy)}, but if it was for the period ending 30 June ${i.fy - 1} it belongs to ${fyLabel(i.fy - 1)}. Enter the period end from the payment advice.`,
      },
    ];
  });
}
