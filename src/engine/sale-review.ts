// Everything done to a sale's lines once its parcels are matched, in one place so that a
// preview (ParcelPickerSheet) ends with the status the saved sale will.
import { applyPost2027Rules, type Post2027Context } from './cgt-2027-sales';
import { fyOf } from './dates';
import { reviewLockedSales } from './matching-locks';
import type { AmitWeighting } from './parcels';
import { reviewSalesAgainstStatements } from './statement-sales';
import type { StatementResult } from './statements';
import type { Disposal, Issue, OpeningParcel, Settings, TaxActivity } from './types';

export interface SaleReviewInput {
  statements: StatementResult[];
  statementIssues: Issue[];
  amitWeighting: ReadonlyMap<string, AmitWeighting>;
  fyStart: string;
  /** As the parcels were built from them. */
  activities: readonly TaxActivity[];
  /** As they are in Wealthfolio, which is what a lock fingerprints. */
  entered: TaxActivity[];
  settings: Settings | undefined;
  openings: readonly OpeningParcel[];
  post2027: Post2027Context;
  reviewedSale: (d: Disposal) => Disposal;
}

export function reviewSales(lines: Disposal[], input: SaleReviewInput) {
  const againstStatements = (d: Disposal[]) =>
    reviewSalesAgainstStatements(
      d,
      input.statements,
      input.statementIssues,
      input.amitWeighting,
      input.fyStart,
      input.activities,
    );
  // Locked sales whose activities changed since the lock (design spec, "Locking past sales").
  const locked = reviewLockedSales(
    againstStatements(lines),
    input.settings,
    input.entered,
    (date) => fyOf(date, input.fyStart),
    input.openings,
  );
  const finish = (d: Disposal[]) => applyPost2027Rules(d, input.post2027).map(input.reviewedSale);
  return {
    disposals: finish(locked.disposals),
    lockIssues: locked.issues,
    reviewSale: (other: Disposal[]) => finish(locked.mark(againstStatements(other))),
  };
}
