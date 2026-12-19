// Issues about a taxpayer's year as a whole, and removing duplicate issues (design spec,
// "Needs data").
import type { IncomeLine } from './franking';
import type { StatementResult } from './statements';
import { fyLabel } from './dates';
import { isTrustStructure, SMALL_SHAREHOLDER_THRESHOLD_AUD } from './franking';
import { FITO_DE_MINIMIS_AUD, foreignTaxPaid } from './labels';
import { claimForForeignTax } from './settings';
import { becauseOf, noFix, uniqueReasons } from './review';
import type { DividendAnnotation, EntityType, Issue, Settings, Status } from './types';

/** Year issues computed per taxpayer and year, collected into the overall list too. */
export const YEAR_ISSUE_CODES = new Set<Issue['code']>([
  'ex_date_missing',
  'holding_period_no_units',
  'dividend_without_holding',
  'related_payments_undeclared',
  'related_payment_unsure',
  'trust_credits_over_threshold',
  'foreign_tax_over_limit',
]);

/**
 * Why a year's franking credits can't be confirmed, when the reason belongs to the
 * year rather than one payment (design spec, "45-day holding period rule"): no answer
 * on related payments (s 207-145), or trust credits over the $5,000 small shareholder
 * threshold (former ITAA 1936 s 160APHT, applied by s 207-145; You and your shares 2026,
 * "Holding period rule"), where the holding period rule applies to the units in a widely
 * held trust and isn't checked yet.
 */
export function yearLevelIssues(
  income: IncomeLine[],
  statements: StatementResult[],
  annotations: Map<string, DividendAnnotation>,
  settings: Settings | undefined,
  taxpayerId: string,
  fy: number,
  entity: EntityType,
): Issue[] {
  const issues: Issue[] = [];
  const declared =
    settings?.relatedPaymentsDeclaration?.some(
      (d) => d.taxpayerId === taxpayerId && d.fy === fy && d.noneMade,
    ) ?? false;
  const trustCredits = statements.reduce(
    (t, st) => t + (st.statement.labels['13Q'] ?? 0) + (st.statement.labels['20F'] ?? 0),
    0,
  );
  const companyCredit = (i: IncomeLine) =>
    !isTrustStructure(i.structure) && i.frankingCreditAud > 0;
  // A payment's own answer overrides the year's, so only payments without one need it.
  const companyUnanswered = income.some(
    (i) => companyCredit(i) && annotations.get(i.activityId)?.relatedPayment == null,
  );
  for (const i of income) {
    if (!companyCredit(i) || annotations.get(i.activityId)?.relatedPayment !== 'unknown') continue;
    issues.push({
      code: 'related_payment_unsure',
      activityId: i.activityId,
      assetId: i.assetId,
      accountId: i.accountId,
      fy,
      message:
        'Related payments are marked "Not sure" on this payment, so its franking credit can’t be confirmed whatever the year’s answer: change it on the payment.',
    });
  }
  if (!declared && (companyUnanswered || trustCredits > 0)) {
    issues.push({
      code: 'related_payments_undeclared',
      taxpayerId,
      fy,
      message: `Say whether you made any related payments in ${fyLabel(fy)}. Until you do, that year's franking credits can't be confirmed.`,
    });
  }
  const companyCredits = income
    .filter((i) => !isTrustStructure(i.structure))
    .reduce((t, i) => t + i.frankingCreditAud, 0);
  if (
    trustCredits > 0 &&
    (entity !== 'individual' || companyCredits + trustCredits > SMALL_SHAREHOLDER_THRESHOLD_AUD)
  ) {
    issues.push({
      code: 'trust_credits_over_threshold',
      taxpayerId,
      fy,
      message: `${entity === 'individual' ? `Your franking credits for ${fyLabel(fy)} are over $5,000` : 'The small shareholder exemption is for individuals only'}, so the 45-day holding period rule applies to your ETF and managed fund credits (13Q, 20F) too. The add-on doesn't check it for trust units yet: check you held the units for 45 days around each ex-date, and confirm with your tax agent.`,
    });
  }
  // Over $1,000 of foreign tax, the offset is capped at a limit worked out from the whole
  // return (ITAA 1997 s 770-75(2)); ATO question 20 Part H Step 2 offers $1,000 instead.
  // The answer clears it (Settings.foreignTaxClaim).
  const foreignTax = foreignTaxPaid(income, statements);
  // An answer given for a different amount of foreign tax no longer applies.
  const claim = claimForForeignTax(settings, taxpayerId, fy, foreignTax);
  if (foreignTax > FITO_DE_MINIMIS_AUD && !claim.current) {
    // Non-AUD payments are used as entered (no currency conversion yet), so say so.
    const unconverted = income.some(
      (i) => i.foreignTaxAud > 0 && i.issues.some((x) => x.code === 'non_aud_currency'),
    );
    issues.push({
      code: 'foreign_tax_over_limit',
      taxpayerId,
      fy,
      amountAud: foreignTax,
      message: `${claim.changed ? `Your answer was for ${AUD.format(claim.changed.taxPaidAud)} of foreign tax, which has changed: answer again. ` : ''}Foreign tax paid in ${fyLabel(fy)} is ${AUD.format(foreignTax)}${unconverted ? ' (some of it in a foreign currency, not converted)' : ''}, over $1,000, so 20O may be more than you can claim. Claim $1,000 (the rest can't be claimed later), or work out your offset limit with the ATO's Guide to foreign income tax offset rules and enter it. Foreign tax on other income in your return, such as foreign employment, counts towards the $1,000 too.`,
    });
  }
  return issues;
}

const AUD = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });

/** A payment's own items that hold up its franking credit. */
const CREDIT_CODES = new Set<Issue['code']>([
  'ex_date_missing',
  'holding_period_no_units',
  'dividend_without_holding',
  'related_payment_unsure',
]);

/**
 * Why each payment's franking credit needs review (design spec, "Why a figure needs review"):
 * its own items, else the year's related payments question, else what its note says.
 */
export function explainCredits(lines: IncomeLine[], issues: Issue[]): IncomeLine[] {
  return lines.map((l) => {
    if (l.creditStatus !== 'needs_review') return l;
    const own = issues.filter((i) => CREDIT_CODES.has(i.code) && i.activityId === l.activityId);
    const year = issues.filter((i) => i.code === 'related_payments_undeclared');
    const found = own.length ? own : year;
    if (!found.length && l.reasons?.length) return l;
    const credit = found.length
      ? becauseOf(...found)
      : noFix(l.creditNote ?? 'The franking credit needs checking.');
    return { ...l, reasons: uniqueReasons(l.reasons, credit) };
  });
}

/** Why the year's trust franking credits (13Q, 20F) need review: the year's items about them. */
export function trustCreditReasons(status: Status | undefined, issues: Issue[]) {
  if (status !== 'needs_review') return status && { status };
  const items = issues.filter(
    (i) => i.code === 'trust_credits_over_threshold' || i.code === 'related_payments_undeclared',
  );
  return {
    status,
    reasons: items.length
      ? becauseOf(...items)
      : noFix('The trust franking credits for the year need checking.'),
  };
}

export function dedupeIssues(issues: Issue[]): Issue[] {
  const seen = new Set<string>();
  return issues.filter((i) => {
    const key = `${i.code}|${i.activityId ?? ''}|${i.assetId ?? ''}|${i.annotationKey ?? ''}|${i.fy ?? ''}|${i.taxpayerId ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
