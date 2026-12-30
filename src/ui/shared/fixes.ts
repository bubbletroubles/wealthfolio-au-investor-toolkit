// What fixes a Needs data item and where (design spec, "Why a figure needs review"), shared by
// Needs data and the panel that says why a figure needs review.
import {
  isCapitalReturn,
  type Issue,
  type IssueCode,
  type Status,
  type TaxActivity,
} from '../../engine';
import type { StatementTarget } from './navigation';

/** Group titles for the Needs data inbox (design spec, "UI and screens"). */
export const INBOX_TITLES: Record<IssueCode, string> = {
  oversold: 'Sales and transfers out of more units than the account holds',
  transfer_unpaired: 'Transfers out with no matching transfer in',
  transfer_between_taxpayers: 'Transfers between accounts of different taxpayers',
  transfer_split_mismatch: 'Transfers whose units don’t match a split made on the way',
  split_without_ratio: 'Splits with no usable ratio',
  cost_adjustment_without_parcels: 'Cost base changes with no units to apply to',
  cost_base_unknown: 'Purchases with no price or amount',
  proceeds_unknown: 'Sales with no price or amount',
  asset_structure_unknown: 'Holdings without a type (company share, ETF or managed fund)',
  dividend_without_franking: 'Dividends without franking details',
  dividend_amounts_mismatch: 'Dividends whose franked and unfranked amounts don’t add up',
  franking_credit_mismatch: 'Dividends whose franking credit doesn’t fit the franked amount',
  trust_distribution_without_period_end:
    'Trust distributions that may belong to the year before (period end needed)',
  tax_field_unknown: 'Payments with tax withheld of an unknown kind',
  tax_field_inferred: 'Payments with tax taken out: confirm what it was',
  trust_statement_missing: 'Annual tax statements (AMMA) not entered',
  statement_net_cash_missing: 'Annual tax statements with no net cash entered',
  statement_foreign_total_missing: 'Annual tax statements with no total foreign income entered',
  statement_does_not_add_up: 'Annual tax statements whose figures don’t add up',
  statement_payments_changed: 'Annual tax statements whose payments changed in Wealthfolio',
  amit_adjustment_not_posted: 'AMIT cost base changes not yet in Wealthfolio',
  annotation_stale: 'Saved details for activities changed in Wealthfolio',
  annotation_orphaned: 'Saved details for activities that no longer exist',
  ex_date_missing: 'Dividends needing an ex-dividend date (45-day holding period rule)',
  related_payments_undeclared: 'Years with no answer on related payments (franking credits)',
  related_payment_unsure: 'Dividends with related payments marked "Not sure"',
  trust_credits_over_threshold:
    'ETF and managed fund franking credits the 45-day rule applies to: say what you can claim',
  foreign_tax_over_limit: 'Years with over $1,000 of foreign tax (offset limit to work out)',
  statement_20f_unconfirmed: 'Annual tax statements whose 20F no check confirms',
  holding_period_no_units: 'Dividends with no units held on the ex-dividend date',
  dividend_without_holding:
    'Dividends with no holding in Wealthfolio (the 45-day rule can’t be checked)',
  amit_apportionment_estimated:
    'AMIT cost base changes for a year with no distributions in that account',
  record_date_missing: 'Trust distributions needing a record date (units changed during the year)',
  missing_opening_parcel: 'Transfers in with no purchase history: add opening parcels',
  opening_parcel_units_mismatch: 'Opening parcels that don’t add up to the units transferred in',
  non_aud_currency: 'Amounts in a foreign currency that are not converted',
  fx_rate_check: 'Foreign currency trades whose exchange rate needs checking',
  transition_value_missing: '30 June 2027 values not recorded (Parcels)',
  cpi_missing: 'Sales waiting on a CPI figure: check for an add-on update',
  cost_adjustment_by_units: 'Cost base changes on holdings not set as an ETF or managed fund',
  return_without_units: 'Returns of capital with no units to share them between',
  return_record_date_missing: 'Returns of capital needing a record date or ex-date',
  amit_adjustment_unmatched: 'AMIT cost base changes not matched to an annual tax statement',
  amit_adjustment_no_statement:
    'AMIT cost base changes in Wealthfolio that no annual tax statement says',
  amit_share_unapplied:
    'AMIT cost base changes with a share on units transferred out with no transfer in',
  amit_ex_date_estimated:
    'Trust distributions needing an ex-date (units changed just before the record date)',
  bad_parcel_selection: 'Sales whose chosen parcels no longer fit: choose them again',
  parcel_choice_changed: 'Sales whose method would now pick other parcels: check and save again',
  amit_record_dates_missing: 'Sales waiting on record dates for that year’s AMIT cost base change',
  locked_sales_changed: 'Locked sales whose transactions changed: check them, then lock again',
  account_new: 'New accounts: say whose tax return they belong to',
  account_owner_unknown: 'Accounts that may be in the wrong person’s tax return',
};

