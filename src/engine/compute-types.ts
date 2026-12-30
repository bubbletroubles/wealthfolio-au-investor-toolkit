// What computeTax takes and returns (moved out of compute.ts to keep it under 600 lines).
import type { UnknownOwners } from './new-accounts';
import type { NetCapitalGainResult } from './cgt';
import type { Post2027Context } from './cgt-2027-sales';
import type { IncomeLine } from './franking';
import type { ForeignExchange } from './foreign-currency';
import type { IntegrityResult } from './integrity';
import type { LabelLine } from './labels';
import type { ParcelInput } from './parcels';
import type { StatementResult } from './statements';
import type { TransitionHolding } from './transition';
import type {
  AdjustmentRecords,
  Annotation,
  AssetDefaults,
  Disposal,
  IsoDate,
  Issue,
  Parcel,
  ReviewReason,
  SalePool,
  Settings,
  Status,
  TaxActivity,
  Taxpayer,
  TrustCreditClaim,
} from './types';

export interface ComputeInput {
  activities: TaxActivity[];
  annotations: Annotation[];
  assetDefaults: AssetDefaults[];
  settings?: Settings;
  fyStart?: string;
  /**
   * Activity fingerprint used at save time. When given, annotations are checked
   * for stale and orphaned entries (design spec, "Integrity").
   */
  fingerprint?: (a: TaxActivity) => string;
  /** DRAFT activities in Wealthfolio (never counted), to tell whether an AMIT adjustment is already drafted. */
  draftActivities?: TaxActivity[];
  /** Cost base entries the add-on added, or was told are something else. */
  adjustmentRecords?: AdjustmentRecords;
  /** Account names, for messages that say where something went. */
  accountNames?: Record<string, string>;
  /** Exchange rates for foreign currency trades; without them amounts stay as entered, Needs review. */
  fx?: ForeignExchange;
  /** Today (YYYY-MM-DD): a 45-day window that hasn't closed can still change. Default: the latest activity date. */
  asOf?: string;
  /** CPI index numbers by quarter; the bundled table unless a test gives its own. */
  cpi?: Readonly<Record<string, number>>;
}

export interface TaxYearResult {
  taxpayer: Taxpayer;
  fy: number;
  disposals: Disposal[];
  cgt: NetCapitalGainResult;
  income: IncomeLine[];
  interest: {
    activityId: string;
    accountId: string;
    date: string;
    amountAud: number;
    tfnWithheldAud: number;
    status: Status;
    reasons?: ReviewReason[];
  }[];
  labels: LabelLine[];
  statements: StatementResult[];
  /**
   * Status of the trust franking credits (13Q, 20F) after the holding period and related
   * payments rules (trustFrankingStatus); undefined when there are none.
   */
  trustCreditStatus?: Status;
  /** Why the trust franking credits need review, while they do. */
  trustCreditReasons?: ReviewReason[];
  /** What the taxpayer claims of the trust franking credits, given for the credits as they are now. */
  trustCreditClaim?: TrustCreditClaim;
  issues: Issue[];
  status: Status;
}

export interface ComputeResult {
  parcels: Parcel[];
  years: TaxYearResult[];
  statements: StatementResult[];
  issues: Issue[];
  integrity: IntegrityResult;
  /** Holdings that need (or have) a 30 June 2027 value. */
  transition: TransitionHolding[];
  /** Each sale's parcels to choose from (design spec, "Parcel management"). */
  salePools: Record<string, SalePool>;
  /** The ex-date of each payment whose details give it, or its record date (paymentExDates). */
  exDates: Map<string, IsoDate>;
  /** What the parcels were built from, so a parcel choice can be previewed (previewSale). */
  parcelInput: ParcelInput;
  /**
   * Everything done to a sale's lines once its parcels are matched (statements, locks, the
   * rules from 1 July 2027, new accounts), so a preview ends with the status the saved sale will.
   */
  reviewSale: (lines: Disposal[]) => Disposal[];
  /** The rules for CGT events from 1 July 2027 as applied. */
  post2027: Post2027Context;
  /** New accounts a holding's figures wait on, worked out over every account (new-accounts.ts). */
  ownersOf: UnknownOwners;
}
