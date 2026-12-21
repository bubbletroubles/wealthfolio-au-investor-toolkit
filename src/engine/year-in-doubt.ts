// Trust distributions that may belong to the year before the one they were put in, when nothing
// else would ask (design spec, "Financial year attribution").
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
 * Whether a holding is plainly new: its records of any kind, payments included, start with a
 * purchase too late for a record date of the year that ended on `yearEnd` (income.ts), and no units
 * came from elsewhere. Anything less plain counts as held before, so the user is asked.
 */
function boughtSince(yearEnd: IsoDate, i: IncomeItem, activities: TaxActivity[]): boolean {
  const records = activities.filter(
    (a) => a.accountId === i.accountId && a.assetId === i.assetId && a.date <= i.paymentDate,
  );
  const first = records.map((a) => a.date).sort()[0];
  return (
    first != null &&
    first > addDays(yearEnd, EARLY_RECORD_DATE_DAYS) &&
    records.some((a) => a.date === first && a.type === 'BUY') &&
    !records.some((a) => a.type === 'TRANSFER_IN')
  );
}

/**
 * A beneficiary is assessed for the income year the distribution is for (ITAA 1936 s 97; AMIT
 * members ITAA 1997 s 276-80). A payment with no statement and no period end has its year estimated,
 * and its year's statement settles that, so there is nothing to ask. The exception is a payment
 * early in a year with no record date, which would tell the two years apart (income.ts), unless the
 * holding is plainly new, when the year before has neither a statement nor another payment waiting
 * for one: its income could be left out with nothing said. Another is a July payment, put in the year
 * before, on a holding plainly bought since: that year's statement would never come.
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
    const ask = (other: number, why: string): Issue[] => [
      {
        code: 'trust_distribution_without_period_end',
        activityId: i.activityId,
        assetId: i.assetId,
        accountId: i.accountId,
        fy: i.fy,
        message: `Taken as ${fyLabel(i.fy)}, but ${why} it belongs to ${fyLabel(other)}. Enter the period end from the payment advice.`,
      },
    ];
    // Paid in July, so put in the year before, though nothing was held in time for its last payment.
    const { start, end } = fyRange(i.fy, fyStart);
    if (i.paymentDate > end)
      return boughtSince(end, i, activities)
        ? ask(i.fy + 1, `you first bought it after that year ended. If it was for a later period`)
        : [];
    if (settled.has(key(i.accountId, i.assetId, i.fy - 1))) return [];
    if (daysBetween(start, i.paymentDate) >= LATE_PAYMENT_DAYS) return [];
    if (boughtSince(fyRange(i.fy - 1, fyStart).end, i, activities)) return [];
    return ask(i.fy - 1, `if it was for the period ending 30 June ${i.fy - 1}`);
  });
}
