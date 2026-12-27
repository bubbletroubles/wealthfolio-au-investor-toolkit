// Default settings and small helpers for editing them (design spec, "Types").
import { confirmAccounts, EXCLUDED_TAXPAYER_ID, isNewAccount } from './accounts';
import { assertNotLocked, lockedThrough } from './matching-locks';
import type { ForeignTaxClaim, IsoDate, MatchingMethod, Settings, Taxpayer } from './types';

export const DEFAULT_TAXPAYER_ID = 'default';

export function defaultSettings(accountIds: string[]): Settings {
  const taxpayer: Taxpayer = { id: DEFAULT_TAXPAYER_ID, name: 'Me', entity: 'individual' };
  return {
    schemaVersion: 1,
    taxpayers: [taxpayer],
    accounts: accountIds.map((accountId) => ({
      accountId,
      taxpayerId: taxpayer.id,
      ownershipPct: 100,
    })),
    matching: 'fifo_account',
    amitApportionment: 'record_date_weighted',
    // SMSF discount: one third (ITAA 1997 s 115-100(b)).
    cgtRules: {
      version: '2026.1',
      smsfDiscount: 1 / 3,
      withinCategoryLossOrder: 'largest_gain_first',
    },
    cpi: { source: 'abs' },
    carriedLosses: [],
  };
}

/** Settings with every account present, so accounts added to Wealthfolio later still show. */
export function withAccounts(settings: Settings, accountIds: string[]): Settings {
  const known = new Set(settings.accounts.map((a) => a.accountId));
  const fallback = settings.taxpayers[0]?.id ?? DEFAULT_TAXPAYER_ID;
  return {
    ...settings,
    accounts: [
      ...settings.accounts,
      ...accountIds
        .filter((id) => !known.has(id))
        .map((accountId) => ({ accountId, taxpayerId: fallback, ownershipPct: 100 })),
    ],
  };
}

/** The highest number in an id (`tp2`) so far, removed taxpayers included; the first has none. */
const highestTaxpayer = (s: Settings) =>
  Math.max(
    1,
    s.lastTaxpayer ?? 1,
    ...s.taxpayers.map((t) => Number(/^tp(\d+)$/.exec(t.id)?.[1] ?? 1)),
  );

/** Add an individual taxpayer; returns the new settings and the new taxpayer's id. */
export function addTaxpayer(settings: Settings, name: string): { settings: Settings; id: string } {
  const id = `tp${highestTaxpayer(settings) + 1}`;
  return {
    settings: {
      ...settings,
      taxpayers: [...settings.taxpayers, { id, name, entity: 'individual' }],
    },
    id,
  };
}

/**
 * Change a taxpayer's details, for every year: a new entity corrects what was entered. Refused
 * while they have sales locked, since the entity decides the CGT discount (s 115-100) and so what
 * the locked returns say.
 */
export function updateTaxpayer(
  settings: Settings,
  id: string,
  patch: Partial<Omit<Taxpayer, 'id'>>,
): Settings {
  const before = settings.taxpayers.find((t) => t.id === id);
  if (before && patch.entity && patch.entity !== before.entity)
    assertNoLock(settings, id, 'changing their entity type');
  return {
    ...settings,
    taxpayers: settings.taxpayers.map((t) => (t.id === id ? { ...t, ...patch } : t)),
  };
}

/**
 * Remove a taxpayer (never the last one). Their accounts move to the first remaining taxpayer,
 * whose methods then apply (assignAccount); their carried losses, declarations and matching
 * defaults are dropped. Refused while their sales are locked.
 */