/** What an item is about, shown on its row in Needs data. */
export type IssueCategory =
  | 'accounts'
  | 'holdings'
  | 'payments'
  | 'statements'
  | 'parcels'
  | 'prices'
  | 'saved'
  | 'year';

/**
 * Each kind of item's category, and the status it leaves a figure with until it is fixed ('none'
 * when it touches no figure). Every code is here, so a new one can't be left out.
 */
export const ISSUE_KINDS: Record<
  IssueCode,
  { category: IssueCategory; leaves: Exclude<Status, 'confirmed'> | 'none' }
> = {
  account_new: { category: 'accounts', leaves: 'none' },
  account_owner_unknown: { category: 'accounts', leaves: 'needs_review' },
  asset_structure_unknown: { category: 'holdings', leaves: 'needs_review' },
  dividend_without_franking: { category: 'payments', leaves: 'needs_review' },
  dividend_amounts_mismatch: { category: 'payments', leaves: 'needs_review' },
  franking_credit_mismatch: { category: 'payments', leaves: 'needs_review' },
  trust_distribution_without_period_end: { category: 'payments', leaves: 'estimated' },
  tax_field_unknown: { category: 'payments', leaves: 'needs_review' },
  tax_field_inferred: { category: 'payments', leaves: 'estimated' },
  ex_date_missing: { category: 'payments', leaves: 'needs_review' },
  related_payment_unsure: { category: 'payments', leaves: 'needs_review' },
  holding_period_no_units: { category: 'payments', leaves: 'needs_review' },
  dividend_without_holding: { category: 'payments', leaves: 'needs_review' },
  record_date_missing: { category: 'payments', leaves: 'needs_review' },
  amit_ex_date_estimated: { category: 'payments', leaves: 'estimated' },
  trust_statement_missing: { category: 'statements', leaves: 'needs_review' },
  statement_net_cash_missing: { category: 'statements', leaves: 'needs_review' },
  statement_foreign_total_missing: { category: 'statements', leaves: 'needs_review' },
  statement_does_not_add_up: { category: 'statements', leaves: 'needs_review' },
  statement_payments_changed: { category: 'statements', leaves: 'needs_review' },
  statement_20f_unconfirmed: { category: 'statements', leaves: 'needs_review' },
  oversold: { category: 'parcels', leaves: 'needs_review' },
  missing_opening_parcel: { category: 'parcels', leaves: 'needs_review' },
  opening_parcel_units_mismatch: { category: 'parcels', leaves: 'needs_review' },
  transfer_unpaired: { category: 'parcels', leaves: 'needs_review' },
  transfer_between_taxpayers: { category: 'parcels', leaves: 'needs_review' },
  transfer_split_mismatch: { category: 'parcels', leaves: 'needs_review' },
  split_without_ratio: { category: 'parcels', leaves: 'needs_review' },
  bad_parcel_selection: { category: 'parcels', leaves: 'needs_review' },
  parcel_choice_changed: { category: 'parcels', leaves: 'needs_review' },
  locked_sales_changed: { category: 'parcels', leaves: 'needs_review' },
  cost_adjustment_without_parcels: { category: 'parcels', leaves: 'needs_review' },
  cost_adjustment_by_units: { category: 'parcels', leaves: 'estimated' },
  return_without_units: { category: 'parcels', leaves: 'needs_review' },
  return_record_date_missing: { category: 'parcels', leaves: 'estimated' },
  amit_adjustment_not_posted: { category: 'parcels', leaves: 'needs_review' },
  amit_adjustment_unmatched: { category: 'parcels', leaves: 'estimated' },
  amit_adjustment_no_statement: { category: 'parcels', leaves: 'needs_review' },
  // Named for what it would be with record dates; without any it is Needs review (parcel-reasons.ts).
  amit_apportionment_estimated: { category: 'parcels', leaves: 'needs_review' },
  amit_share_unapplied: { category: 'parcels', leaves: 'needs_review' },
  amit_record_dates_missing: { category: 'parcels', leaves: 'needs_review' },
  transition_value_missing: { category: 'parcels', leaves: 'needs_review' },
  cpi_missing: { category: 'prices', leaves: 'estimated' },
  cost_base_unknown: { category: 'prices', leaves: 'needs_review' },
  proceeds_unknown: { category: 'prices', leaves: 'needs_review' },
  non_aud_currency: { category: 'prices', leaves: 'needs_review' },
  fx_rate_check: { category: 'prices', leaves: 'needs_review' },
  annotation_stale: { category: 'saved', leaves: 'needs_review' },
  annotation_orphaned: { category: 'saved', leaves: 'none' },
  related_payments_undeclared: { category: 'year', leaves: 'needs_review' },
  trust_credits_over_threshold: { category: 'year', leaves: 'needs_review' },
  foreign_tax_over_limit: { category: 'year', leaves: 'needs_review' },
};

