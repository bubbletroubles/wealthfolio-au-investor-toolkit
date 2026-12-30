// Engine types. No SDK imports: the adapter in src/sdk/ converts SDK rows into these.

import type { IssueCode } from './issue-codes';
import type { ForeignTaxClaim, TrustCreditClaim } from './claim-types';

export type * from './claim-types';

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
  /** Set by convertTrades when the amounts were converted to Australian dollars. */
  converted?: AudConversion;
}

/** How a foreign currency trade was converted to Australian dollars (foreign-currency.ts). */
export interface AudConversion {
  /** The currency it was entered in (GBP for an amount in pence). */
  currency: string;
  /** Australian dollars for one unit of that currency. */
  rate: number;
  /** The rate saved on the trade, or Wealthfolio's daily rate. */
  source: 'trade' | 'wealthfolio';
  /** The day of Wealthfolio's rate, used or compared with. */
  rateDate?: IsoDate;
  /** Wealthfolio's rate for the day, when the trade's own rate was compared with it. */
  marketRate?: number;
  /** Why it isn't confirmed, beyond using Wealthfolio's rate. */
  check?: 'rates_differ' | 'nothing_to_compare' | 'before_rules';
  status: Status;
}

// ---------------------------------------------------------------------------
// Annotations (design spec, "Annotation data model")
// ---------------------------------------------------------------------------

/** The document figures were copied from. 'estimate' means no document yet. */
export type SourceDoc = 'payment_advice' | 'annual_statement' | 'holding_statement' | 'estimate';

/** Fields every saved annotation has. */
export interface SavedBase {
  status: Status;
  /** Document type; the status follows from it ('estimate' → estimated). */
  sourceDoc?: SourceDoc;
  /** Date printed on the document. */
  statementDate?: IsoDate;
  /** Free text from earlier versions; new saves use sourceDoc + statementDate. */
  source?: string;
  notes?: string;
  updatedAt: string;
  /**
   * Set by the engine, never saved: why details whose activity changed need review (the
   * annotation_stale item).
   */
  reasons?: ReviewReason[];
}

export interface AnnotationBase extends SavedBase {
  activityId: string;
  fingerprint: string;
}

export interface DividendAnnotation extends AnnotationBase {
  kind: 'dividend';
  /** Last day of the distribution period: sets the FY of a trust distribution. */
  periodEnd?: IsoDate;
  /** AMIT apportionment weighting, and who a return of capital was paid to. */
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
  /** The other activity of the same dividend, one reinvested and one cash (drp-pairs.ts). */
  pairedWith?: { activityId: string; fingerprint: string };
}

/**
 * How one sale picks its parcels, in place of the portfolio default: a method, or the
 * parcels themselves (specific identification). Either way `picks` records the parcels
 * chosen when it was saved, the record the ATO expects; with a method, the sale is Needs
 * review if the method would now pick other parcels (an earlier activity changed). Empty
 * `picks` with a method: the method picks each time.
 */
