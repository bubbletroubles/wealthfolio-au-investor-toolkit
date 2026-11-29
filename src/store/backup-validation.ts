import { annotationKeyOf } from '../engine/keys';
import { STATEMENT_LABELS, type Annotation } from '../engine/types';

type Check = (value: unknown) => boolean;
type RecordValue = Record<string, unknown>;

export const isRecord = (value: unknown): value is RecordValue =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const string: Check = (v) => typeof v === 'string';
const number: Check = (v) => typeof v === 'number' && Number.isFinite(v);
const boolean: Check = (v) => typeof v === 'boolean';
const oneOf = (...choices: (string | number)[]): Check => (v) => choices.some((choice) => choice === v);
const optional = (check: Check): Check => (v) => v === undefined || check(v);
const list = (check: Check): Check => (v) => Array.isArray(v) && v.every(check);
const fields = (shape: Record<string, Check>): Check =>
  (v) => isRecord(v) && Object.entries(shape).every(([key, check]) => check(v[key]));
const strings = (...keys: string[]) => Object.fromEntries(keys.map((key) => [key, string]));
const amounts = (...keys: string[]) => Object.fromEntries(keys.map((key) => [key, optional(number)]));

const taxField = optional(oneOf('tfn', 'foreign', 'non_resident', 'none'));
const companyRate = optional(oneOf(0.3, 0.25));
const activity = strings('activityId', 'fingerprint');
const saved = fields({
  status: oneOf('confirmed', 'estimated', 'needs_review'),
  updatedAt: string,
  sourceDoc: optional(oneOf('payment_advice', 'annual_statement', 'holding_statement', 'estimate')),
  source: optional(string),
  statementDate: optional(string),
  notes: optional(string),
});
const annotationKinds = {
  dividend: fields({
    ...activity,
    takenAs: oneOf('cash', 'drp'),
    periodEnd: optional(string),
    recordDate: optional(string),
    exDate: optional(string),
    ...amounts('frankedAud', 'unfrankedAud', 'frankingCreditAud', 'tfnWithheldAud', 'drpUnits', 'drpPrice', 'drpResidualAud'),
    companyTaxRate: companyRate,
    taxFieldMeans: taxField,
    relatedPayment: optional(oneOf('none', 'made', 'unknown')),
  }),
  parcel_selection: fields({ ...activity, picks: list(fields({ parcelId: string, units: number })) }),
  opening_parcel: fields({ ...activity, ...strings('parcelId', 'acquired'), costBaseAud: number, units: number }),
  distribution: fields({
    ...strings('accountId', 'assetId'),
    fy: Number.isSafeInteger,
    labels: fields(amounts(...STATEMENT_LABELS)),
    capitalGains: fields({
      ...amounts('discounted', 'otherMethod', 'amitGrossUp'),
      discountedShownAs: oneOf('post_discount', 'grossed_up'),
    }),
    cash: fields(amounts('gross', 'tfnWithheld', 'nonResidentWithheld', 'net')),
    ...amounts('nane', 'attributionTotal'),
    amit: fields(amounts('excess', 'shortfall')),
    payments: list(fields(activity)),
  }),
};

export function validAnnotation(key: string, value: unknown): boolean {
  if (!isRecord(value) || typeof value.kind !== 'string' || !Object.hasOwn(annotationKinds, value.kind)) return false;
  return saved(value) && annotationKinds[value.kind as keyof typeof annotationKinds](value)
    && key === annotationKeyOf(value as unknown as Annotation);
}

const taxpayerYear = { taxpayerId: string, fy: Number.isSafeInteger };
export const validSettings = fields({
  schemaVersion: oneOf(1),
  taxpayers: list(fields({
    ...strings('id', 'name'),
    entity: oneOf('individual', 'super_member_direct', 'smsf', 'company', 'trust'),
    residency: optional(oneOf('resident', 'foreign_resident')),
  })),
  accounts: list(fields({ ...strings('accountId', 'taxpayerId'), ownershipPct: number })),
  matching: oneOf('fifo_account'),
  amitApportionment: oneOf('record_date_weighted', 'units_at_30_june'),
  cgtRules: fields({ version: string, smsfDiscount: number, withinCategoryLossOrder: oneOf('largest_gain_first', 'manual') }),
  cpi: fields({ source: oneOf('abs', 'manual'), series: optional(string), table: optional(list(fields({ quarter: string, index: number }))) }),
  minTaxEstimate: optional(list(fields({ ...taxpayerYear, taxableIncomeAud: number, incomeSupportExempt: boolean }))),
  carriedLosses: list(fields({ ...taxpayerYear, amountAud: number })),
  relatedPaymentsDeclaration: optional(list(fields({ ...taxpayerYear, noneMade: boolean }))),
  disclaimerAcceptedAt: optional(string),
  coreActivityStatus: optional(oneOf('draft', 'posted')),
});

const assetDefaults = fields({
  assetId: string,
  structure: oneOf('etf_amit', 'managed_fund', 'ordinary_share'),
  registry: optional(string),
  issuer: optional(string),
  frankingPct: optional(number),
  taxFieldMeans: taxField,
  companyTaxRate: companyRate,
  ammaConventions: optional(fields({ discountedReportedGrossedUp: optional(boolean), l20EIncludesNzCredit: optional(boolean) })),
  trackPerformance: optional(boolean),
  notes: optional(string),
});

export const validAssetDefaults = (key: string, value: unknown): boolean =>
  isRecord(value) && key === value.assetId && assetDefaults(value);

export const validAcknowledgement = fields({ acceptedAt: string, textVersion: Number.isSafeInteger });