/** As on Wealthfolio's Data Health: a warning makes a figure Needs review, the rest are info. */
export type Severity = 'warning' | 'info';
export const severityOf = (code: IssueCode): Severity =>
  ISSUE_KINDS[code].leaves === 'needs_review' ? 'warning' : 'info';

/** Codes fixed in the dividend editor. */
export const DIVIDEND_CODES = new Set<IssueCode>([
  'asset_structure_unknown',
  'dividend_without_franking',
  'dividend_amounts_mismatch',
  'franking_credit_mismatch',
  'trust_distribution_without_period_end',
  'tax_field_unknown',
  'tax_field_inferred',
  'annotation_stale',
  'ex_date_missing',
  'holding_period_no_units',
  'related_payment_unsure',
  'record_date_missing',
  'amit_ex_date_estimated',
]);

/** Codes fixed in the statement form, which takes its payments' record dates too. */
export const STATEMENT_CODES = new Set<IssueCode>([
  'trust_statement_missing',
  'statement_does_not_add_up',
  'statement_net_cash_missing',
  'statement_foreign_total_missing',
  'statement_payments_changed',
  'statement_20f_unconfirmed',
  'amit_record_dates_missing',
  'amit_adjustment_unmatched',
  'amit_adjustment_no_statement',
]);

/**
 * Codes put right in Wealthfolio, on the transaction itself: something it should say is missing or
 * wrong. Also a second way to fix a few that are usually fixed here.
 */
export const WEALTHFOLIO_CODES = new Set<IssueCode>([
  'oversold',
  'transfer_unpaired',
  'transfer_between_taxpayers',
  'transfer_split_mismatch',
  'split_without_ratio',
  'cost_adjustment_without_parcels',
  'cost_adjustment_by_units',
  'return_without_units',
  'cost_base_unknown',
  'proceeds_unknown',
  'non_aud_currency',
  'fx_rate_check',
  'dividend_without_holding',
  'holding_period_no_units',
  'amit_apportionment_estimated',
  'amit_share_unapplied',
  'amit_adjustment_no_statement',
]);

/** A fix that opens somewhere: a sheet, the statement editor, Settings, or Needs data on the item. */
export type Fix =
  | { kind: 'dividend'; activityId: string }
  | { kind: 'opening'; activityId: string }
  | { kind: 'return'; activityId: string }
  | { kind: 'activity'; activityId: string }
  | { kind: 'parcels'; saleId: string }
  | { kind: 'statement'; target: StatementTarget }
  /** On this taxpayer's cards. */
  | { kind: 'settings'; taxpayerId?: string }
  /** The holding whose 30 June 2027 value is needed. */
  | { kind: 'transition'; assetId?: string | null }
  /** Wealthfolio's Add-ons settings, where a newer version is installed. */
  | { kind: 'addons' }
  | { kind: 'inbox'; key?: string };

/** A button that opens a fix: what it says, and what it opens. */
export interface FixButton {
  label: string;
  fix: Fix;
}

/** Fixed by answering in place or a button with its own action, not by opening somewhere. */
export const INLINE_CODES = new Set<IssueCode>([
  'amit_adjustment_not_posted',
  'annotation_orphaned',
  'related_payments_undeclared',
  'foreign_tax_over_limit',
  'trust_credits_over_threshold',
]);

