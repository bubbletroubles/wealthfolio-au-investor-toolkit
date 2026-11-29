// Default settings and small helpers for editing them (design spec, "Types").
import type { Settings, Taxpayer } from './types';

export const DEFAULT_TAXPAYER_ID = 'default';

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
