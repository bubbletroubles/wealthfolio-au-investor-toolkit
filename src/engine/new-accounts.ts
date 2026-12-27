// Accounts added since the first setup, whose owner the user hasn't said yet (design spec,
// "Taxpayers and filters").
import { isNewAccount } from './accounts';
import type { IncomeLine } from './franking';
import type { IncomeItem } from './income';
import { salesReached } from './matching-locks';
import { becauseOf, combine, type Reviewed, uniqueReasons } from './review';
import type { Disposal, IsoDate, Issue, Parcel, Settings, TaxActivity } from './types';

/**
 * New accounts with transactions. They count under the first taxpayer until the user says whose
 * they are: with one taxpayer that is only a reminder; with several the figures could be in the
 * wrong person's return, so every figure that reads the account's transactions is Needs review.
 */
export function newAccounts(settings: Settings | undefined, activities: TaxActivity[]) {
  const several = (settings?.taxpayers.length ?? 0) > 1;
  const issues = new Map<string, Issue>();
  // Before the first setup, the setup screen asks about every account at once.
  for (const { accountId } of activities)
    if (!issues.has(accountId) && isNewAccount(settings, accountId))
      issues.set(accountId, {
        code: several ? 'account_owner_unknown' : 'account_new',
        accountId,
        message: `Say whose tax return this account belongs to, or that it isn’t included in any. Until then it counts under ${settings!.taxpayers[0]!.name}.`,
      });
  const marking = several ? [...issues.values()] : [];
  // Each new account's holdings, and those its units were transferred to, from that day.
  const holdings = marking.map((issue) => ({
    issue,
    from: salesReached(activities, (a) => a.accountId === issue.accountId).holdings,
  }));
  /** Holdings the new accounts have traded: the 45-day test counts units across accounts. */
  const traded = (assetId: string | null) =>
    marking.filter((issue) =>
      activities.some((a) => a.accountId === issue.accountId && a.assetId === assetId),
    );
  const mark = <T extends Reviewed>(figure: T, found: Issue[]): T =>
    found.length ? { ...figure, ...combine([figure], becauseOf(...found)) } : figure;
  /** From an account's holding, on a day (null: now). */
  const ofHolding = (accountId: string, assetId: string, on: IsoDate | null) =>
    holdings
      .filter(({ issue, from }) => {
        const since = from.get(`${accountId}|${assetId}`);
        return issue.accountId === accountId || (since != null && (on == null || since <= on));
      })
      .map((h) => h.issue);
  return {
    issues: [...issues.values()],
    /** A figure of the account's own: a statement, or interest. */
    reviewed: <T extends Reviewed>(accountId: string, figure: T): T =>
      mark(
        figure,
        marking.filter((i) => i.accountId === accountId),
      ),
    reviewedSale: (d: Disposal): Disposal => mark(d, ofHolding(d.accountId, d.assetId, d.disposed)),
    reviewedParcel: (p: Parcel): Parcel => mark(p, ofHolding(p.accountId, p.assetId, null)),
    /** A payment, whose amounts have a status of their own (its labels read it). */
    reviewedPayment: (i: IncomeItem): IncomeItem => {
      const found = marking.filter((x) => x.accountId === i.accountId);
      if (!found.length) return i;
      const amounts = i.amountsStatus === 'needs_review' ? (i.amountsReasons ?? i.reasons) : [];
      return {
        ...i,
        amountsStatus: 'needs_review',
        amountsReasons: uniqueReasons(amounts, becauseOf(...found)),
        reasons: uniqueReasons(i.reasons, becauseOf(...found)),
      };
    },
    /**
     * A franking credit the 45-day test decided (former ITAA 1936 s 160APHO): the test counts
     * the holding's units in all of the taxpayer's accounts, and the new one may be theirs or not.
     */
    reviewedCredit: (l: IncomeLine): IncomeLine => {
      const found = l.holdingPeriod ? traded(l.assetId) : [];
      if (!found.length) return l;
      const credit = l.creditStatus === 'needs_review' ? (l.creditReasons ?? l.reasons) : [];
      return {
        ...l,
        creditStatus: 'needs_review',
        creditReasons: uniqueReasons(credit, becauseOf(...found)),
        reasons: uniqueReasons(l.reasons, becauseOf(...found)),
      };
    },
  };
}
