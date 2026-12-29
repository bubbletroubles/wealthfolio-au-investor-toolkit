// Dividends and distributions: amounts, franking, withholding, and the financial
// year each belongs to (design spec, "Financial year attribution", "Franking
// credits and dividends").
import { isTrustStructure } from './franking';
import { fyLabel, fyOf, fyRange, parseIsoDate } from './dates';
import { creditMismatch, type ExpectedCredit, frankingCreditFor, ratePercent } from './franking';
import { isAudCode } from './foreign-currency';
import { roundCents } from './money';
import { SUBTYPE_RETURN_OF_CAPITAL } from './activity-steps';
import { type DividendParts, dividendParts, otherPartHint, wholeDividend } from './drp-pairs';
import { becauseOf, combine, type Reviewed, uniqueReasons } from './review';
import { worstStatus } from './status';
import type {
  AssetDefaults,
  AssetStructure,
  DividendAnnotation,
  IsoDate,
  Issue,
  ReviewReason,
  Status,
  TaxActivity,
  TaxFieldMeans,
} from './types';

export interface IncomeItem {
  activityId: string;
  accountId: string;
  assetId: string | null;
  symbol: string | null;
  paymentDate: IsoDate;
  periodEnd: IsoDate | null;
  recordDate: IsoDate | null;
  fy: number;
  fyStatus: Status;
  /** How the year was estimated, while it is. */
  fyNote?: string;
  structure: AssetStructure | 'unknown';
  /** Cash received, from the activity amount; what was reinvested counts too. */
  cashAud: number;
  /** What `cashAud` is made of, when two activities are saved as one dividend. */
  parts?: DividendParts;
  /**
   * Company dividends only. Trust and ETF distributions are taxed on the AMMA
   * statement components, not on the cash, so these stay zero for them.
   */
  frankedAud: number;
  unfrankedAud: number;
  frankingCreditAud: number;
  /** The saved franked and unfranked amounts, while they don't come to the dividend. */
  amountsOff?: { expectedAud: number; enteredAud: number };
  /** What the franking credit should be, while the one saved doesn't fit the franked amount. */
  creditOff?: ExpectedCredit[];
  /** How sure the credit itself is, while it doesn't: no label of amounts reads it. */
  creditReview?: Reviewed;
  /** The activity's tax field as entered, whatever it means. */
  taxWithheldAud: number;
  taxFieldMeans: TaxFieldMeans | null;
  /**
   * TFN withheld. For a company dividend it is reported at 11V. For a trust
   * distribution it only checks the AMMA's 13R and is never added to it.
   */
  tfnWithheldAud: number;
  /** Foreign tax withheld (20O for directly held foreign shares; trusts use the AMMA FITO). */
  foreignTaxAud: number;
  nonResidentWithheldAud: number;
  amountsStatus: Status;
  /**
   * Why the payment needs review, while it does (design spec, "Why a figure needs review"): its
   * year's and amounts' reasons here, and its franking credit's too once the year adds them.
   */
  reasons?: ReviewReason[];
  /** Why the amounts alone need review, while they do: what a label made of amounts lists. */
  amountsReasons?: ReviewReason[];
  /** On an annual tax statement, which has the figures that are zero here. */
  onStatement?: boolean;
  /**
   * Its year hasn't ended, so its annual tax statement can't have been issued: the figures are
   * Estimated until then, with nothing for the user to enter.
   */
  statementNotDue?: boolean;
  /** A statement saved under this account covers payments now in the payment's. */
  statementSavedUnder?: string;
  /**
   * How sure its record date is, only when the year's AMIT cost base change needs one
   * (record-dates.ts). It is about parcels' cost bases, so it is kept apart from `amountsStatus`
   * and `reasons`: no income label reads it.
   */
  recordDates?: Reviewed;
  issues: Issue[];
}

/**
 * How sure figures are that leave out a statement not issued yet: Estimated, or worse when the
 * payment itself needs review (a foreign currency, or saved details whose activity changed).
 */
export const notDueReview = (i: IncomeItem): Reviewed => ({
  status: worstStatus('estimated', i.amountsStatus, i.fyStatus),
  reasons: i.reasons,
});

/** How sure everything on a payment is, for its row and its editor. */
export const paymentReview = (i: IncomeItem & { creditStatus?: Status }): Reviewed =>
  combine([
    { status: worstStatus(i.amountsStatus, i.fyStatus, i.creditStatus), reasons: i.reasons },
    i.creditReview,
    i.recordDates,
  ]);

