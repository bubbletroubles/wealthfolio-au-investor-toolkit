// Dividends and distributions: amounts, franking, and the financial year each
// belongs to (design spec, "Financial year attribution", "Franking credits and dividends").
import { fyOf, parseIsoDate } from './dates';
import { frankingCreditFor } from './franking';
import { roundCents } from './money';
import { SUBTYPE_RETURN_OF_CAPITAL } from './parcels';
import { worstStatus } from './status';
import type { AssetDefaults, AssetStructure, DividendAnnotation, IsoDate, Issue, Status, TaxActivity } from './types';

export interface IncomeItem {
  activityId: string;
  accountId: string;
  assetId: string | null;
  symbol: string | null;
  paymentDate: IsoDate;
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
  tfnWithheldAud: number;
  foreignTaxAud: number;
  amountsStatus: Status;
  issues: Issue[];
}

export interface IncomeOptions {
  fyStart?: string;
  /**
   * Trust distributions paid this many days into the new year with no record date are
   * assumed to belong to the previous year (design spec: 1–15 July).
   */
  earlyPaymentWindowDays?: number;
}

const isTrust = (s: AssetStructure | 'unknown') => s === 'etf_amit' || s === 'managed_fund';

/** True for DIVIDEND rows that are income (not DRP allotments, not returns of capital). */
export function isIncomeDividend(a: TaxActivity): boolean {
  return a.type === 'DIVIDEND' && a.subtype !== SUBTYPE_RETURN_OF_CAPITAL;
}

/**
 * Financial year of a payment. Company dividends: payment date. Trust and ETF
 * distributions: record date, because a beneficiary is assessed on their share of
 * the trust's net income for the year they became presently entitled
 * (ITAA 1936 s 97; AMIT members s 276-80 ITAA 1997).
 */
export function attributeFy(
  a: TaxActivity,
  structure: AssetStructure | 'unknown',
  recordDate: IsoDate | undefined,
  opts: IncomeOptions = {},
): { fy: number; status: Status; issue?: Issue } {
  const fyStart = opts.fyStart ?? '07-01';
  const window = opts.earlyPaymentWindowDays ?? 15;
  if (!isTrust(structure)) {
    return { fy: fyOf(a.date, fyStart), status: 'confirmed' };
  }
  if (recordDate) return { fy: fyOf(recordDate, fyStart), status: 'confirmed' };

  const paidFy = fyOf(a.date, fyStart);
  const { m, d } = parseIsoDate(a.date);
  const [startMonth] = fyStart.split('-').map(Number);
  const early = m === startMonth && d <= window;
  return {
    fy: early ? paidFy - 1 : paidFy,
    status: early ? 'estimated' : 'needs_review',
    issue: {
      code: 'trust_distribution_without_record_date',
      activityId: a.id,
      assetId: a.assetId,
      message: early
        ? 'Distribution paid early in the year with no record date: assumed to belong to the previous year.'
        : 'Distribution has no record date: the year is taken from the payment date until one is entered.',
    },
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
  const fy = attributeFy(a, structure, annotation?.recordDate, opts);
  if (fy.issue) issues.push(fy.issue);

  const cash = Math.abs(a.amount ?? 0);
  const foreignTax = Math.abs(a.tax ?? 0);
  const base = {
    activityId: a.id,
    accountId: a.accountId,
    assetId: a.assetId,
    symbol: a.symbol,
    paymentDate: a.date,
    recordDate: annotation?.recordDate ?? null,
    fy: fy.fy,
    fyStatus: fy.status,
    structure,
    cashAud: roundCents(cash),
    foreignTaxAud: roundCents(foreignTax),
  };

  if (isTrust(structure)) {
    // Taxable components come from the AMMA statement (Phase 1).
    return {
      ...base,
      frankedAud: 0,
      unfrankedAud: 0,
      frankingCreditAud: 0,
      tfnWithheldAud: roundCents(annotation?.tfnWithheldAud ?? 0),
      amountsStatus: 'needs_review',
      issues,
    };
  }

  if (annotation) {
    const rate = annotation.companyTaxRate ?? defaults?.companyTaxRate ?? 0.3;
    const franked = annotation.frankedAud ?? 0;
    const unfranked = annotation.unfrankedAud ?? Math.max(0, cash - franked);
    // A statement figure always wins over the calculated one.
    const credit = annotation.frankingCreditAud ?? frankingCreditFor(franked, rate);
    const tfn = annotation.tfnWithheldAud ?? 0;
    // Franked + unfranked is the gross dividend; cash is net of TFN and foreign withholding.
    const mismatch = Math.abs(franked + unfranked - (cash + tfn + foreignTax)) > 0.02;
    return {
      ...base,
      frankedAud: roundCents(franked),
      unfrankedAud: roundCents(unfranked),
      frankingCreditAud: roundCents(credit),
      tfnWithheldAud: roundCents(tfn),
      amountsStatus: worstStatus(annotation.status, mismatch ? 'needs_review' : undefined),
      issues,
    };
  }

  if (defaults?.frankingPct != null) {
    const rate = defaults.companyTaxRate ?? 0.3;
    const franked = cash * defaults.frankingPct;
    return {
      ...base,
      frankedAud: roundCents(franked),
      unfrankedAud: roundCents(cash - franked),
      frankingCreditAud: frankingCreditFor(franked, rate),
      tfnWithheldAud: 0,
      amountsStatus: 'estimated',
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
    unfrankedAud: roundCents(cash),
    frankingCreditAud: 0,
    tfnWithheldAud: 0,
    amountsStatus: 'needs_review',
    issues,
  };
}
