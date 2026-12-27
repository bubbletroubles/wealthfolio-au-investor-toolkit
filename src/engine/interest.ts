// The year's interest payments, as the income labels and reports read them.
import type { TaxYearResult } from './compute-types';
import { interestIssue, isAudCode } from './foreign-currency';
import { roundCents } from './money';
import { becauseOf, combine, type Reviewed } from './review';
import type { TaxActivity } from './types';

/** `reviewed`: adds what the account itself makes Needs review (new-accounts.ts). */
export const interestOf = (
  interest: TaxActivity[],
  fy: number,
  reviewed: (accountId: string, figure: Reviewed) => Reviewed,
): TaxYearResult['interest'] =>
  interest.map((i) => ({
    activityId: i.id,
    accountId: i.accountId,
    date: i.date,
    amountAud: roundCents(Math.abs(i.amount ?? 0)),
    tfnWithheldAud: roundCents(Math.abs(i.tax ?? 0)),
    // Amounts are used as entered; foreign currency conversion is not supported yet.
    ...reviewed(
      i.accountId,
      combine([], !isAudCode(i.currency) && becauseOf(interestIssue(i, fy))),
    ),
  }));