/** A year of trust payments with no statement, and where one that could cover them is saved. */
export const missingStatementMessage = (
  fy: number,
  symbol: string | null | undefined,
  savedUnder?: string,
) =>
  savedUnder
    ? `The ${fyLabel(fy)} annual tax statement for ${symbol ?? 'this holding'} saved under ${savedUnder} covers payments now in this account. Open it and move it here, rather than entering it again.`
    : `No ${fyLabel(fy)} annual tax statement (AMMA) entered for ${symbol ?? 'this holding'}: its income, gains and offsets are missing.`;

export interface IncomeOptions {
  /** Where a statement that can move to the payment's account is saved, by the year. */
  statementSavedUnder?: (fy: number) => string | undefined;
  fyStart?: string;
  /** Income year of the AMMA statement this trust payment is linked to. */
  statementFy?: number;
  /** Status of that statement; trust amounts take it once linked. */
  statementStatus?: Status;
  /** Today, to tell a statement that can't be issued yet from a missing one (default: missing). */
  today?: IsoDate;
  /** Why that statement needs review. */
  statementReasons?: ReviewReason[];
  /** The other part of a company dividend its details are saved for as one (drp-pairs.ts). */
  pairedWith?: TaxActivity;
  /** What looks like the other part, to suggest when the amounts don't add up. */
  otherPart?: TaxActivity;
  /** Its details were saved on another payment they no longer cover it from (integrity.ts). */
  leftOver?: Issue;
}

/**
 * The last day of July a record date is taken as the June period's. No law sets one: issuers' June
 * periods have record dates of 30 June to 6 July, and mid-month funds' July distributions have them
 * from 15 July (design spec, "Missing period end", has the notices).
 */
export const EARLY_RECORD_DATE_DAYS = 10;

const isTrust = (s: AssetStructure | 'unknown') => s === 'etf_amit' || s === 'managed_fund';

/**
 * Whether a year's annual tax statements can't have been issued yet: a fund attributes a whole
 * income year's amounts (ITAA 1997 s 276-80), so it can only state them once the year has ended.
 */
const statementNotDue = (fy: number, today: IsoDate | undefined, fyStart?: string): boolean =>
  today != null && today <= fyRange(fy, fyStart).end;

/** True for DIVIDEND rows that are income (not returns of capital). */
export function isIncomeDividend(a: TaxActivity): boolean {
  return a.type === 'DIVIDEND' && a.subtype !== SUBTYPE_RETURN_OF_CAPITAL;
}

/**
 * Financial year of a payment. Company dividends: payment date. Trust and ETF
 * distributions: the year the distribution period ends, because a beneficiary is
 * assessed on their share of the trust's net income for that income year
 * (ITAA 1936 s 97; AMIT members ITAA 1997 s 276-80). The period ending 30 June 2026
 * is FY 2025/26 even when its record date and payment fall in July.
 */
export function attributeFy(
  a: TaxActivity,
  structure: AssetStructure | 'unknown',
  annotation:
    | (Pick<DividendAnnotation, 'periodEnd' | 'recordDate' | 'reasons'> & { status?: Status })
    | undefined,
  opts: IncomeOptions = {},
): { fy: number; status: Status; reasons?: ReviewReason[]; note?: string } {
  const fyStart = opts.fyStart ?? '07-01';
  if (!isTrust(structure)) return { fy: fyOf(a.date, fyStart), status: 'confirmed' };
  // The annual statement says which income year it covers.
  if (opts.statementFy != null) return { fy: opts.statementFy, status: 'confirmed' };
  // A period end saved on details whose activity has since changed needs checking again.
  if (annotation?.periodEnd) {
    return {
      fy: fyOf(annotation.periodEnd, fyStart),
      ...(annotation.status === 'needs_review'
        ? { status: 'needs_review' as const, reasons: annotation.reasons ?? [] }
        : { status: 'confirmed' as const }),
    };
  }

  const startMonth = Number(fyStart.slice(0, 2));
  const inFirstMonth = (date: IsoDate, maxDay = 31) => {
    const { m, d } = parseIsoDate(date);
    return m === startMonth && d <= maxDay;
  };
  const recordDate = annotation?.recordDate;
  if (recordDate) {
    const early = inFirstMonth(recordDate, EARLY_RECORD_DATE_DAYS);
    const fy = fyOf(recordDate, fyStart) - (early ? 1 : 0);
    return {
      fy,
      status: 'estimated',
      note: early
        ? 'No distribution period end: an early-July record date is taken as the June period, so the previous year.'
        : 'No distribution period end: the year is taken from the record date.',
    };
  }

  // Paid in July: the June-quarter distribution, paid as late as 20 July or later.
  const paidFirstMonth = inFirstMonth(a.date);
  const paidFy = fyOf(a.date, fyStart) - (paidFirstMonth ? 1 : 0);
  return {
    fy: paidFy,
    status: 'estimated',
    note: paidFirstMonth
      ? 'No distribution period end: paid in July, so taken as the June period of the previous year.'
      : 'No distribution period end: the year is taken from the payment date.',
  };
}

