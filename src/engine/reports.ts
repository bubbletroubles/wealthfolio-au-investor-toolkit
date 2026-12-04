// Year exports for the accountant (design spec, "Reports and exports"): label summary,
// CGT schedule, income schedule and cost base register, as CSV. Pure functions: the UI
// saves the text through the host's save dialog.
import { fyLabel } from './dates';
import { discountEligibleFrom } from './discount';
import type { TaxYearResult } from './compute';
import type { Parcel, Status } from './types';

const STATUS_TEXT: Record<Status, string> = {
  confirmed: 'Confirmed',
  estimated: 'Estimated',
  needs_review: 'Needs review',
};

export interface ReportContext {
  /** Account id → name, for readable rows. */
  accountName: (accountId: string) => string;
  /** Lines added at the end of every export: the disclaimer and the rules applied. */
  footer: string[];
  /** When the export was made (ISO). */
  generatedAt: string;
}

export interface CsvReport {
  fileName: string;
  csv: string;
}

type Cell = string | number | boolean | null | undefined;

/**
 * One CSV cell. Text that a spreadsheet would read as a formula (starting with =, +, -
 * or @) gets a leading apostrophe, since account names and symbols are typed by users.
 */
export function csvCell(v: Cell): string {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  const text = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const money = (n: number) => Math.round(n * 100) / 100;

function csv(rows: Cell[][]): string {
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/** Leading rows: what the file is, and DRAFT while anything in the year is unconfirmed. */
function header(title: string, year: TaxYearResult, unconfirmed: number): Cell[][] {
  const rows: Cell[][] = [[`${title} - ${year.taxpayer.name} - ${fyLabel(year.fy)}`]];
  if (unconfirmed > 0) {
    rows.push([
      `DRAFT - ${unconfirmed} figure${unconfirmed === 1 ? '' : 's'} in this file not Confirmed. Do not lodge from this file as it is.`,
    ]);
  } else if (year.status !== 'confirmed') {
    rows.push([
      'DRAFT - other figures for this year are not Confirmed (see Needs data). Do not lodge from this file as it is.',
    ]);
  }
  rows.push([]);
  return rows;
}

function footer(ctx: ReportContext, year: TaxYearResult): Cell[][] {
  return [
    [],
    [
      `Generated ${ctx.generatedAt.slice(0, 10)}. Items in Needs data for this year: ${year.issues.length}.`,
    ],
    ...ctx.footer.map((l) => [l]),
  ];
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'taxpayer';
const fileName = (year: TaxYearResult, what: string) =>
  `au-tax-${slug(year.taxpayer.name)}-fy${year.fy}-${what}.csv`;

/** Tax return label summary (design spec, "Tax return label summary (individual)"). */
export function labelSummaryReport(year: TaxYearResult, ctx: ReportContext): CsvReport {
  const unconfirmed = year.labels.filter((l) => l.status !== 'confirmed').length;
  const rows: Cell[][] = [
    ...header('Tax return label summary', year, unconfirmed),
    ['label', 'description', 'amount_aud', 'status'],
    ...year.labels.map((l) => [l.label, l.description, money(l.amountAud), STATUS_TEXT[l.status]]),
    [],
    ['CGT method statement (ITAA 1997 s 102-5)'],
    ['total_current_year_gains', money(year.cgt.totalCurrentYearGains)],
    ['current_year_losses', money(year.cgt.currentYearLosses)],
    ['current_year_losses_applied', money(year.cgt.currentYearLossesApplied)],
    ['prior_year_losses_applied', money(year.cgt.priorYearLossesApplied)],
    ['discount_percentage', money(year.cgt.discountPercentage * 100)],
    ['discount_amount', money(year.cgt.discountAmount)],
    ['net_capital_gain', money(year.cgt.netCapitalGain)],
    ['losses_carried_forward', money(year.cgt.lossesCarriedForward)],
    ...footer(ctx, year),
  ];
  return { fileName: fileName(year, 'label-summary'), csv: csv(rows) };
}

/** CGT schedule: one row per parcel consumed (design spec, "CGT schedule CSV columns"). */
export function cgtScheduleReport(year: TaxYearResult, ctx: ReportContext): CsvReport {
  const unconfirmed = year.disposals.filter((d) => d.status !== 'confirmed').length;
  const rows: Cell[][] = [
    ...header('CGT schedule', year, unconfirmed),
    [
      'fy',
      'account',
      'symbol',
      'parcel_id',
      'acquired',
      'disposed',
      'units',
      'cost_base_aud',
      'reduced_cost_base_aud',
      'proceeds_aud',
      'gain_aud',
      'held_days',
      'discount_eligible',
      'matching',
      'event',
      'status',
      'notes',
    ],
    ...year.disposals.map((d) => [
      year.fy,
      ctx.accountName(d.accountId),
      d.symbol ?? d.assetId,
      d.parcelId,
      d.acquired,
      d.disposed,
      d.units,
      money(d.costBase),
      money(d.reducedCostBase),
      money(d.proceeds),
      money(d.gainOrLoss),
      d.heldDays,
      d.discountEligible,
      d.matching ?? '',
      d.kind === 'sale' ? 'A1 sale' : 'Return of capital over cost base',
      STATUS_TEXT[d.status],
      d.notes.join('; '),
    ]),
    ...footer(ctx, year),
  ];
  return { fileName: fileName(year, 'cgt-schedule'), csv: csv(rows) };
}

const HOLDING_TEXT = {
  pass: 'Passed',
  fail: 'Failed',
  partial: 'Part passed',
  no_units: 'No units on ex-date',
} as const;

/** Income schedule: one row per payment (design spec, "Other reports"). */
export function incomeScheduleReport(year: TaxYearResult, ctx: ReportContext): CsvReport {
  const statusOf = (i: TaxYearResult['income'][number]): Status =>
    [i.amountsStatus, i.fyStatus, i.creditStatus].includes('needs_review')
      ? 'needs_review'
      : [i.amountsStatus, i.fyStatus, i.creditStatus].includes('estimated')
        ? 'estimated'
        : 'confirmed';
  const unconfirmed =
    year.income.filter((i) => statusOf(i) !== 'confirmed').length +
    year.interest.filter((i) => i.status !== 'confirmed').length;
  const rows: Cell[][] = [
    ...header('Income schedule', year, unconfirmed),
    [
      'date',
      'account',
      'symbol',
      'kind',
      'period_end',
      'record_date',
      'cash_aud',
      'franked_aud',
      'unfranked_aud',
      'franking_credit_aud',
      'credit_allowed_aud',
      'tfn_withheld_aud',
      'foreign_tax_aud',
      'non_resident_withheld_aud',
      'holding_period',
      'status',
      'note',
    ],
    ...year.income.map((i) => [
      i.paymentDate,
      ctx.accountName(i.accountId),
      i.symbol ?? i.assetId,
      i.structure === 'etf_amit' || i.structure === 'managed_fund'
        ? 'Trust distribution (taxed from the annual statement)'
        : 'Dividend',
      i.periodEnd,
      i.recordDate,
      money(i.cashAud),
      money(i.frankedAud),
      money(i.unfrankedAud),
      money(i.frankingCreditAud),
      money(i.eligibleCreditAud),
      money(i.tfnWithheldAud),
      money(i.foreignTaxAud),
      money(i.nonResidentWithheldAud),
      i.holdingPeriod ? HOLDING_TEXT[i.holdingPeriod.outcome] : '',
      STATUS_TEXT[statusOf(i)],
      i.creditNote ?? '',
    ]),
    ...year.interest.map((i) => [
      i.date,
      ctx.accountName(i.accountId),
      '',
      'Interest',
      '',
      '',
      money(i.amountAud),
      '',
      '',
      '',
      '',
      money(i.tfnWithheldAud),
      '',
      '',
      '',
      STATUS_TEXT[i.status],
      '',
    ]),
    ...footer(ctx, year),
  ];
  return { fileName: fileName(year, 'income-schedule'), csv: csv(rows) };
}

/** Cost base register: open parcels with every adjustment applied (design spec, "Other reports"). */
export function costBaseRegisterReport(
  year: TaxYearResult,
  parcels: Parcel[],
  ctx: ReportContext,
): CsvReport {
  const open = parcels
    .filter((p) => p.units > 1e-9)
    .sort(
      (a, b) =>
        (a.symbol ?? '').localeCompare(b.symbol ?? '') || a.acquired.localeCompare(b.acquired),
    );
  const statusOf = (p: Parcel): Status =>
    [p.status, ...p.adjustments.map((a) => a.status)].includes('needs_review')
      ? 'needs_review'
      : [p.status, ...p.adjustments.map((a) => a.status)].includes('estimated')
        ? 'estimated'
        : 'confirmed';
  const unconfirmed = open.filter((p) => statusOf(p) !== 'confirmed').length;
  const rows: Cell[][] = [
    ...header('Cost base register (parcels held now)', year, unconfirmed),
    [
      'account',
      'symbol',
      'parcel_id',
      'acquired',
      'discount_eligible_from',
      'units',
      'cost_base_aud',
      'reduced_cost_base_aud',
      'adjustments_aud',
      'adjustment_count',
      'status',
    ],
    ...open.map((p) => [
      ctx.accountName(p.accountId),
      p.symbol ?? p.assetId,
      p.id,
      p.acquired,
      // A sale from this day passes the 12-month test (s 115-25(1)).
      discountEligibleFrom(p.acquired),
      p.units,
      money(p.costBase),
      money(p.reducedCostBase),
      money(p.adjustments.reduce((t, a) => t + a.amountAud, 0)),
      p.adjustments.length,
      STATUS_TEXT[statusOf(p)],
    ]),
    ...footer(ctx, year),
  ];
  return { fileName: fileName(year, 'cost-base-register'), csv: csv(rows) };
}
