// Which accounts are in a tax return (Settings → Accounts; design spec, "Taxpayers and filters").

/**
 * Account assignment meaning "not part of any tax return" (e.g. a test or
 * someone else's account in the same Wealthfolio profile). Its activities are
 * left out of every calculation.
 */
export const EXCLUDED_TAXPAYER_ID = 'excluded';

/** The activities the return uses: those of accounts not excluded (Settings → Accounts). */
export function includedActivities<T extends { accountId: string }>(
  activities: T[],
  settings: { accounts?: { accountId: string; taxpayerId: string }[] } | undefined,
): T[] {
  const excluded = new Set(
    (settings?.accounts ?? [])
      .filter((a) => a.taxpayerId === EXCLUDED_TAXPAYER_ID)
      .map((a) => a.accountId),
  );
  return excluded.size ? activities.filter((a) => !excluded.has(a.accountId)) : activities;
}
