// Which accounts are in a tax return (Settings → Accounts; design spec, "Taxpayers and filters").
import type { Settings } from './types';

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
