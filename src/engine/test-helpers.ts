// Synthetic fixtures only (CLAUDE.md, "Data privacy").
import type { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import type { AssetDefaults, DistributionAnnotation, DividendAnnotation, Settings, TaxActivity } from './types';

let seq = 0;

export function act(partial: Partial<TaxActivity> & Pick<TaxActivity, 'type' | 'date'>): TaxActivity {
  seq += 1;
  return {
    id: partial.id ?? `a${seq}`,
    accountId: 'acc1',
    assetId: 'VAS',
    symbol: 'VAS',
    subtype: null,
    quantity: null,
    unitPrice: null,
    amount: null,
    fee: null,
    tax: null,
    currency: 'AUD',
    fxRate: null,
    sourceGroupId: null,
    createdAt: `2000-01-01T00:00:${String(seq % 60).padStart(2, '0')}.${String(seq).padStart(6, '0')}Z`,
    notes: null,
    ...partial,
  };
}

export const buy = (date: string, quantity: number, unitPrice: number, extra: Partial<TaxActivity> = {}) =>
  act({ type: 'BUY', date, quantity, unitPrice, amount: quantity * unitPrice, fee: 0, ...extra });

export const sell = (date: string, quantity: number, unitPrice: number, extra: Partial<TaxActivity> = {}) =>
  act({ type: 'SELL', date, quantity, unitPrice, amount: quantity * unitPrice, fee: 0, ...extra });

export function divAnn(activityId: string, extra: Partial<DividendAnnotation> = {}): DividendAnnotation {
  return {
    kind: 'dividend',
    activityId,
    fingerprint: 'fp',
    status: 'confirmed',
    updatedAt: '2026-01-01T00:00:00Z',
    frankingCreditAud: 0,
    takenAs: 'cash',
    ...extra,
  };
}

/** An AMIT ETF, for the annual tax statement tests. */
export const etf: AssetDefaults = { assetId: 'VAS', structure: 'etf_amit' };

// A minimal synthetic annual tax statement.
export const amma = (payments: TaxActivity[], extra: Partial<DistributionAnnotation> = {}): DistributionAnnotation => ({
  kind: 'distribution',
  accountId: 'acc1',
  assetId: 'VAS',
  fy: 2026,
  status: 'confirmed',
  updatedAt: '',
  labels: { '13U': 10 },
  capitalGains: { discountedShownAs: 'grossed_up' },
  cash: {},
  amit: {},
  payments: payments.map((p) => ({ activityId: p.id, fingerprint: activityFingerprint(p) })),
  ...extra,
});

/** Settings with one individual taxpayer owning acc1. */
export const settings = (extra: Partial<Settings> = {}): Settings => ({
  schemaVersion: 1,
  taxpayers: [{ id: 'me', name: 'Me', entity: 'individual' }],
  accounts: [{ accountId: 'acc1', taxpayerId: 'me', ownershipPct: 100 }],
  matching: 'fifo_account',
  amitApportionment: 'record_date_weighted',
  cgtRules: { version: '2026.1', smsfDiscount: 1 / 3, withinCategoryLossOrder: 'largest_gain_first' },
  cpi: { source: 'abs' },
  carriedLosses: [],
  ...extra,
});

/** One myTax label of a year's result. */
export const label = (r: ReturnType<typeof computeTax>, fy: number, code: string) =>
  r.years.find((y) => y.fy === fy)!.labels.find((l) => l.label === code)!;