export interface ParcelSelection extends AnnotationBase {
  kind: 'parcel_selection';
  method?: MatchingMethod;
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

/**
 * One AMMA (attribution managed investment trust member annual statement) for one
 * holding in one account (HIN) for one income year (design spec,
 * "DistributionAnnotation"). Amounts as printed on the statement.
 */
export interface DistributionAnnotation extends SavedBase {
  kind: 'distribution';
  accountId: string;
  assetId: string;
  /** Income year: 2026 = year ended 30 June 2026. */
  fy: number;
  /** Part A: tax return (supplementary section) labels. */
  labels: Partial<Record<StatementLabel, number>>;
  capitalGains: {
    /** Discounted method gains as printed. */
    discounted?: number;
    /**
     * 'post_discount': the statement shows the gain after the trust's discount and a
     * separate AMIT CGT gross-up line (Vanguard). 'grossed_up': it shows the gain
     * before the discount.
     */
    discountedShownAs: 'post_discount' | 'grossed_up';
    otherMethod?: number;
    amitGrossUp?: number;
  };
  cash: { gross?: number; tfnWithheld?: number; nonResidentWithheld?: number; net?: number };
  /** Non-assessable non-exempt amount. */
  nane?: number;
  /** "Net exempt income". In an attribution total, never in the AMIT balance (s 104-107E(2)). */
  exemptIncome?: number;
  /** "Total foreign income": 20E + 19K, + 20F when that is printed apart. Confirms 20F. */
  foreignTotal?: number;
  /** Part B "Gross Amount" row, Attribution column: 13U + 13C + 18H + 19K + 20E + NANE + exempt. Optional; narrows down a failed check. */
  attributionTotal?: number;
  /** AMIT cost base net amount (s 104-107B); kept separate, never netted. */
  amit: { excess?: number; shortfall?: number };
  /** The Wealthfolio payments this statement covers, with their fingerprints at save time. */
  payments: { activityId: string; fingerprint: string }[];
}

/**
 * Part A labels. 19K is CFC income (from controlled foreign companies), apart from 20E. 20F (Australian franking credits from a New Zealand franking
 * company) appears on a statement whenever the fund received such credits, whoever
 * the issuer. Some issuers print 20E with it inside, others without (see nzCreditInE).
 */
export const STATEMENT_LABELS = [
  '13U',
  '13C',
  '13Q',
  '13R',
  '13A',
  '18A',
  '18H',
  '19K',
  '20E',
  '20M',
  '20O',
  '20F',
] as const;
export type StatementLabel = (typeof STATEMENT_LABELS)[number];

/**
 * A holding's market value per unit just before 1 July 2027 (ITAA 1997 s 112-155):
 * for listed shares and ETFs, the 30 June 2027 close. One per holding, since every
 * parcel of a listed asset takes the same price. Not tied to an activity.
 */
export interface TransitionSnapshot extends SavedBase {
  kind: 'transition_snapshot';
  assetId: string;
  valuePerUnitAud: number;
  valuationSource: 'quote' | 'manual';
  /** Day of the close used: the last trading day on or before 30 June 2027. */
  priceDate: IsoDate;
}

export type Annotation =
  | DividendAnnotation
  | ParcelSelection
  | OpeningParcel
  | DistributionAnnotation
  | TransitionSnapshot;
/**
 * What the add-on remembers about cost base entries in Wealthfolio, by activity ID: those it
 * added, and those the user said are something else (the entry's fingerprint then).
 */
export type AdjustmentRecords = Record<
  string,
  { made?: true; ref?: string; fy?: number; kept?: string }
>;

/** Annotations tied to a single activity. */
export type ActivityAnnotation = DividendAnnotation | ParcelSelection | OpeningParcel;

/** Meaning of an activity's tax field: Wealthfolio core does not say what kind of tax it is. */
export type TaxFieldMeans = 'tfn' | 'foreign' | 'non_resident' | 'none';

export type AssetStructure = 'etf_amit' | 'managed_fund' | 'ordinary_share';

export interface AssetDefaults {
  assetId: string;
  structure: AssetStructure;
  /** Share registry that sends payment advices (id from the UI's list, e.g. 'computershare'). */
  registry?: string;
  /** Fund manager that issues the annual tax statement (e.g. 'vanguard'). */
  issuer?: string;
  frankingPct?: number;
  /** Australian-listed: usually 'tfn'; foreign shares: 'foreign'. */
  taxFieldMeans?: TaxFieldMeans;
  companyTaxRate?: 0.3 | 0.25;
  ammaConventions?: { discountedReportedGrossedUp?: boolean };
  trackPerformance?: boolean;
  notes?: string;
}

export type EntityType = 'individual' | 'super_member_direct' | 'smsf' | 'company' | 'trust';

export interface Taxpayer {
  id: string;
  name: string;
  entity: EntityType;
}

/**
 * How a sale picks its parcels (design spec, "Parcel management"): fifo, oldest first; lifo,
 * newest first; maximise_gain, largest gain before the discount first; minimise_gain,
 * smallest gain before the discount first; minimise_cgt, lowest gain after the discount first.
 */
export type MatchingMethod = 'fifo' | 'lifo' | 'maximise_gain' | 'minimise_gain' | 'minimise_cgt';

/** How a sale's parcels were chosen, as the CGT schedule's matching column shows it. */
export type MatchingLabel =
  | 'FIFO'
  | 'LIFO'
  | 'MAXIMISE_GAIN'
  | 'MINIMISE_GAIN'
  | 'MINIMISE_CGT'
  | 'SPECIFIC';

/**
 * A lock on a taxpayer's sales up to a date (design spec, "Locking past sales"). `holdings`
 * fingerprints each holding's activities up to `through` when it was locked, so a later
 * edit or a backfilled activity in the locked period is noticed.
 */
export interface MatchingLock {
  taxpayerId: string;
  /** Last day locked; null records an unlock. */
  through: IsoDate | null;
  /** When the lock or unlock was made (ISO time). */
  at: string;
  holdings: { assetId: string; hash: string }[];
  /**
   * The parcels and units the locked sales used when locked (one hash per holding, with the
   * years it had locked sales in), so a change from any cause is noticed. Only on the newest
   * entry; missing on locks saved before it was recorded.
   */
  sales?: { assetId: string; hash: string; fys: number[] }[];
}

/**
 * Where the method a sale used was set: the sale itself, its holding (in the sale's account or in
 * all), the portfolio default, or nowhere (FIFO).
 */
export type MethodSource = 'sale' | 'holding_account' | 'holding' | 'portfolio' | 'none';

/** Where a sale's method came from; `insteadOf`: the method set, when it couldn't be used. */
export interface MethodOrigin {
  source: MethodSource;
  /** A gain-based method, while the sale's proceeds are unknown: FIFO was used (effectiveMethod). */
  insteadOf?: MatchingMethod;
}

/** A holding's own default method (design spec, "Matching sales to parcels"). */
export interface HoldingMethod {
  taxpayerId: string;
  assetId: string;
  /** Only sales in this account; missing: every account of the taxpayer's. */
  accountId?: string;
  /** 'default': back to what applies without it. */
  method: MatchingMethod | 'default';
  /** In force from this day until the next entry for the same holding and account. */
  from: IsoDate;
}

export interface Settings {
  schemaVersion: 1;
  taxpayers: Taxpayer[];
  accounts: { accountId: string; taxpayerId: string; ownershipPct: number }[];
  /** Accounts the user has said the owner of; missing until the first setup (accounts.ts). */
  confirmedAccounts?: string[];
  matching: 'fifo_account';
  /**
   * Changes to a taxpayer's default matching method, each in force from `from` (the day it
   * was made) until the next: a change never re-matches sales already reported. Before the
   * first, and when missing: FIFO.
   */
  matchingDefaults?: { taxpayerId: string; method: MatchingMethod; from: IsoDate }[];
  /** Methods for single holdings, ahead of `matchingDefaults`. */
  holdingMatching?: HoldingMethod[];
  /**
   * Locks on matching, newest last: sales on or before `through` keep the methods and parcels
   * they have, for a year already lodged (design spec, "Locking past sales"). The latest entry
   * for a taxpayer is in force; `through: null` records an unlock.
   */
  matchingLocks?: MatchingLock[];
  /**
   * Always record-date weighted. The old 'units_at_30_june' choice is gone: units at 30
   * June are used only when they give the same split (units steady all year).
   */
  amitApportionment: 'record_date_weighted' | 'units_at_30_june';
  cgtRules: {
    version: string;
    smsfDiscount: number;
    withinCategoryLossOrder: 'largest_gain_first' | 'manual';
  };
  cpi: { source: 'abs' | 'manual'; series?: string; table?: { quarter: string; index: number }[] };
  minTaxEstimate?: {
    taxpayerId: string;
    fy: number;
    taxableIncomeAud: number;
    incomeSupportExempt: boolean;
  }[];
  carriedLosses: { taxpayerId: string; fy: number; amountAud: number }[];
  relatedPaymentsDeclaration?: { taxpayerId: string; fy: number; noneMade: boolean }[];
  /**
   * The foreign income tax offset claimed for a year with over $1,000 of foreign tax: $1,000,
   * or the limit the taxpayer worked out (ITAA 1997 s 770-75(2); ATO question 20 Part H).
   * `taxPaidAud` is the foreign tax the answer was given for: if it changes, the answer no
   * longer applies and the year asks again.
   */
  foreignTaxClaim?: ForeignTaxClaim[];
  /**
   * The trust franking credits claimed for a year the holding period rule applies to them
   * (trust-credits.ts). Each keeps the credit it was given for: if one changes, the year asks again.
   */
  trustCreditClaims?: TrustCreditClaim[];
  disclaimerAcceptedAt?: string;
  /**
   * How activities the add-on adds to Wealthfolio are saved: 'draft' (default)
   * waits for approval on Wealthfolio's Activities page; 'posted' counts at once.
   * Either way the user confirms in the add-on first.
   */
  coreActivityStatus?: 'draft' | 'posted';
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export type { IssueCode };

/**
 * Why a figure is Needs review (design spec, "Why a figure needs review"): a Needs data item,
 * a price or exchange rate missing in Wealthfolio, or something the add-on can't work out or
 * doesn't do yet.
 */
export type ReviewReason =
  | { kind: 'issue'; issue: Issue }
  | { kind: 'no_price'; assetId: string; date: IsoDate; message: string }
  // assetId: the holding it is about, so a total lists it once per holding, grouped by holding.
  | { kind: 'no_rate'; currency: string; date: IsoDate; message: string; assetId?: string }
  | { kind: 'no_fix'; message: string; assetId?: string };

export interface Issue {
  code: IssueCode;
  activityId?: string;
  assetId?: string | null;
  /** For annotation_stale / annotation_orphaned: the annotation's storage key. */
  annotationKey?: string;
  /** For statement issues. */
  accountId?: string;
  /** For issues about one taxpayer's year as a whole (not tied to an account). */
  taxpayerId?: string;
  fy?: number;
  /** For trust_statement_missing: a statement saved under another account covers these payments. */
  savedElsewhere?: boolean;
  /** For amit_adjustment_no_statement: the entry in words, and its fingerprint now. */
  entry?: string;
  entryFingerprint?: string;
  /** For foreign_tax_over_limit: the year's foreign tax paid. */
  amountAud?: number;
  message: string;
}

export interface CostAdjustment {
  activityId: string;
  /** The activity's date in Wealthfolio. */
  date: IsoDate;
  /**
   * When the adjustment takes effect, if not on `date`: an AMIT cost base adjustment is
   * made at the end of the fund's income year, or just before an earlier CGT event
   * (s 104-107B(4)), whenever it is posted.
   */
  effective?: IsoDate;
  /** Positive raises the cost base (AMIT shortfall), negative lowers it (return of capital). */
  amountAud: number;
  /**
   * The full reduction, when the cost base stopped it at nil (amountAud is what applied).
   * The cost base reset at 30 June 2027 takes the full amount (s 112-155(2), s 112-175(2)).
   */
  requestedAud?: number;
  status: Status;
  reasons?: ReviewReason[];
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
  /** Transfers the parcel came through to this account, in order: each transfer out, then its transfer in. */
  via: string[];
  /** Splits since the parcel was acquired, in order; units are already multiplied by them. */
  splits?: { date: IsoDate; ratio: number }[];
  /** How the purchase was converted, when it was in a foreign currency. */
  converted?: AudConversion;
  status: Status;
  /** Why it needs review, while it does (design spec, "Why a figure needs review"). */
  reasons?: ReviewReason[];
}

/**
 * A CGT event from 1 July 2027, split into the categories of s 102-6. Shares and units are never
 * residential dwellings, so each part is non-residential. The line's gainOrLoss is the two
 * added together.
 */
export interface Post2027Parts {
  /**
   * The deferred gain (positive) or loss (negative) from the deemed sale at 30 June 2027
   * (s 112-155, s 112-160): a deferred non-residential capital gain (s 102-6(3)). Null when
   * there was no deemed sale, or the 30 June 2027 value isn't recorded.
   */
  deferred: number | null;
  /** The deferred gain is a discount capital gain: 12 months from purchase to the sale (s 112-160(3)(a)(ii), (c)). */
  deferredDiscountable: boolean;
  /** The 30 June 2027 value of the units sold, when it was used. */
  transitionValue: number | null;
  /** The gain or loss from 1 July 2027 (or from purchase, if bought later): a non-residential capital gain (s 102-6(1)). */
  gain: number;
  /** The cost base that gain is worked from: the 30 June 2027 value, or the purchase cost, with later changes, indexed. */
  costBase: number;
  /** The indexation factor for the first amount of that cost base (s 960-275(1B)); null when not indexed. */
  indexationFactor: number | null;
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
  /** The parcel's transfers to the account it was sold in (Parcel.via); missing when none. */
  via?: string[];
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
  /** How the sale's parcels were chosen; null for an E10 line not made at a sale (no parcels were matched). */
  matching: MatchingLabel | null;
  /** Where that method was set; missing when `matching` is null. */
  matchingFrom?: MethodOrigin;
  /** An E10 line made just before a sale (its activityId is the adjustment's): that sale's activity. */
  atSale?: string;
  /**
   * A return of capital paid after the units were sold (CGT event C2; its activityId is the
   * payment's): that sale's activity, and the ex-date the right to be paid dates from.
   */
  paidAfterSale?: { saleId: string; exDate: IsoDate };
  /**
   * A sale line's cost base changes for the units sold, as the parcel had them at the sale
   * (AMIT shares applied just before it included), and the parcel's splits: what the split of
   * a gain at 30 June 2027 reads (design spec, "CGT changes from 1 July 2027").
   */
  adjustments?: CostAdjustment[];
  splits?: { date: IsoDate; ratio: number }[];
  /** The first quarter whose CPI figure indexing this line needs and the add-on lacks. */
  cpiMissing?: string;
  /** For a CGT event from 1 July 2027: its gains by category (design spec, "CGT changes from 1 July 2027"). */
  post2027?: Post2027Parts;
  status: Status;
  reasons?: ReviewReason[];
  notes: string[];
}

export interface ParcelResult {
  parcels: Parcel[];
  disposals: Disposal[];
  issues: Issue[];
  /** Holdings open at the end of 30 June 2027, with the account holding them then. */
  heldAtTransition: { accountId: string; assetId: string; symbol: string | null }[];
  /** Each sale's parcels to choose from: what its account held just before it (design spec, "Parcel management"). */
  salePools: Record<string, SalePool>;
}

/** The open parcels a sale could use, and what it sold. */
export interface SalePool {
  activityId: string;
  accountId: string;
  assetId: string;
  date: IsoDate;
  units: number;
  /** Capital proceeds per unit, net of brokerage. Null when the sale has no price or amount. */
  proceedsPerUnit: number | null;
  /** The taxpayer's CGT discount for this sale (s 115-100); 0 from 1 July 2027 for individuals and trusts. */
  discountRate: number;
  /** Whether the sale can get the discount (SaleContext.keepsDiscount). */
  keepsDiscount: boolean;
  /** Whether units held on 30 June 2027 make a deferred gain at this sale (s 112-155). */
  deemedSale: boolean;
  /** The account's open parcels just before the sale, oldest first, each cost base including its share of any AMIT change applied just before the sale. */
  parcels: Parcel[];
  /** How the parcels were chosen this time. */
  matching: MatchingLabel;
  /** Per parcel: the E10 gain per unit it makes just before the sale (SaleContext.excess). */
  excess: Record<string, { perUnit: number; taxablePerUnit: number }>;
  /** Whether that came from a choice saved for this sale, rather than the portfolio default. */
  chosenForSale: boolean;
  /** Whether the sale uses the parcels saved for it (they still fit); false when it has none. */
  savedPicksFit?: boolean;
  /** Used when the sale has no selection (defaultFor: the holding's, the portfolio's, else FIFO). */
  defaultMethod: MatchingMethod;
  /** Where that default was set. */
  defaultFrom: MethodOrigin;
}
