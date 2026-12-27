// Which accounts are in a tax return (Settings → Accounts; design spec, "Taxpayers and filters").
import type { IncomeItem } from './income';
import { becauseOf, combine, type Reviewed, uniqueReasons } from './review';
import type { Issue, Settings, TaxActivity } from './types';

/**
 * Account assignment meaning "not part of any tax return" (e.g. a test or
 * someone else's account in the same Wealthfolio profile). Its activities are
 * left out of every calculation.
 */
export const EXCLUDED_TAXPAYER_ID = 'excluded';

/** The activities the return uses: those of accounts not excluded (Settings → Accounts). */
export function includedActivities<T extends { accountId: string }>(
  activities: T[],
  settings: Partial<Pick<Settings, 'accounts'>> | undefined,
): T[] {
  const excluded = excludedAccounts(settings);
  return excluded.size ? activities.filter((a) => !excluded.has(a.accountId)) : activities;
}

/** Accounts in no tax return. */
export const excludedAccounts = (
  settings: Partial<Pick<Settings, 'accounts'>> | undefined,
): Set<string> =>
  new Set(
    (settings?.accounts ?? [])
      .filter((a) => a.taxpayerId === EXCLUDED_TAXPAYER_ID)
      .map((a) => a.accountId),
  );

/** Record that the user has said whose these accounts are, as Settings has them now. */
export const confirmAccounts = (settings: Settings, accountIds: string[]): Settings => ({
  ...settings,
  confirmedAccounts: [...new Set([...(settings.confirmedAccounts ?? []), ...accountIds])],
});

/** An account added since the first setup, whose owner the user hasn't said yet. */
export const isNewAccount = (
  settings: Pick<Settings, 'confirmedAccounts'> | undefined,
  accountId: string,
): boolean =>
  settings?.confirmedAccounts != null && !settings.confirmedAccounts.includes(accountId);

/**
 * New accounts with transactions. They count under the first taxpayer until the user says whose
 * they are: with one taxpayer that is only a reminder; with several the figures could be in the
 * wrong person's return, so `reviewed` makes the account's figures Needs review.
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
  return {
    issues: [...issues.values()],
    reviewed: <T extends Reviewed>(accountId: string, figure: T): T => {
      const issue = several && issues.get(accountId);
      return issue ? { ...figure, ...combine([figure], becauseOf(issue)) } : figure;
    },
    /** The same for a payment, whose amounts have a status of their own (its labels read it). */
    reviewedPayment: (i: IncomeItem): IncomeItem => {
      const issue = several && issues.get(i.accountId);
      if (!issue) return i;
      const amounts = i.amountsStatus === 'needs_review' ? (i.amountsReasons ?? i.reasons) : [];
      return {
        ...i,
        amountsStatus: 'needs_review',
        amountsReasons: uniqueReasons(amounts, becauseOf(issue)),
        reasons: uniqueReasons(i.reasons, becauseOf(issue)),
      };
    },
  };
}