export function removeTaxpayer(settings: Settings, id: string): Settings {
  assertNoLock(settings, id, 'removing them');
  const remaining = settings.taxpayers.filter((t) => t.id !== id);
  if (remaining.length === 0 || remaining.length === settings.taxpayers.length) return settings;
  const to = remaining[0]!.id;
  return {
    ...settings,
    taxpayers: remaining,
    // A change that waits for an answer may still name them (never reused by addTaxpayer).
    lastTaxpayer: highestTaxpayer(settings),
    accounts: settings.accounts.map((a) => (a.taxpayerId === id ? { ...a, taxpayerId: to } : a)),
    carriedLosses: settings.carriedLosses.filter((c) => c.taxpayerId !== id),
    ...(settings.relatedPaymentsDeclaration && {
      relatedPaymentsDeclaration: settings.relatedPaymentsDeclaration.filter(
        (d) => d.taxpayerId !== id,
      ),
    }),
    ...(settings.minTaxEstimate && {
      minTaxEstimate: settings.minTaxEstimate.filter((m) => m.taxpayerId !== id),
    }),
    ...(settings.foreignTaxClaim && {
      foreignTaxClaim: settings.foreignTaxClaim.filter((c) => c.taxpayerId !== id),
    }),
    ...(settings.trustCreditClaims && {
      trustCreditClaims: settings.trustCreditClaims.filter((c) => c.taxpayerId !== id),
    }),
    ...(settings.matchingDefaults && {
      matchingDefaults: settings.matchingDefaults.filter((m) => m.taxpayerId !== id),
    }),
    ...(settings.holdingMatching && {
      // A method for one account goes with the account; the rest were the taxpayer's.
      holdingMatching: settings.holdingMatching
        .filter((m) => m.taxpayerId !== id || m.accountId != null)
        .map((m) => (m.taxpayerId === id ? { ...m, taxpayerId: to } : m)),
    }),
    ...(settings.matchingLocks && {
      matchingLocks: settings.matchingLocks.filter((l) => l.taxpayerId !== id),
    }),
  };
}

/**
 * Refused while the taxpayer has sales locked: the lock is theirs, so moving an account away
 * or removing them would leave its lodged sales unlocked (design spec, "Locking past sales").
 */
function assertNoLock(settings: Settings, taxpayerId: string, doing: string): void {
  const through = lockedThrough(settings, taxpayerId);
  if (through == null) return;
  const name = settings.taxpayers.find((t) => t.id === taxpayerId)?.name ?? 'This taxpayer';
  throw new Error(
    `${name}'s sales up to ${through} are locked. Unlock them in Locking past sales before ${doing}.`,
  );
}

/**
 * Assign an account to a taxpayer, or to EXCLUDED_TAXPAYER_ID. This corrects who owns it, for its
 * whole history: every sale and payment moves to the new taxpayer's returns, and their matching
 * methods apply. A real change of ownership is a CGT event (s 104-10), recorded in Wealthfolio as
 * a sale and a purchase, not here.
 */
export function assignAccount(settings: Settings, accountId: string, taxpayerId: string): Settings {
  // Removed while the move waited to be confirmed.
  if (taxpayerId !== EXCLUDED_TAXPAYER_ID && !settings.taxpayers.some((t) => t.id === taxpayerId))
    throw new Error('That taxpayer no longer exists. Choose another and try again.');
  const exists = settings.accounts.some((a) => a.accountId === accountId);
  const current =
    settings.accounts.find((a) => a.accountId === accountId)?.taxpayerId ??
    settings.taxpayers[0]?.id;
  // A new account counts under the first taxpayer only until the user says whose it is: it was
  // never theirs, so their lock doesn't hold it.
  if (current !== taxpayerId && current != null && !isNewAccount(settings, accountId))
    assertNoLock(settings, current, 'moving their account');
  return {
    ...settings,
    // A method for a holding in this account alone goes with the account.
    ...(settings.holdingMatching && {
      holdingMatching: settings.holdingMatching.map((m) =>
        m.accountId === accountId ? { ...m, taxpayerId } : m,
      ),
    }),
    // Before the first setup is finished, nothing is confirmed yet (confirmAccounts).
    ...(settings.confirmedAccounts && {
      confirmedAccounts: confirmAccounts(settings, [accountId]).confirmedAccounts,
    }),
    accounts: exists
      ? settings.accounts.map((a) => (a.accountId === accountId ? { ...a, taxpayerId } : a))
      : [...settings.accounts, { accountId, taxpayerId, ownershipPct: 100 }],
  };
}

/**
 * Change a taxpayer's default matching method from `from` on, which can be a past date (to
 * record the method used, or when backfilling history). Earlier entries stay; a change from
 * the same day replaces that day's entry. Refused when `from` is in a locked period (design
 * spec, "Locking past sales").
 */
