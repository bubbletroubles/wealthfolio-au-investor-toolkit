// What fixes a Needs data item and where (design spec, "Why a figure needs review"), shared by
// Needs data and the panel that says why a figure needs review.
import type { Issue, IssueCode, TaxActivity } from '../../engine';
import type { StatementTarget } from './navigation';

/** Group titles for the Needs data inbox (design spec, "UI and screens"). */
export const INBOX_TITLES: Partial<Record<IssueCode, string>> = {
  asset_structure_unknown: 'Holdings without a type (company share, ETF or managed fund)',
  dividend_without_franking: 'Dividends without franking details',
  dividend_amounts_mismatch: 'Dividends whose franked and unfranked amounts don’t add up',
  trust_distribution_without_period_end:
    'Trust distributions without a period end (year is estimated)',
  tax_field_unknown: 'Payments with tax withheld of an unknown kind',
  tax_field_inferred: 'Payments with tax taken out: confirm what it was',
  trust_statement_missing: 'Annual tax statements (AMMA) not entered',
  statement_does_not_add_up: 'Annual tax statements whose figures don’t add up',
  statement_payments_changed: 'Annual tax statements whose payments changed in Wealthfolio',
  amit_adjustment_not_posted: 'AMIT cost base changes not yet in Wealthfolio',
  annotation_stale: 'Saved details for activities changed in Wealthfolio',
  annotation_orphaned: 'Saved details for activities that no longer exist',
  ex_date_missing: 'Dividends needing an ex-dividend date (45-day holding period rule)',
  related_payments_undeclared: 'Years with no answer on related payments (franking credits)',
  related_payment_unsure: 'Dividends with related payments marked "Not sure"',
  trust_credits_over_threshold:
    'ETF and managed fund franking credits over $5,000 (45-day rule not checked for trusts)',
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
  cost_adjustment_by_units: 'Cost base changes spread by units held on their date',
  amit_adjustment_unmatched: 'AMIT cost base changes not matched to an annual tax statement',
  amit_share_unapplied:
    'AMIT cost base changes with a share on units transferred out with no transfer in',
  amit_ex_date_estimated:
    'Trust distributions needing an ex-date (units changed just before the record date)',
  bad_parcel_selection: 'Sales whose chosen parcels no longer fit: choose them again',
  parcel_choice_changed: 'Sales whose method would now pick other parcels: check and save again',
  amit_record_dates_missing: 'Sales waiting on record dates for that year’s AMIT cost base change',
  locked_sales_changed: 'Locked sales whose transactions changed: check them, then lock again',
};

/** Codes fixed in the dividend editor. */
export const DIVIDEND_CODES = new Set<IssueCode>([
  'asset_structure_unknown',
  'dividend_without_franking',
  'dividend_amounts_mismatch',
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
  'statement_payments_changed',
  'statement_20f_unconfirmed',
  'amit_record_dates_missing',
]);

/** A fix that opens somewhere: a sheet, the statement editor, Settings, or Needs data on the item. */
export type Fix =
  | { kind: 'dividend'; activityId: string }
  | { kind: 'opening'; activityId: string }
  | { kind: 'parcels'; saleId: string }
  | { kind: 'statement'; target: StatementTarget }
  | { kind: 'settings' }
  | { kind: 'transition' }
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
        code === 'trust_statement_missing'
          ? 'Enter'
          : code === 'amit_record_dates_missing'
            ? 'Enter record dates'
            : 'Open',
      fix: { kind: 'statement', target: statement },
    });
  if (a?.type === 'DIVIDEND' && DIVIDEND_CODES.has(code) && !statement)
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
    buttons.push({ label: 'Open Parcels', fix: { kind: 'transition' } });
  return buttons;
}

/** The button a whole group of items shares in Needs data, beside its title. */
export function groupFix(code: IssueCode): FixButton | undefined {
  return code === 'asset_structure_unknown'
    ? { label: 'Set holding types in Settings', fix: { kind: 'settings' } }
    : code === 'locked_sales_changed'
      ? { label: 'Open Settings', fix: { kind: 'settings' } }
      : undefined;
}
