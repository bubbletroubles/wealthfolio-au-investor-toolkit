// Engine types. No SDK imports: the adapter in src/sdk/ converts SDK rows into these.

/** Calendar date as YYYY-MM-DD, already converted to the taxpayer's local day. */
export type IsoDate = string;

/** Every figure carries one of these (design spec, "Every figure shows where it came from"). */
export type Status = 'confirmed' | 'estimated' | 'needs_review';

export type ActivityKind =
  | 'BUY'
  | 'SELL'
  | 'SPLIT'
  | 'DIVIDEND'
  | 'INTEREST'
  | 'DEPOSIT'
  | 'WITHDRAWAL'
  | 'TRANSFER_IN'
  | 'TRANSFER_OUT'
  | 'FEE'
  | 'TAX'
  | 'CREDIT'
  | 'ADJUSTMENT'
  | 'UNKNOWN';

/**
 * A POSTED activity, normalised by the adapter: numbers parsed, date as a local
 * calendar day, effective type (user override applied).
 */
export interface TaxActivity {
  id: string;
  accountId: string;
  assetId: string | null;
  symbol: string | null;
  type: ActivityKind;
  subtype: string | null;
  date: IsoDate;
  quantity: number | null;
  unitPrice: number | null;
  amount: number | null;
  fee: number | null;
  tax: number | null;
  currency: string;
  fxRate: number | null;
  sourceGroupId: string | null;
  /** For a stable order between activities on the same day. */
  createdAt: string;
  notes: string | null;
}

// ---------------------------------------------------------------------------
// Annotations (design spec, "Annotation data model")
// ---------------------------------------------------------------------------

export interface AnnotationBase {
  activityId: string;
  fingerprint: string;
  status: Status;
  source?: string;
  notes?: string;
  updatedAt: string;
}

export interface DividendAnnotation extends AnnotationBase {
  kind: 'dividend';
  /** Last day of the distribution period: sets the FY of a trust distribution. */
  periodEnd?: IsoDate;
  /** AMIT apportionment weighting. */
  recordDate?: IsoDate;
  exDate?: IsoDate;
  frankedAud?: number;
  unfrankedAud?: number;
  /** From the statement. Blank: calculated from the franked amount at the company tax rate. */
  frankingCreditAud?: number;
  companyTaxRate?: 0.3 | 0.25;
  /** What the activity's tax field holds; else AssetDefaults.taxFieldMeans. */
  taxFieldMeans?: TaxFieldMeans;
  /** Defaults to the activity's tax field when taxFieldMeans is 'tfn'. */
  tfnWithheldAud?: number;
  takenAs: 'cash' | 'drp';
  drpUnits?: number;
  drpPrice?: number;
  drpResidualAud?: number;
  relatedPayment?: 'none' | 'made' | 'unknown';
}

export interface ParcelSelection extends AnnotationBase {
  kind: 'parcel_selection';
  picks: { parcelId: string; units: number }[];
}

export interface OpeningParcel extends AnnotationBase {
  kind: 'opening_parcel';
  /** Id of the parcel this creates; also the storage key suffix. */
  parcelId: string;
  acquired: IsoDate;
  costBaseAud: number;
  units: number;
}

export type Annotation = DividendAnnotation | ParcelSelection | OpeningParcel;

/** Meaning of an activity's tax field: Wealthfolio core does not say what kind of tax it is. */
export type TaxFieldMeans = 'tfn' | 'foreign' | 'non_resident' | 'none';

export type AssetStructure = 'etf_amit' | 'managed_fund' | 'ordinary_share';

export interface AssetDefaults {
  assetId: string;
  structure: AssetStructure;
  registry?: string;
  frankingPct?: number;
  /** Australian-listed: usually 'tfn'; foreign shares: 'foreign'. */
  taxFieldMeans?: TaxFieldMeans;
  companyTaxRate?: 0.3 | 0.25;
  ammaConventions?: { discountedReportedGrossedUp?: boolean; l20EIncludesNzCredit?: boolean };
  trackPerformance?: boolean;
  notes?: string;
}

export type EntityType = 'individual' | 'super_member_direct' | 'smsf' | 'company' | 'trust';

export interface Taxpayer {
  id: string;
  name: string;
  entity: EntityType;
}

export interface Settings {
  schemaVersion: 1;
  taxpayers: Taxpayer[];
  accounts: { accountId: string; taxpayerId: string; ownershipPct: number }[];
  matching: 'fifo_account';
  amitApportionment: 'record_date_weighted' | 'units_at_30_june';
  cgtRules: { version: string; smsfDiscount: number; withinCategoryLossOrder: 'largest_gain_first' | 'manual' };
  cpi: { source: 'abs' | 'manual'; series?: string; table?: { quarter: string; index: number }[] };
  minTaxEstimate?: { taxpayerId: string; fy: number; taxableIncomeAud: number; incomeSupportExempt: boolean }[];
  carriedLosses: { taxpayerId: string; fy: number; amountAud: number }[];
  relatedPaymentsDeclaration?: { taxpayerId: string; fy: number; noneMade: boolean }[];
  disclaimerAcceptedAt?: string;
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export type IssueCode =
  | 'oversold'
  | 'missing_opening_parcel'
  | 'opening_parcel_units_mismatch'
  | 'transfer_unpaired'
  | 'transfer_between_taxpayers'
  | 'split_without_ratio'
  | 'bad_parcel_selection'
  | 'cost_adjustment_without_parcels'
  | 'amit_apportionment_estimated'
  | 'post_2027_rules_required'
  | 'leap_day_anniversary'
  | 'non_aud_currency'
  | 'dividend_without_franking'
  | 'trust_distribution_without_period_end'
  | 'tax_field_unknown'
  | 'asset_structure_unknown'
  | 'annotation_stale'
  | 'annotation_orphaned';

export interface Issue {
  code: IssueCode;
  activityId?: string;
  assetId?: string | null;
  /** For annotation_stale / annotation_orphaned: the annotation's storage key. */
  annotationKey?: string;
  message: string;
}

export interface CostAdjustment {
  activityId: string;
  date: IsoDate;
  /** Positive raises the cost base (AMIT shortfall), negative lowers it (return of capital). */
  amountAud: number;
  status: Status;
}

export interface Parcel {
  id: string;
  accountId: string;
  assetId: string;
  symbol: string | null;
  /** Contract (trade) date: sets the CGT event date and the 12-month test. */
  acquired: IsoDate;
  /** Units still open. */
  units: number;
  /** Units when the parcel was created, after splits. */
  originalUnits: number;
  /** Cost base of the open units. */
  costBase: number;
  /** Reduced cost base of the open units (s 110-55). */
  reducedCostBase: number;
  adjustments: CostAdjustment[];
  sourceActivityId: string;
  status: Status;
}

export type DisposalKind = 'sale' | 'capital_return_excess';

/** One parcel's part in a CGT event: one CGT schedule line. */
export interface Disposal {
  activityId: string;
  kind: DisposalKind;
  accountId: string;
  assetId: string;
  symbol: string | null;
  parcelId: string;
  acquired: IsoDate;
  disposed: IsoDate;
  units: number;
  proceeds: number;
  costBase: number;
  reducedCostBase: number;
  /** Positive gain, negative loss, zero when proceeds fall between the two bases. */
  gainOrLoss: number;
  heldDays: number;
  discountEligible: boolean;
  matching: 'FIFO' | 'SPECIFIC';
  status: Status;
  notes: string[];
}

export interface ParcelResult {
  parcels: Parcel[];
  disposals: Disposal[];
  issues: Issue[];
}
