// A payment belongs to one statement. The editor enforces it; a restored backup might not, and
// then neither statement can be Confirmed on the strength of that payment.
import { fyLabel } from './dates';
import { becauseOf, uniqueReasons } from './review';
import type { StatementResult } from './statements';
import type { Issue } from './types';

/** Mark the statements sharing a payment, adding their items to the statements' items. */
export function reviewSharedPayments(
  statements: StatementResult[],
  issues: Issue[],
): StatementResult[] {
  const coverCount = new Map<string, number>();
  for (const st of statements)
    for (const p of st.statement.payments)
      coverCount.set(p.activityId, (coverCount.get(p.activityId) ?? 0) + 1);
  return statements.map((st): StatementResult => {
    if (!st.statement.payments.some((p) => (coverCount.get(p.activityId) ?? 0) > 1)) return st;
    const twice: Issue = {
      code: 'statement_payments_changed',
      assetId: st.statement.assetId,
      accountId: st.statement.accountId,
      fy: st.statement.fy,
      annotationKey: st.key,
      message:
        fyLabel(st.statement.fy) +
        ' annual tax statement: a payment it covers is also on another statement. Open both and untick it on the wrong one.',
    };
    issues.push(twice);
    return { ...st, status: 'needs_review', reasons: uniqueReasons(st.reasons, becauseOf(twice)) };
  });
}