/** The buttons that open one item's fix, as its row in Needs data shows them. */
export function fixesFor(i: Issue, a: TaxActivity | undefined): FixButton[] {
  const code = i.code;
  const buttons: FixButton[] = [];
  const statement =
    (STATEMENT_CODES.has(code) ||
      // Said by the statement itself while its change isn't in Wealthfolio.
      (code === 'amit_apportionment_estimated' && i.annotationKey != null)) &&
    i.accountId &&
    i.assetId &&
    i.fy != null
      ? { accountId: i.accountId, assetId: i.assetId, fy: i.fy }
      : null;
  if (statement)
    buttons.push({
      label:
        code === 'trust_statement_missing' && !i.savedElsewhere
          ? 'Enter'
          : code === 'amit_adjustment_unmatched'
            ? 'Enter statement'
            : code === 'amit_record_dates_missing'
              ? 'Enter record dates'
              : 'Open',
      fix: { kind: 'statement', target: statement },
    });
  // A return of capital's saved details are its dates, whatever kind of transaction it is.
  const isReturn = a != null && isCapitalReturn(a);
  if (
    isReturn &&
    (code === 'return_record_date_missing' ||
      code === 'return_without_units' ||
      (code === 'annotation_stale' && i.annotationKey?.startsWith('dividend:')))
  )
    buttons.push({
      label: code === 'annotation_stale' ? 'Check dates' : 'Enter record date',
      fix: { kind: 'return', activityId: a.id },
    });
  // Details saved for a sale or transfer that is now a dividend aren't a dividend's to edit.
  const otherKind = i.annotationKey != null && !i.annotationKey.startsWith('dividend:');
  if (
    a?.type === 'DIVIDEND' &&
    !isReturn &&
    DIVIDEND_CODES.has(code) &&
    !statement &&
    !(code === 'annotation_stale' && otherKind)
  )
    buttons.push({ label: 'Fix', fix: { kind: 'dividend', activityId: a.id } });
  if (
    (code === 'missing_opening_parcel' ||
      code === 'opening_parcel_units_mismatch' ||
      (code === 'annotation_stale' && i.annotationKey?.startsWith('opening_parcel:'))) &&
    a?.type === 'TRANSFER_IN'
  )
    buttons.push({
      label: code === 'missing_opening_parcel' ? 'Add parcels' : 'Open',
      fix: { kind: 'opening', activityId: a.id },
    });
  if (
    (code === 'bad_parcel_selection' ||
      code === 'parcel_choice_changed' ||
      (code === 'annotation_stale' && i.annotationKey?.startsWith('parcel_selection:'))) &&
    a?.type === 'SELL'
  )
    buttons.push({ label: 'Choose parcels', fix: { kind: 'parcels', saleId: a.id } });
  // Recorded on the Parcels page, in its 30 June 2027 card.
  if (code === 'transition_value_missing')
    buttons.push({ label: 'Open Parcels', fix: { kind: 'transition', assetId: i.assetId } });
  if (code === 'cpi_missing') buttons.push({ label: 'Open Add-ons', fix: { kind: 'addons' } });
  // On each item, not the group: a lock is one taxpayer's, and the list has everyone's.
  if (code === 'locked_sales_changed')
    buttons.push({ label: 'Open Settings', fix: { kind: 'settings', taxpayerId: i.taxpayerId } });
  if (i.activityId && WEALTHFOLIO_CODES.has(code))
    buttons.push({
      label: 'Open in Wealthfolio',
      fix: { kind: 'activity', activityId: i.activityId },
    });
  return buttons;
}

/**
 * Whether an item's saved details can be deleted: there is nothing left to check them against, or
 * the transaction is now another kind, which no form edits them for.
 */
export const canDelete = (i: Issue, a: TaxActivity | undefined): boolean =>
  i.annotationKey != null &&
  (i.code === 'annotation_orphaned' ||
    (i.code === 'annotation_stale' && fixesFor(i, a).length === 0));

/** The button a whole group of items shares in Needs data, beside its title. */
export function groupFix(code: IssueCode): FixButton | undefined {
  return code === 'asset_structure_unknown' || code === 'cost_adjustment_by_units'
    ? { label: 'Set holding types in Settings', fix: { kind: 'settings' } }
    : ISSUE_KINDS[code].category === 'accounts'
      ? { label: 'Choose in Settings', fix: { kind: 'settings' } }
      : undefined;
}
