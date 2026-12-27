// A default matching method for one holding (design spec, "Matching sales to parcels"): nothing
// fixes one method for every holding, as the parcels are the taxpayer's selection for each sale
// (TD 33 para 4; ATO Guide to capital gains tax 2026, "Identifying shares or units sold").
import { assertNotLocked, taxpayerOfAccount } from './matching-locks';
import type { HoldingMethod, IsoDate, Settings } from './types';

/** Which of a holding's methods an entry is: one for each holding, account (or all) and day. */
type EntryKey = Pick<HoldingMethod, 'taxpayerId' | 'assetId' | 'accountId' | 'from'>;

const same = (a: EntryKey, b: EntryKey) =>
  a.taxpayerId === b.taxpayerId &&
  a.assetId === b.assetId &&
  a.accountId === b.accountId &&
  a.from === b.from;

/** Refused once the account is another taxpayer's, as its methods went with it (assignAccount). */
function assertOwnAccount(settings: Settings, { taxpayerId, accountId }: EntryKey): void {
  if (accountId != null && taxpayerOfAccount(settings, accountId) !== taxpayerId)
    throw new Error(
      'This account now belongs to another taxpayer. Choose that taxpayer and try again.',
    );
}

/**
 * Set a holding's method from a date on, in all the taxpayer's accounts or in one. Earlier
 * entries stay; one from the same day is replaced. Refused in a locked period (design spec,
 * "Locking past sales").
 */
export function setHoldingMethod(settings: Settings, entry: HoldingMethod): Settings {
  assertOwnAccount(settings, entry);
  assertNotLocked(settings, entry.taxpayerId, entry.from);
  const { accountId, ...rest } = entry;
  return {
    ...settings,
    holdingMatching: [
      ...(settings.holdingMatching ?? []).filter((m) => !same(m, entry)),
      { ...rest, ...(accountId != null && { accountId }) },
    ].sort((a, b) => a.from.localeCompare(b.from)),
  };
}

/** Remove an entry: what applied before it then applies until the next. Refused when locked. */
export function removeHoldingMethod(
  settings: Settings,
  key: EntryKey & { from: IsoDate },
): Settings {
  assertOwnAccount(settings, key);
  assertNotLocked(settings, key.taxpayerId, key.from);
  return {
    ...settings,
    holdingMatching: (settings.holdingMatching ?? []).filter((m) => !same(m, key)),
  };
}
