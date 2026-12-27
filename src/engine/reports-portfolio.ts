// Portfolio report exports (design spec, "Portfolio reports"): performance, unrealised CGT,
// taxable income and sold securities, as CSV. Performance and unrealised are estimates for
// comparison and planning, not tax-return figures, so their header says so.
import type { TaxYearResult } from './compute';
import type { PerformanceReport } from './performance';
import {
  csv,
  type Cell,
  type CsvReport,
  fileName,
  footer,
  header,
  money,
  type ReportContext,
  slug,
  STATUS_TEXT,
} from './reports-csv';
import type { SoldSecuritiesReport } from './sold-securities';
import type { TaxableIncomeReport } from './taxable-income';
import type { UnrealisedReport, UnrealisedRule } from './unrealised';

export const RULE_TEXT: Record<UnrealisedRule, string> = {
  current: 'Current rules',
  deemed_sale: 'Deemed sale at 30 June 2027',
  foreign_resident: 'Foreign resident: no deemed sale',
  post_2027_purchase: 'Bought from 1 July 2027',
  pre_cgt: 'Pre-CGT (bought before 20 September 1985)',
};

export const PORTFOLIO_NOT_FOR_LODGING =
  'Portfolio report - not for lodging. Estimates for comparison and planning only.';

/** Leading rows of a report that is not a tax-return file. */
function portfolioHeader(title: string, scope: string, period: string): Cell[][] {
  return [[`${title} - ${scope} - ${period}`], [PORTFOLIO_NOT_FOR_LODGING], []];
}

function portfolioFooter(ctx: ReportContext): Cell[][] {
  return [[], [`Generated ${ctx.generatedAt.slice(0, 10)}.`], ...ctx.footer.map((l) => [l])];
}

const portfolioFile = (scope: string, what: string, date: string) =>
  `au-portfolio-${slug(scope)}-${what}-${date}.csv`;

/** A share as a percentage with two decimals (0.1234 → 12.34). */
const pct = (n: number | undefined) => (n == null ? null : Math.round(n * 10000) / 100);

/** Performance report (design spec, "Performance report"). scope names the accounts covered. */
export function performanceCsv(
  report: PerformanceReport,
  scope: string,
  ctx: ReportContext,
): CsvReport {
  const period = `${report.start ?? 'since first purchase'} to ${report.end}`;
  const t = report.totals;
  const rows: Cell[][] = [
    ...portfolioHeader('Performance', scope, period),
    [
      'holding',
      'start_units',
      'end_units',
      'start_value',
      'purchases',
      'proceeds',
      'capital_returns',
      'end_value',
      'capital_gain',
      'dividends',
      'franking_credits',
      'foreign_tax_credits',
      'total_return',
      'capital_gain_pct',
      'dividends_pct',
      'franking_credits_pct',
      'foreign_tax_credits_pct',
      'total_return_pct',
      'status',
      'notes',
    ],
    ...[...report.rows, { ...t, symbol: 'Total', assetId: '', notes: [] as string[] }].map((r) => [
      r.symbol ?? r.assetId,
      'startUnits' in r ? r.startUnits : null,
      'endUnits' in r ? r.endUnits : null,
      money(r.startValue),
      money(r.purchases),
      money(r.proceeds),
      money(r.capitalReturns),
      money(r.endValue),
      money(r.capitalGain),
      money(r.dividends),
      money(r.frankingCredits),
      money(r.foreignTaxCredits),
      money(r.totalReturn),
      pct(r.percent?.capitalGain),
      pct(r.percent?.dividends),
      pct(r.percent?.frankingCredits),
      pct(r.percent?.foreignTaxCredits),
      pct(r.percent?.totalReturn),
      STATUS_TEXT[r.status],
      r.notes.join(' '),
    ]),
    [],
    [
      'Capital gain = end value - start value - purchases + proceeds + capital returns. Total return = capital gain + dividends + franking credits + foreign tax credits. Percentages are of start value plus purchases, not annualised.',
    ],
    ...portfolioFooter(ctx),
  ];
  // The start is in the name, so a year and since first purchase that both end today differ.
  const what = `performance-${report.start ?? 'since-first-purchase'}`;
  return { fileName: portfolioFile(scope, what, report.end), csv: csv(rows) };
}

