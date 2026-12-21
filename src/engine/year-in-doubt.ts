// Trust distributions that may belong to the year before the one they were put in, when nothing
// else would ask (design spec, "Financial year attribution").
import { daysBetween, fyLabel, fyRange } from './dates';
import { isTrustStructure } from './franking';
import type { IncomeItem } from './income';
import { startedAfter, type UnitMoves } from './record-dates';
import type { StatementResult } from './statements';
import type { Issue } from './types';

/**
 * Days into a year (to 30 September) a payment can still be for the period that ended with the last
 * one. July's are already put in that year; some managed funds pay in August or September.
 */
const LATE_PAYMENT_DAYS = 92;

/**
 * A beneficiary is assessed for the income year the distribution is for (ITAA 1936 s 97; AMIT
 * members ITAA 1997 s 276-80). A payment with no statement and no period end has its year estimated,
 * and its year's statement settles that, so there is nothing to ask. The exception is a payment
 * early in a year, unless the units were all bought since the year before, when that year has neither a
 * statement nor another payment waiting for one: its income could be left out with nothing said.
 */
export function yearInDoubtIssues(
  income: IncomeItem[],
  statements: StatementResult[],
  from: UnitMoves,
  fyStart = '07-01',
): Issue[] {
  const key = (accountId: string, assetId: string, fy: number) => `${accountId}|${assetId}|${fy}`;
  const settled = new Set([
    ...statements.map(({ statement: s }) => key(s.accountId, s.assetId, s.fy)),
    ...income
      .filter((i) => i.assetId && isTrustStructure(i.structure))
      .map((i) => key(i.accountId, i.assetId!, i.fy)),
  ]);
  return income.flatMap((i): Issue[] => {
    if (!i.assetId || !isTrustStructure(i.structure) || i.fyStatus !== 'estimated') return [];
    if (settled.has(key(i.accountId, i.assetId, i.fy - 1))) return [];
    const daysIn = daysBetween(fyRange(i.fy, fyStart).start, i.paymentDate);
    if (daysIn < 0 || daysIn >= LATE_PAYMENT_DAYS) return [];
    const lastDay = fyRange(i.fy - 1, fyStart).end;
    if (startedAfter(from, { accountId: i.accountId, assetId: i.assetId }, lastDay)) return [];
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