/**
 * What kind of tax a company dividend's tax field most likely holds (design spec,
 * "Franking credits and dividends"): paid in a foreign currency, foreign tax; otherwise TFN
 * withholding, because no TFN or ABN was quoted (TAA 1953 Sch 1 s 12-140).
 */
export function inferTaxField(a: TaxActivity): TaxFieldMeans {
  if (!isAudCode(a.currency)) return 'foreign';
  return 'tfn';
}

/**
 * Split the activity's tax field by what it means: the annotation's answer, else an
 * old asset default, else inferred (Estimated until confirmed on the payment).
 * Trust payments ask nothing: the AMMA's 13R and 13A are the figures that count.
 */
function withholding(
  a: TaxActivity,
  annotation: DividendAnnotation | undefined,
  defaults: AssetDefaults | undefined,
  structure: AssetStructure | 'unknown',
) {
  const taxField = Math.abs(a.tax ?? 0);
  const stated = annotation?.taxFieldMeans ?? defaults?.taxFieldMeans ?? null;
  const inferred = taxField > 0 && stated == null && !isTrust(structure);
  const means = stated ?? (inferred ? inferTaxField(a) : null);
  const fromField = (kind: TaxFieldMeans) => (means === kind ? taxField : 0);
  const label = {
    tfn: 'TFN withholding',
    foreign: 'foreign tax',
    non_resident: 'non-resident withholding',
    none: '',
  };
  const issue: Issue | undefined = inferred
    ? {
        code: 'tax_field_inferred',
        activityId: a.id,
        assetId: a.assetId,
        message: `Tax taken from this payment is assumed to be ${label[means!]}: confirm it on the payment.`,
      }
    : undefined;
  return {
    taxField,
    means,
    inferred,
    tfn: annotation?.tfnWithheldAud ?? fromField('tfn'),
    foreign: fromField('foreign'),
    nonResident: fromField('non_resident'),
    issue,
  };
}

export function incomeItem(
  a: TaxActivity,
  annotation: DividendAnnotation | undefined,
  defaults: AssetDefaults | undefined,
  opts: IncomeOptions = {},
): IncomeItem {
  const found = incomeItemAud(a, annotation, defaults, opts);
  const left = opts.leftOver && becauseOf(opts.leftOver);
  const item: IncomeItem = left
    ? {
        ...found,
        amountsStatus: 'needs_review',
        reasons: uniqueReasons(found.reasons, left),
        amountsReasons: uniqueReasons(found.amountsReasons, left),
      }
    : found;
  // Amounts are used as entered; foreign currency conversion is not supported yet,
  // so a non-AUD payment never reaches the AUD labels as Confirmed.
  if (isAudCode(a.currency)) return item;
  const foreign: Issue = {
    code: 'non_aud_currency',
    activityId: a.id,
    assetId: a.assetId,
    accountId: a.accountId,
    fy: item.fy,
    message: `Payment in ${a.currency}: foreign currency conversion is not supported yet, so the amount is used as entered.`,
  };
  return {
    ...item,
    amountsStatus: 'needs_review',
    reasons: uniqueReasons(item.reasons, becauseOf(foreign)),
    // The currency is about the amounts: labels of amounts, and the credit, read these alone.
    amountsReasons: uniqueReasons(item.amountsReasons, becauseOf(foreign)),
    issues: [...item.issues, foreign],
  };
}