export function setMatchingDefault(
  settings: Settings,
  taxpayerId: string,
  method: MatchingMethod,
  from: IsoDate,
): Settings {
  assertNotLocked(settings, taxpayerId, from);
  const rest = (settings.matchingDefaults ?? []).filter(
    (m) => !(m.taxpayerId === taxpayerId && m.from === from),
  );
  return {
    ...settings,
    matchingDefaults: [...rest, { taxpayerId, method, from }].sort((a, b) =>
      a.from.localeCompare(b.from),
    ),
  };
}

/**
 * Remove the change of default method made from `from`: the method before it then applies
 * until the next change. Refused when `from` is in a locked period.
 */
export function removeMatchingDefault(
  settings: Settings,
  taxpayerId: string,
  from: IsoDate,
): Settings {
  assertNotLocked(settings, taxpayerId, from);
  return {
    ...settings,
    matchingDefaults: (settings.matchingDefaults ?? []).filter(
      (m) => !(m.taxpayerId === taxpayerId && m.from === from),
    ),
  };
}

/** Replace or remove (amount null) the carried-forward loss for a taxpayer and year. */
export function setCarriedLoss(
  settings: Settings,
  taxpayerId: string,
  fy: number,
  amountAud: number | null,
): Settings {
  const rest = settings.carriedLosses.filter((c) => !(c.taxpayerId === taxpayerId && c.fy === fy));
  return {
    ...settings,
    carriedLosses:
      amountAud == null
        ? rest
        : [...rest, { taxpayerId, fy, amountAud }].sort((a, b) => a.fy - b.fy),
  };
}

/**
 * Record the foreign income tax offset claimed for a year over $1,000 of foreign tax ($1,000,
 * or a worked-out limit; ITAA 1997 s 770-75(2)), or clear it.
 */
export function setForeignTaxClaim(
  settings: Settings,
  taxpayerId: string,
  fy: number,
  claim: { claimAud: number; taxPaidAud: number } | null,
): Settings {
  const rest = (settings.foreignTaxClaim ?? []).filter(
    (c) => !(c.taxpayerId === taxpayerId && c.fy === fy),
  );
  return {
    ...settings,
    foreignTaxClaim: claim == null ? rest : [...rest, { taxpayerId, fy, ...claim }],
  };
}

/**
 * Saved foreign tax claims as restore accepts them: amounts never negative, and at most one
 * per taxpayer and year, as saving keeps them (setForeignTaxClaim).
 */
export function validForeignTaxClaims(x: unknown): boolean {
  if (x === undefined) return true;
  if (!Array.isArray(x)) return false;
  const amount = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const seen = new Set<string>();
  return x.every((c) => {
    if (typeof c !== 'object' || c === null) return false;
    const { taxpayerId, fy, claimAud, taxPaidAud } = c as Record<string, unknown>;
    const key = `${String(taxpayerId)}|${String(fy)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return (
      typeof taxpayerId === 'string' &&
      taxpayerId !== '' &&
      typeof fy === 'number' &&
      amount(claimAud) &&
      amount(taxPaidAud)
    );
  });
}

/**
 * The saved claim for a year's foreign tax, if it was given for the tax paid now: a change in
 * the foreign tax (a corrected payment or statement) asks again (s 770-75(2)).
 */
export function claimForForeignTax(
  settings: Settings | undefined,
  taxpayerId: string,
  fy: number,
  taxPaidAud: number,
): { current?: ForeignTaxClaim; changed?: ForeignTaxClaim } {
  const saved = settings?.foreignTaxClaim?.find((c) => c.taxpayerId === taxpayerId && c.fy === fy);
  if (!saved) return {};
  return Math.abs(saved.taxPaidAud - taxPaidAud) < 0.005 ? { current: saved } : { changed: saved };
}

/** Record "I made no related payments this year" (ITAA 1997 s 207-145), or clear it. */
export function setRelatedPayments(
  settings: Settings,
  taxpayerId: string,
  fy: number,
  noneMade: boolean | null,
): Settings {
  const rest = (settings.relatedPaymentsDeclaration ?? []).filter(
    (d) => !(d.taxpayerId === taxpayerId && d.fy === fy),
  );
  return {
    ...settings,
    relatedPaymentsDeclaration: noneMade == null ? rest : [...rest, { taxpayerId, fy, noneMade }],
  };
}
