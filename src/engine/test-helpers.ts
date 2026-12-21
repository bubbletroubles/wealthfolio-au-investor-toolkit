// Synthetic fixtures only (CLAUDE.md, "Data privacy").
import type { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { holdingPeriodTest } from './holding-period';
import type {
  AssetDefaults,
  DistributionAnnotation,
  DividendAnnotation,
  OpeningParcel,
  Settings,
  TaxActivity,
} from './types';

let seq = 0;

export function act(
  partial: Partial<TaxActivity> & Pick<TaxActivity, 'type' | 'date'>,
): TaxActivity {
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

export const buy = (
  date: string,
  quantity: number,
  unitPrice: number,
  extra: Partial<TaxActivity> = {},
) =>
  act({ type: 'BUY', date, quantity, unitPrice, amount: quantity * unitPrice, fee: 0, ...extra });

export const sell = (
  date: string,
  quantity: number,
  unitPrice: number,
  extra: Partial<TaxActivity> = {},
) =>
  act({ type: 'SELL', date, quantity, unitPrice, amount: quantity * unitPrice, fee: 0, ...extra });

export function divAnn(
  activityId: string,
  extra: Partial<DividendAnnotation> = {},
): DividendAnnotation {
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
export const amma = (
  payments: TaxActivity[],
  extra: Partial<DistributionAnnotation> = {},
): DistributionAnnotation => ({
  kind: 'distribution',
  accountId: 'acc1',
  assetId: 'VAS',
  fy: 2026,
  status: 'confirmed',
  updatedAt: '',
  labels: { '13U': 10 },
  capitalGains: { discountedShownAs: 'grossed_up' },
  // As printed: the total of the payments it covers.
  cash: { net: payments.reduce((total, p) => total + Math.abs(p.amount ?? 0), 0) },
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
  cgtRules: {
    version: '2026.1',
    smsfDiscount: 1 / 3,
    withinCategoryLossOrder: 'largest_gain_first',
  },
  cpi: { source: 'abs' },
  carriedLosses: [],
  ...extra,
});

/** One myTax label of a year's result. */
export const label = (r: ReturnType<typeof computeTax>, fy: number, code: string) =>
  r.years.find((y) => y.fy === fy)!.labels.find((l) => l.label === code)!;

/** A full annual tax statement for the year ended 30 June 2026, with its two payments. */
// Year ended 30 June 2026. Attributed = 13U 50 + 13C 70 + 18H 70 + 20E 40 + NANE 5 = 235.
// Paid = cash 200 + 13Q 21 + 20O 4 = 225. Shortfall = 10 (cost base up).
export const statementPaymentA = act({
  type: 'DIVIDEND',
  date: '2026-01-16',
  amount: 120,
  id: 'pA',
});
export const statementPaymentB = act({
  type: 'DIVIDEND',
  date: '2026-07-16',
  amount: 80,
  id: 'pB',
});

export function ammaStatement(
  extra: Partial<DistributionAnnotation> = {},
  payments: TaxActivity[] = [statementPaymentA, statementPaymentB],
): DistributionAnnotation {
  return {
    kind: 'distribution',
    accountId: 'acc1',
    assetId: 'VAS',
    fy: 2026,
    status: 'confirmed',
    sourceDoc: 'annual_statement',
    updatedAt: '2026-08-01T00:00:00Z',
    labels: {
      '13U': 50,
      '13C': 70,
      '13Q': 21,
      '13R': 0,
      '13A': 0,
      '18A': 40,
      '18H': 70,
      '20E': 40,
      '20M': 40,
      '20O': 4,
    },
    capitalGains: {
      discounted: 30,
      discountedShownAs: 'post_discount',
      otherMethod: 10,
      amitGrossUp: 30,
    },
    cash: { gross: 200, tfnWithheld: 0, nonResidentWithheld: 0, net: 200 },
    nane: 5,
    amit: { excess: 0, shortfall: 10 },
    payments: payments.map((p) => ({ activityId: p.id, fingerprint: activityFingerprint(p) })),
    ...extra,
  };
}

/** Settings for the 45-day rule tests: one individual with two accounts, no related payments in FY 2025/26. */
export const holdingSettings = (extra: Partial<Settings> = {}): Settings => ({
  schemaVersion: 1,
  taxpayers: [{ id: 'me', name: 'Me', entity: 'individual' }],
  accounts: [
    { accountId: 'acc1', taxpayerId: 'me', ownershipPct: 100 },
    { accountId: 'acc2', taxpayerId: 'me', ownershipPct: 100 },
  ],
  matching: 'fifo_account',
  amitApportionment: 'record_date_weighted',
  cgtRules: {
    version: '2026.1',
    smsfDiscount: 1 / 3,
    withinCategoryLossOrder: 'largest_gain_first',
  },
  cpi: { source: 'abs' },
  carriedLosses: [],
  relatedPaymentsDeclaration: [{ taxpayerId: 'me', fy: 2026, noneMade: true }],
  ...extra,
});

/** The 45-day test for VAS in acc1, as at 30 June 2027 unless given. */
export const holdingTest = (
  activities: ReturnType<typeof act>[],
  exDate: string,
  extra: { secondary?: boolean; asOf?: string; openingParcels?: OpeningParcel[] } = {},
) =>
  holdingPeriodTest({
    activities,
    accountId: 'acc1',
    assetId: 'VAS',
    exDate,
    asOf: extra.asOf ?? '2027-06-30',
    ...extra,
  });

/** Field names that hold a status (status, amountsStatus, trustCreditStatus ...). */
const isStatusKey = (k: string) => k === 'status' || /^[a-z][A-Za-z]*Status$/.test(k);

/**
 * Statuses with a reasons field of their own (amountsStatus: amountsReasons ...), read on its
 * own by a label or report; every other status is explained by `reasons`.
 */
const OWN_REASONS = new Set([
  'amountsReasons',
  'creditReasons',
  'trustCreditReasons',
  'acquisitionReasons',
  'datesReasons',
]);
const reasonsKeyOf = (statusKey: string) => {
  const own = statusKey.replace(/Status$/, 'Reasons');
  return OWN_REASONS.has(own) ? own : 'reasons';
};

/**
 * The paths of figures that are Needs review without a reason (design spec, "Why a figure needs
 * review"). Inputs are skipped: saved details, activities and Needs data items have no reasons.
 */
export function unexplainedReviews(value: unknown, path = '', seen = new Set<object>()): string[] {
  if (!value || typeof value !== 'object' || seen.has(value)) return [];
  seen.add(value);
  if (Array.isArray(value))
    return value.flatMap((v, i) => unexplainedReviews(v, `${path}[${i}]`, seen));
  const o = value as Record<string, unknown>;
  // Each Needs review status needs its own reasons field, not just some reasons.
  const here = Object.entries(o)
    .filter(([k, v]) => isStatusKey(k) && v === 'needs_review')
    .filter(([k]) => {
      const reasons = o[reasonsKeyOf(k)];
      return !(Array.isArray(reasons) && reasons.length > 0);
    })
    .map(([k]) => `${path || '(root)'}.${k}`);
  return [
    ...here,
    ...Object.entries(o)
      .filter(([k]) => !INPUT_KEYS.has(k))
      .flatMap(([k, v]) => unexplainedReviews(v, `${path}.${k}`, seen)),
  ];
}

/** Keys holding inputs or Needs data items, not figures. */
const INPUT_KEYS = new Set([
  'parcelInput',
  'integrity',
  'issues',
  'reasons',
  'converted',
  'annotation',
  'annotations',
  'statement',
  'activity',
]);