/** Unrealised CGT report (design spec, "Unrealised gains"). */
export function unrealisedCsv(
  report: UnrealisedReport,
  scope: string,
  ctx: ReportContext,
): CsvReport {
  const t = report.totals;
  const rows: Cell[][] = [
    ...portfolioHeader('Unrealised CGT', scope, `as at ${report.asOf}`),
    [
      'holding',
      'account',
      'acquired',
      'units',
      'cost_base',
      'price',
      'market_value',
      'gain',
      'discount_eligible_from',
      'discount_eligible_now',
      'cgt_discount',
      'rules',
      'deferred_gain',
      'post_2027_gain',
      'estimated_taxable_gain',
      'status',
      'notes',
    ],
    ...report.rows.map((r) => [
      r.symbol ?? r.assetId,
      ctx.accountName(r.accountId),
      r.acquired,
      r.units,
      money(r.costBase),
      r.price,
      money(r.marketValue),
      money(r.gain),
      r.discountEligibleFrom,
      r.discountEligibleNow,
      r.discount,
      RULE_TEXT[r.rule],
      r.deferredGain == null ? null : money(r.deferredGain),
      r.post2027Gain == null ? null : money(r.post2027Gain),
      money(r.estimatedTaxableGain),
      STATUS_TEXT[r.status],
      r.notes.join(' '),
    ]),
    [
      'Total',
      null,
      null,
      null,
      money(t.costBase),
      null,
      money(t.marketValue),
      money(t.gain),
      null,
      null,
      null,
      null,
      null,
      null,
      money(t.estimatedTaxableGain),
      STATUS_TEXT[t.status],
      null,
    ],
    [],
    [
      'Estimated taxable gain is for each parcel sold on this date, before capital losses from other parcels. From 1 July 2027 an individual or trust that is not a foreign resident gets the deemed sale at 30 June 2027 (Subdiv 112-E): the deferred gain keeps the discount if the parcel was held 12 months, and the gain after it gets none but is indexed by the CPI once held 12 months, where the CPI quarters are published. A foreign resident has no deemed sale and gets no discount on a CGT event from then (s 112-155(1)(d), s 115-100). A super fund keeps its discount. A parcel bought before 20 September 1985 (pre-CGT) has its gain to 30 June 2027 disregarded (s 104-10(5), s 112-175).',
    ],
    ...portfolioFooter(ctx),
  ];
  return { fileName: portfolioFile(scope, 'unrealised-cgt', report.asOf), csv: csv(rows) };
}

/** Taxable income report (design spec, "Taxable income report"). */
export function taxableIncomeCsv(
  report: TaxableIncomeReport,
  year: TaxYearResult,
  ctx: ReportContext,
  /** The Account or Holding filter, when the file covers only part of the year. */
  filter?: string | null,
): CsvReport {
  const unconfirmed = report.rows.filter((r) => r.status !== 'confirmed').length;
  const t = report.totals;
  const rows: Cell[][] = [
    ...header('Taxable income', year, unconfirmed, filter),
    [
      'holding',
      'type',
      'cash',
      'franked',
      'unfranked',
      'franking_credits',
      'tfn_withheld',
      'trust_income_13U',
      'trust_franked_13C',
      'capital_gains_18H',
      'foreign_income_20E',
      'cfc_income_19K',
      'foreign_tax_paid',
      'amit_excess',
      'amit_shortfall',
      'status',
      'notes',
    ],
    ...[...report.rows, { ...t, symbol: 'Total', assetId: '', kind: null, notes: [] }].map((r) => [
      r.symbol ?? r.assetId,
      r.kind === 'trust' ? 'Trust or ETF' : r.kind === 'company' ? 'Company' : null,
      money(r.cash),
      money(r.franked),
      money(r.unfranked),
      money(r.frankingCredits),
      money(r.tfnWithheld),
      money(r.trustIncome),
      money(r.trustFranked),
      money(r.capitalGains),
      money(r.foreignIncome),
      money(r.cfcIncome),
      money(r.foreignTaxOffset),
      money(r.amitExcess),
      money(r.amitShortfall),
      STATUS_TEXT[r.status],
      r.notes.join(' '),
    ]),
    ...footer(ctx, year),
  ];
  return { fileName: fileName(year, 'taxable-income', filter), csv: csv(rows) };
}

/** Sold securities report (design spec, "Sold securities report"). */
export function soldSecuritiesCsv(
  report: SoldSecuritiesReport,
  year: TaxYearResult,
  ctx: ReportContext,
  /** The Account or Holding filter, when the file covers only part of the year. */
  filter?: string | null,
): CsvReport {
  const unconfirmed = report.rows.filter((r) => r.status !== 'confirmed').length;
  const t = report.totals;
  // From 1 July 2027: the deferred gains among the gains (s 102-6(3)); earlier years keep their columns.
  const deferred = report.rows.some((r) => r.deferredGain > 0);
  const ofWhich = (x: { deferredGain: number }): Cell[] =>
    deferred ? [money(x.deferredGain)] : [];
  const rows: Cell[][] = [
    ...header('Sold securities', year, unconfirmed, filter),
    [
      'date',
      'holding',
      'account',
      'event',
      'units',
      'parcels',
      'proceeds',
      'cost_base',
      'discountable_gain',
      'other_gain',
      'loss',
      ...(deferred ? ['deferred_gain'] : []),
      'matching',
      'status',
    ],
    ...report.rows.map((r) => [
      r.date,
      r.symbol ?? r.assetId,
      ctx.accountName(r.accountId),
      r.kind === 'sale' ? 'Sale' : 'Capital return above cost base',
      r.units,
      r.parcels,
      money(r.proceeds),
      money(r.costBase),
      money(r.discountableGain),
      money(r.otherGain),
      money(r.loss),
      ...ofWhich(r),
      r.matching,
      STATUS_TEXT[r.status],
    ]),
    [
      'Total',
      null,
      null,
      null,
      null,
      null,
      money(t.proceeds),
      money(t.costBase),
      money(t.discountableGain),
      money(t.otherGain),
      money(t.loss),
      ...ofWhich(t),
      null,
      STATUS_TEXT[t.status],
    ],
    [],
    [
      'Gains are before capital losses and the CGT discount. Capital gains distributed by trusts are in the taxable income report; the label summary has the net capital gain.' +
        (deferred
          ? ' From 1 July 2027 a sale of units held on 30 June 2027 makes a deferred gain or loss to that day (deferred_gain, among the gains) and another after it.'
          : ''),
    ],
    ...footer(ctx, year),
  ];
  return { fileName: fileName(year, 'sold-securities', filter), csv: csv(rows) };
}