function incomeItemAud(
  own: TaxActivity,
  annotation: DividendAnnotation | undefined,
  defaults: AssetDefaults | undefined,
  opts: IncomeOptions = {},
): IncomeItem {
  const issues: Issue[] = [];
  const structure: AssetStructure | 'unknown' = defaults?.structure ?? 'unknown';
  // A trust's figures come from its annual statement, so its payments are never combined.
  const other = isTrust(structure) ? undefined : opts.pairedWith;
  const a = other ? wholeDividend(own, other) : own;
  const hint = other ? '' : otherPartHint(opts.otherPart);
  if (structure === 'unknown') {
    issues.push({
      code: 'asset_structure_unknown',
      activityId: a.id,
      assetId: a.assetId,
      message:
        'Set whether this holding is a company share, ETF or managed fund: it decides how the payment is taxed.',
    });
  }
  const fy = attributeFy(a, structure, annotation, opts);
  const wh = withholding(a, annotation, defaults, structure);
  if (wh.issue) issues.push(wh.issue);
  const withholdingStatus: Status | undefined = wh.inferred ? 'estimated' : undefined;

  const cash = Math.abs(a.amount ?? 0);
  const base = {
    activityId: a.id,
    accountId: a.accountId,
    assetId: a.assetId,
    symbol: a.symbol,
    paymentDate: a.date,
    periodEnd: annotation?.periodEnd ?? null,
    recordDate: annotation?.recordDate ?? null,
    fy: fy.fy,
    fyStatus: fy.status,
    ...(fy.note && { fyNote: fy.note }),
    structure,
    cashAud: roundCents(cash),
    ...(other && { parts: dividendParts(own, other) }),
    taxWithheldAud: roundCents(wh.taxField),
    taxFieldMeans: wh.means,
    tfnWithheldAud: roundCents(wh.tfn),
    foreignTaxAud: roundCents(wh.foreign),
    nonResidentWithheldAud: roundCents(wh.nonResident),
  };

  const explained = (amountsStatus: Status, amounts?: ReviewReason[]) => {
    const fyReasons = fy.status === 'needs_review' ? fy.reasons : undefined;
    const own = amountsStatus === 'needs_review' ? (amounts ?? []) : [];
    const reasons = uniqueReasons(fyReasons, own);
    return {
      amountsStatus,
      ...(reasons.length > 0 && { reasons }),
      ...(own.length > 0 && { amountsReasons: own }),
    };
  };

  if (isTrust(structure)) {
    // Taxable components, 13R and 13A come from the AMMA statement, not the cash.
    // A year read from details whose activity changed may be wrong, so it excuses nothing.
    const yearInDoubt =
      annotation?.status === 'needs_review' &&
      (annotation.periodEnd != null || annotation.recordDate != null);
    const movedFrom = opts.statementSavedUnder?.(fy.fy);
    const notDue =
      opts.statementStatus == null &&
      !yearInDoubt &&
      statementNotDue(fy.fy, opts.today, opts.fyStart);
    const amounts =
      opts.statementStatus != null
        ? explained(opts.statementStatus, opts.statementReasons)
        : notDue
          ? explained('estimated')
          : explained(
              'needs_review',
              becauseOf({
                code: 'trust_statement_missing',
                assetId: a.assetId,
                accountId: a.accountId,
                fy: fy.fy,
                message: missingStatementMessage(fy.fy, a.symbol, movedFrom),
                ...(movedFrom != null && { savedElsewhere: true }),
              }),
            );
    return {
      ...base,
      frankedAud: 0,
      unfrankedAud: 0,
      frankingCreditAud: 0,
      ...(opts.statementStatus != null && { onStatement: true }),
      ...(notDue && { statementNotDue: true }),
      ...(movedFrom != null && { statementSavedUnder: movedFrom }),
      ...amounts,
      issues,
    };
  }

  // The gross dividend is the cash plus whatever tax was withheld from it; an
  // amount the user says isn't tax (a fee, say) is not part of the dividend.
  const gross = cash + (wh.means === 'none' ? 0 : wh.taxField);

  /** A credit copied from a statement has to fit the franked amount (ITAA 1997 s 202-60). */
  const checkCredit = (franked: number) => {
    const saved = annotation?.frankingCreditAud;
    const expected =
      saved != null &&
      creditMismatch(
        saved,
        franked,
        a.date,
        annotation?.companyTaxRate ?? defaults?.companyTaxRate,
      );
    if (!expected) return {};
    const wrong: Issue = {
      code: 'franking_credit_mismatch',
      activityId: a.id,
      assetId: a.assetId,
      message: `The franking credit saved for this payment is $${saved.toFixed(2)}, but $${franked.toFixed(2)} franked carries ${expected.map((e) => `$${e.creditAud.toFixed(2)} at a ${ratePercent(e.rate)} company tax rate`).join(' or ')}: check both against the payment advice.`,
    };
    issues.push(wrong);
    return {
      creditOff: expected,
      creditReview: { status: 'needs_review' as const, reasons: becauseOf(wrong) },
    };
  };

  if (annotation && (annotation.frankedAud != null || annotation.unfrankedAud != null)) {
    const rate = annotation.companyTaxRate ?? defaults?.companyTaxRate ?? 0.3;
    const franked = annotation.frankedAud ?? 0;
    const unfranked = annotation.unfrankedAud ?? Math.max(0, gross - franked);
    // A statement figure always wins over the calculated one.
    const credit = annotation.frankingCreditAud ?? frankingCreditFor(franked, rate);
    // TFN withheld entered on the annotation but not in the activity's tax field.
    const tfnOutsideField =
      wh.means === 'tfn' || annotation.tfnWithheldAud == null ? 0 : annotation.tfnWithheldAud;
    // A blank amount counts as nothing here: the rest is still income, so it is used above, but
    // nobody has said it is unfranked.
    const entered = franked + (annotation.unfrankedAud ?? 0);
    const expected = gross + tfnOutsideField;
    const over = entered - expected;
    const mismatch = Math.abs(over) > 0.02;
    const mismatched: Issue | undefined = mismatch
      ? {
          code: 'dividend_amounts_mismatch',
          activityId: a.id,
          assetId: a.assetId,
          message: `The franked and unfranked amounts saved for this payment come to $${Math.abs(over).toFixed(2)} ${over > 0 ? 'more' : 'less'} than Wealthfolio shows, counting any tax taken out${annotation.unfrankedAud == null && over < 0 ? ', with the unfranked amount left blank' : ''}: check them against the payment advice.${hint}`,
        }
      : undefined;
    if (mismatched) issues.push(mismatched);
    const amounts = combine(
      [annotation, { status: withholdingStatus ?? 'confirmed' }],
      mismatched && becauseOf(mismatched),
    );
    return {
      ...base,
      frankedAud: roundCents(franked),
      unfrankedAud: roundCents(unfranked),
      frankingCreditAud: roundCents(credit),
      ...(mismatch && {
        amountsOff: { expectedAud: roundCents(expected), enteredAud: roundCents(entered) },
      }),
      ...explained(amounts.status, amounts.reasons),
      ...checkCredit(franked),
      issues,
    };
  }

  if (defaults?.frankingPct != null) {
    const rate = defaults.companyTaxRate ?? 0.3;
    const franked = gross * defaults.frankingPct;
    return {
      ...base,
      frankedAud: roundCents(franked),
      unfrankedAud: roundCents(gross - franked),
      // A credit copied from a statement wins over the estimate from the default %.
      frankingCreditAud:
        annotation?.frankingCreditAud != null
          ? roundCents(annotation.frankingCreditAud)
          : frankingCreditFor(franked, rate),
      // A saved credit keeps its status. So does anything else saved for an activity that changed
      // since (an ex-date, say): the 45-day rule reads it.
      ...explained(
        worstStatus(
          'estimated',
          withholdingStatus,
          annotation?.frankingCreditAud != null || annotation?.status === 'needs_review'
            ? annotation.status
            : undefined,
        ),
        annotation?.reasons,
      ),
      ...checkCredit(franked),
      issues,
    };
  }

  const noFranking: Issue = {
    code: 'dividend_without_franking',
    activityId: a.id,
    assetId: a.assetId,
    message: `Dividend has no franking details: enter them from the payment advice.${hint}`,
  };
  issues.push(noFranking);
  return {
    ...base,
    frankedAud: 0,
    unfrankedAud: roundCents(gross),
    frankingCreditAud:
      annotation?.frankingCreditAud != null ? roundCents(annotation.frankingCreditAud) : 0,
    ...explained('needs_review', becauseOf(noFranking)),
    issues,
  };
}

/** Trust payments not on any statement: one issue per account, holding and year. */
export function missingStatementIssues(income: IncomeItem[], onStatement: Map<string, unknown>) {
  const missing = new Map<string, Issue>();
  for (const i of income) {
    if (!isTrustStructure(i.structure) || onStatement.has(i.activityId)) continue;
    // Nothing to enter until the year has ended.
    if (i.statementNotDue) continue;
    const key = `${i.accountId}|${i.assetId}|${i.fy}`;
    if (missing.has(key)) continue;
    missing.set(key, {
      code: 'trust_statement_missing',
      activityId: i.activityId,
      assetId: i.assetId,
      accountId: i.accountId,
      fy: i.fy,
      message: missingStatementMessage(i.fy, i.symbol, i.statementSavedUnder),
      ...(i.statementSavedUnder != null && { savedElsewhere: true }),
    });
  }
  return missing;
}
