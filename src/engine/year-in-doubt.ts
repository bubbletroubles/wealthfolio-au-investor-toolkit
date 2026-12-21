// Trust distributions that may belong to the year before the one they were put in, when nothing
// else would ask (design spec, "Financial year attribution").
import { stepOf } from './activity-steps';
import { addDays, daysBetween, fyLabel, fyRange } from './dates';
import { isTrustStructure } from './franking';
import { EARLY_RECORD_DATE_DAYS, type IncomeItem } from './income';
import type { StatementResult } from './statements';
import type { IsoDate, Issue, TaxActivity } from './types';

/**
 * Days into a year (to 30 September) a payment can still be for the period that ended with the last
 * one: listed trusts and some funds pay it in August or September. By then the year's statement is
 * due too (ITAA 1997 s 276-455(2)). July's are already put in that year.
 */
const LATE_PAYMENT_DAYS = 92;

/**
 * Whether a holding is plainly new: its records start with a purchase too late for a record date of
 * the year that ended on `yearEnd` (income.ts), and none of its units came from elsewhere. Anything
 * less plain counts as held before, so the user is asked.
 */
function boughtSince(
  yearEnd: IsoDate,
  until: IsoDate,
  holding: { accountId: string; assetId: string },
  activities: TaxActivity[],
): boolean {
  const moves = activities
    .filter((a) => a.accountId === holding.accountId && a.assetId === holding.assetId)
    .filter((a) => !['ignore', 'cost'].includes(stepOf(a)) && a.date <= until)
    .sort((x, y) => x.date.localeCompare(y.date));
  const first = moves[0]?.date;
  return (
    first != null &&
    first > addDays(yearEnd, EARLY_RECORD_DATE_DAYS) &&
    moves.some((a) => a.date === first && a.type === 'BUY') &&
    !moves.some((a) => stepOf(a) === 'transfer_in')
  );
}

/**
 * A beneficiary is assessed for the income year the distribution is for (ITAA 1936 s 97; AMIT
 * members ITAA 1997 s 276-80). A payment with no statement and no period end has its year estimated,
 * and its year's statement settles that, so there is nothing to ask. The exception is a payment
 * early in a year with no record date, which would tell the two years apart (income.ts), unless the
 * holding is plainly new, when the year before has neither a statement nor another payment waiting
 * for one: its income could be left out with nothing said.
 */
export function yearInDoubtIssues(
  income: IncomeItem[],
  statements: StatementResult[],
  activities: TaxActivity[],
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
    if (boughtSince(lastDay, i.paymentDate, holding, activities)) return [];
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
