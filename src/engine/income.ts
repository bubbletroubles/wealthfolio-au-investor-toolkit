// Dividends and distributions: amounts, franking, withholding, and the financial
// year each belongs to (design spec, "Financial year attribution", "Franking
// credits and dividends").
import { fyOf, parseIsoDate } from './dates';
import { frankingCreditFor } from './franking';
import { roundCents } from './money';
import { SUBTYPE_RETURN_OF_CAPITAL } from './parcels';
import { worstStatus } from './status';
import type {
  AssetDefaults,
  AssetStructure,
  DividendAnnotation,
  IsoDate,
  Issue,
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
  structure: AssetStructure | 'unknown';
  /** Cash received, from the activity amount. */
  cashAud: number;
  /**
   * Company dividends only. Trust and ETF distributions are taxed on the AMMA
   * statement components, not on the cash, so these stay zero for them.
   */
  frankedAud: number;
  unfrankedAud: number;
  frankingCreditAud: number;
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
  issues: Issue[];
}

export interface IncomeOptions {
  fyStart?: string;
}

/** A July record date relates to the June period (design spec, "Missing period end"). */
const EARLY_RECORD_DATE_DAYS = 15;

const isTrust = (s: AssetStructure | 'unknown') => s === 'etf_amit' || s === 'managed_fund';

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
  annotation: Pick<DividendAnnotation, 'periodEnd' | 'recordDate'> | undefined,
  opts: IncomeOptions = {},
): { fy: number; status: Status; issue?: Issue } {
  const fyStart = opts.fyStart ?? '07-01';
  if (!isTrust(structure)) return { fy: fyOf(a.date, fyStart), status: 'confirmed' };
  if (annotation?.periodEnd) return { fy: fyOf(annotation.periodEnd, fyStart), status: 'confirmed' };

  const startMonth = Number(fyStart.slice(0, 2));
  const inFirstMonth = (date: IsoDate, maxDay = 31) => {
    const { m, d } = parseIsoDate(date);
    return m === startMonth && d <= maxDay;
  };
  const issue = (message: string): Issue => ({
    code: 'trust_distribution_without_period_end',
    activityId: a.id,
    assetId: a.assetId,
    message,
  });

  const recordDate = annotation?.recordDate;
  if (recordDate) {
    const early = inFirstMonth(recordDate, EARLY_RECORD_DATE_DAYS);
    return {
      fy: fyOf(recordDate, fyStart) - (early ? 1 : 0),
      status: 'estimated',
      issue: issue(
        early
          ? 'No distribution period end: an early-July record date is taken as the June period, so the previous year.'
          : 'No distribution period end: the year is taken from the record date.',
      ),
    };
  }

  // Paid in July: the June-quarter distribution, paid as late as 20 July or later.
  const paidFirstMonth = inFirstMonth(a.date);
  return {
    fy: fyOf(a.date, fyStart) - (paidFirstMonth ? 1 : 0),
    status: 'estimated',
    issue: issue(
      paidFirstMonth
        ? 'No distribution period end: paid in July, so taken as the June period of the previous year.'
        : 'No distribution period end: the year is taken from the payment date.',
    ),
  };
}

/**
 * Split the activity's tax field by what it means (design spec, "Franking credits
 * and dividends"): the annotation's taxFieldMeans, else the asset default. With
 * neither, it is withheld tax mapped to no label, and the payment is Needs review.
 */
function withholding(a: TaxActivity, annotation: DividendAnnotation | undefined, defaults: AssetDefaults | undefined) {
  const taxField = Math.abs(a.tax ?? 0);
  const means = annotation?.taxFieldMeans ?? defaults?.taxFieldMeans ?? null;
  const fromField = (kind: TaxFieldMeans) => (means === kind ? taxField : 0);
  const issue: Issue | undefined =
    taxField > 0 && means == null
      ? {
          code: 'tax_field_unknown',
          activityId: a.id,
          assetId: a.assetId,
          message: 'Tax withheld from this payment: say whether it is TFN, foreign or non-resident withholding.',
        }
      : undefined;
  return {
    taxField,
    means,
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
  const issues: Issue[] = [];
  const structure: AssetStructure | 'unknown' = defaults?.structure ?? 'unknown';
  if (structure === 'unknown') {
    issues.push({
      code: 'asset_structure_unknown',
      activityId: a.id,
      assetId: a.assetId,
      message: 'Set whether this holding is a company share, ETF or managed fund: it decides how the payment is taxed.',
    });
  }
  const fy = attributeFy(a, structure, annotation, opts);
  if (fy.issue) issues.push(fy.issue);
  const wh = withholding(a, annotation, defaults);
  if (wh.issue) issues.push(wh.issue);
  const withholdingStatus: Status | undefined = wh.issue ? 'needs_review' : undefined;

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
    structure,
    cashAud: roundCents(cash),
    taxWithheldAud: roundCents(wh.taxField),
    taxFieldMeans: wh.means,
    tfnWithheldAud: roundCents(wh.tfn),
    foreignTaxAud: roundCents(wh.foreign),
    nonResidentWithheldAud: roundCents(wh.nonResident),
  };

  if (isTrust(structure)) {
    // Taxable components and 13R come from the AMMA statement (Phase 1).
    return { ...base, frankedAud: 0, unfrankedAud: 0, frankingCreditAud: 0, amountsStatus: 'needs_review', issues };
  }

  // The gross dividend is the cash plus whatever was withheld from it.
  const gross = cash + wh.taxField;

  if (annotation && (annotation.frankedAud != null || annotation.unfrankedAud != null)) {
    const rate = annotation.companyTaxRate ?? defaults?.companyTaxRate ?? 0.3;
    const franked = annotation.frankedAud ?? 0;
    const unfranked = annotation.unfrankedAud ?? Math.max(0, gross - franked);
    // A statement figure always wins over the calculated one.
    const credit = annotation.frankingCreditAud ?? frankingCreditFor(franked, rate);
    // TFN withheld entered on the annotation but not in the activity's tax field.
    const tfnOutsideField = wh.means === 'tfn' || annotation.tfnWithheldAud == null ? 0 : annotation.tfnWithheldAud;
    const mismatch = Math.abs(franked + unfranked - (gross + tfnOutsideField)) > 0.02;
    return {
      ...base,
      frankedAud: roundCents(franked),
      unfrankedAud: roundCents(unfranked),
      frankingCreditAud: roundCents(credit),
      amountsStatus: worstStatus(annotation.status, withholdingStatus, mismatch ? 'needs_review' : undefined),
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
      frankingCreditAud: frankingCreditFor(franked, rate),
      amountsStatus: worstStatus('estimated', withholdingStatus),
      issues,
    };
  }

  issues.push({
    code: 'dividend_without_franking',
    activityId: a.id,
    assetId: a.assetId,
    message: 'Dividend has no franking details: enter them from the payment advice.',
  });
  return {
    ...base,
    frankedAud: 0,
    unfrankedAud: roundCents(gross),
    frankingCreditAud: 0,
    amountsStatus: 'needs_review',
    issues,
  };
}
