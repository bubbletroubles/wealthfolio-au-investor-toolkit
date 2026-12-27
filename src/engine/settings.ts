// Default settings and small helpers for editing them (design spec, "Types").
import { discountPercentage } from './cgt';
import { defaultFor, keptDiscountRate } from './matching';
import { assertNotLocked, lockedThrough } from './matching-locks';
import type {
  ForeignTaxClaim,
  IsoDate,
  MatchingMethod,
  MethodSource,
  Settings,
  Taxpayer,
} from './types';

export const DEFAULT_TAXPAYER_ID = 'default';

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

/** Add an individual taxpayer; returns the new settings and the new taxpayer's id. */
export function addTaxpayer(settings: Settings, name: string): { settings: Settings; id: string } {
  const used = new Set(settings.taxpayers.map((t) => t.id));
  let n = settings.taxpayers.length + 1;
  while (used.has(`tp${n}`)) n += 1;
  const id = `tp${n}`;
  return {
    settings: {
      ...settings,
      taxpayers: [...settings.taxpayers, { id, name, entity: 'individual' }],
    },
    id,
  };
}

/**
 * Change a taxpayer's details. A new entity with a different CGT discount (s 115-100) keeps,
 * for sales before `today`, the methods and discount their parcels were ranked with
 * (keepAccountMatching), so Minimise CGT doesn't re-match sales already reported.
 */
export function updateTaxpayer(
  settings: Settings,
  id: string,
  patch: Partial<Omit<Taxpayer, 'id'>>,
  today: IsoDate,
): Settings {
  const before = settings.taxpayers.find((t) => t.id === id);
  if (
    before &&
    patch.entity &&
    discountPercentage(patch.entity) !== discountPercentage(before.entity)
  ) {
    // An account not listed in Settings belongs to the first taxpayer; only listed ones can be kept.
    for (const a of settings.accounts)
      if (a.taxpayerId === id) settings = keepAccountMatching(settings, a.accountId, today);
  }
  return {
    ...settings,
    taxpayers: settings.taxpayers.map((t) => (t.id === id ? { ...t, ...patch } : t)),
  };
}

/**
 * Remove a taxpayer (never the last one). Their accounts move to the first
 * remaining taxpayer, keeping for sales before `today` the matching methods they had
 * (keepAccountMatching); their carried losses, declarations and matching defaults are dropped.
 * Refused while their sales are locked.
 */
export function removeTaxpayer(settings: Settings, id: string, today: IsoDate): Settings {
  assertNoLock(settings, id, 'removing them');
  const remaining = settings.taxpayers.filter((t) => t.id !== id);
  if (remaining.length === 0 || remaining.length === settings.taxpayers.length) return settings;
  const to = remaining[0]!.id;
  const moving = settings.accounts.filter((a) => a.taxpayerId === id).map((a) => a.accountId);
  for (const accountId of moving) settings = keepAccountMatching(settings, accountId, today);
  return {
    ...settings,
    taxpayers: remaining,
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
      holdingMatching: settings.holdingMatching.filter((m) => m.taxpayerId !== id),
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
 * Assign an account to a taxpayer, or to EXCLUDED_TAXPAYER_ID. Sales before `today` keep the
 * matching methods they had (keepAccountMatching).
 */
export function assignAccount(
  settings: Settings,
  accountId: string,
  taxpayerId: string,
  today: IsoDate,
): Settings {
  const exists = settings.accounts.some((a) => a.accountId === accountId);
  const current =
    settings.accounts.find((a) => a.accountId === accountId)?.taxpayerId ??
    settings.taxpayers[0]?.id;
  if (current !== taxpayerId && current != null)
    assertNoLock(settings, current, 'moving their account');
  if (current !== taxpayerId) settings = keepAccountMatching(settings, accountId, today);
  return {
    ...settings,
    // Methods for a holding in this account alone were the old taxpayer's; past sales keep them.
    ...(current !== taxpayerId &&
      settings.holdingMatching && {
        holdingMatching: settings.holdingMatching.filter((m) => m.accountId !== accountId),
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

/**
 * Before an account changes taxpayer: record, for every day before `today`, the matching
 * method its sales use now (design spec, "Parcel management"), so the new taxpayer's
 * defaults apply only from `today` and sales already reported keep their parcels.
 */
export function keepAccountMatching(
  settings: Settings,
  accountId: string,
  today: IsoDate,
): Settings {
  const taxpayerId =
    settings.accounts.find((a) => a.accountId === accountId)?.taxpayerId ??
    settings.taxpayers[0]?.id;
  const entity = settings.taxpayers.find((t) => t.id === taxpayerId)?.entity ?? 'individual';
  const earlier = (settings.accountMatching ?? []).filter((k) => k.accountId === accountId);
  const own = (settings.holdingMatching ?? []).filter((m) => m.taxpayerId === taxpayerId);
  // Every day a method can change on: the old taxpayer's changes, and earlier kept ranges.
  const points = new Set<IsoDate>([FIRST_DAY]);
  for (const m of settings.matchingDefaults ?? [])
    if (m.taxpayerId === taxpayerId) points.add(m.from);
  for (const m of own) points.add(m.from);
  for (const k of earlier) points.add(k.from).add(k.until);
  const days = [...points].filter((d) => d < today).sort();
  const kept: NonNullable<Settings['accountMatching']> = [];
  // The account's methods, then those of each holding with its own.
  const holdings = new Set([...own, ...earlier].flatMap((x) => x.assetId ?? []));
  for (const assetId of [undefined, ...holdings]) {
    let last: (typeof kept)[number] | undefined;
    days.forEach((from, i) => {
      const until = days[i + 1] ?? today;
      const { method, from: source } = defaultFor(settings, accountId, from, assetId);
      // Without a method of its own then, the holding used the account's.
      if (assetId != null && !OWN_METHOD.has(source)) return;
      // The discount Minimise CGT ranked with: kept from an earlier move, else the taxpayer's now.
      const discountRate =
        keptDiscountRate(settings, accountId, from) ?? discountPercentage(entity);
      if (last?.method === method && last.discountRate === discountRate && last.until === from)
        last.until = until;
      else {
        last = {
          accountId,
          ...(assetId != null && { assetId }),
          method,
          from,
          until,
          discountRate,
        };
        kept.push(last);
      }
    });
  }
  return {
    ...settings,
    accountMatching: [
      ...(settings.accountMatching ?? []).filter((k) => k.accountId !== accountId),
      ...kept,
    ],
  };
}

/** A holding's own method, not its account's. */
const OWN_METHOD = new Set<MethodSource>(['holding', 'holding_account', 'kept_holding']);

/** Before any sale: the start of every kept range. */
const FIRST_DAY = '0001-01-01';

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
