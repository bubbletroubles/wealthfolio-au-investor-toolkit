// Default settings and small helpers for editing them (design spec, "Types").
import type { Settings, Taxpayer } from './types';

export const DEFAULT_TAXPAYER_ID = 'default';

/**
 * Account assignment meaning "not part of any tax return" (e.g. a test or
 * someone else's account in the same Wealthfolio profile). Its activities are
 * left out of every calculation.
 */
export const EXCLUDED_TAXPAYER_ID = 'excluded';

/** The activities the return uses: those of accounts not excluded (Settings → Accounts). */
export function includedActivities<T extends { accountId: string }>(activities: T[], settings: { accounts?: { accountId: string; taxpayerId: string }[] } | undefined): T[] {
  const excluded = new Set((settings?.accounts ?? []).filter((a) => a.taxpayerId === EXCLUDED_TAXPAYER_ID).map((a) => a.accountId));
  return excluded.size ? activities.filter((a) => !excluded.has(a.accountId)) : activities;
}

export function defaultSettings(accountIds: string[]): Settings {
  const taxpayer: Taxpayer = { id: DEFAULT_TAXPAYER_ID, name: 'Me', entity: 'individual' };
  return {
    schemaVersion: 1,
    taxpayers: [taxpayer],
    accounts: accountIds.map((accountId) => ({ accountId, taxpayerId: taxpayer.id, ownershipPct: 100 })),
    matching: 'fifo_account',
    amitApportionment: 'record_date_weighted',
    // SMSF discount: one third (ITAA 1997 s 115-100(b)).
    cgtRules: { version: '2026.1', smsfDiscount: 1 / 3, withinCategoryLossOrder: 'largest_gain_first' },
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
      ...accountIds.filter((id) => !known.has(id)).map((accountId) => ({ accountId, taxpayerId: fallback, ownershipPct: 100 })),
    ],
  };
}

/** Add an individual taxpayer; returns the new settings and the new taxpayer's id. */
export function addTaxpayer(settings: Settings, name: string): { settings: Settings; id: string } {
  const used = new Set(settings.taxpayers.map((t) => t.id));
  let n = settings.taxpayers.length + 1;
  while (used.has(`tp${n}`)) n += 1;
  const id = `tp${n}`;
  return { settings: { ...settings, taxpayers: [...settings.taxpayers, { id, name, entity: 'individual' }] }, id };
}

export function updateTaxpayer(settings: Settings, id: string, patch: Partial<Omit<Taxpayer, 'id'>>): Settings {
  return { ...settings, taxpayers: settings.taxpayers.map((t) => (t.id === id ? { ...t, ...patch } : t)) };
}

/**
 * Remove a taxpayer (never the last one). Their accounts move to the first
 * remaining taxpayer; their carried losses and declarations are dropped.
 */
export function removeTaxpayer(settings: Settings, id: string): Settings {
  const remaining = settings.taxpayers.filter((t) => t.id !== id);
  if (remaining.length === 0 || remaining.length === settings.taxpayers.length) return settings;
  const to = remaining[0]!.id;
  return {
    ...settings,
    taxpayers: remaining,
    accounts: settings.accounts.map((a) => (a.taxpayerId === id ? { ...a, taxpayerId: to } : a)),
    carriedLosses: settings.carriedLosses.filter((c) => c.taxpayerId !== id),
    ...(settings.relatedPaymentsDeclaration && {
      relatedPaymentsDeclaration: settings.relatedPaymentsDeclaration.filter((d) => d.taxpayerId !== id),
    }),
    ...(settings.minTaxEstimate && { minTaxEstimate: settings.minTaxEstimate.filter((m) => m.taxpayerId !== id) }),
  };
}

/** Assign an account to a taxpayer, or to EXCLUDED_TAXPAYER_ID. */
export function assignAccount(settings: Settings, accountId: string, taxpayerId: string): Settings {
  const exists = settings.accounts.some((a) => a.accountId === accountId);
  return {
    ...settings,
    accounts: exists
      ? settings.accounts.map((a) => (a.accountId === accountId ? { ...a, taxpayerId } : a))
      : [...settings.accounts, { accountId, taxpayerId, ownershipPct: 100 }],
  };
}

/** Replace or remove (amount null) the carried-forward loss for a taxpayer and year. */
export function setCarriedLoss(settings: Settings, taxpayerId: string, fy: number, amountAud: number | null): Settings {
  const rest = settings.carriedLosses.filter((c) => !(c.taxpayerId === taxpayerId && c.fy === fy));
  return {
    ...settings,
    carriedLosses: amountAud == null ? rest : [...rest, { taxpayerId, fy, amountAud }].sort((a, b) => a.fy - b.fy),
  };
}

/** Record "I made no related payments this year" (ITAA 1997 s 207-145), or clear it. */
export function setRelatedPayments(settings: Settings, taxpayerId: string, fy: number, noneMade: boolean | null): Settings {
  const rest = (settings.relatedPaymentsDeclaration ?? []).filter((d) => !(d.taxpayerId === taxpayerId && d.fy === fy));
  return {
    ...settings,
    relatedPaymentsDeclaration: noneMade == null ? rest : [...rest, { taxpayerId, fy, noneMade }],
  };
}
