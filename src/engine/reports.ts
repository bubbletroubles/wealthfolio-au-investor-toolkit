// Year exports for the accountant (design spec, "Reports and exports"): label summary,
// CGT schedule, income schedule and cost base register, as CSV. Pure functions: the UI
// saves the text through the host's save dialog.
import { cgtRulesFor } from './cgt-2027';
import { isPreCgt } from './cgt-1985';
import { POST_2027_START } from './dates';
import { discountEligibleFrom, requiresPost2027Rules } from './discount';
import { discountToday } from './discount-wording';
import type { TaxYearResult } from './compute';
import { conversionText } from './foreign-currency';
import { FIRST_UNPUBLISHED_RETURN_FY, NOTE_RETURN_NOT_PUBLISHED } from './labels';
import { methodOriginText } from './matching';
import { returnEntries, type ReturnEntry, type ReturnSection } from './return-entries';
import type { Disposal, IsoDate, Parcel, Status } from './types';
import {
  csv,
  type Cell,
  type CsvReport,
  fileName,
  footer,
  header,
  money,
  type ReportContext,
  STATUS_TEXT,
} from './reports-csv';

export { csvCell, type CsvReport, type ReportContext } from './reports-csv';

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
    ...(year.cgt.deferredGains > 0
      ? [
          ['deferred_gains', money(year.cgt.deferredGains)],
          ['deferred_gains_after_losses', money(year.cgt.deferredAfterLosses)],
        ]
      : []),
    ['current_year_losses', money(year.cgt.currentYearLosses)],
    ['current_year_losses_applied', money(year.cgt.currentYearLossesApplied)],
    ['prior_year_losses_applied', money(year.cgt.priorYearLossesApplied)],
    ['discount_percentage', money(year.cgt.discountPercentage * 100)],
    ['discount_amount', money(year.cgt.discountAmount)],
    ['net_capital_gain', money(year.cgt.netCapitalGain)],
    ['losses_carried_forward', money(year.cgt.lossesCarriedForward)],
    ...(year.fy >= FIRST_UNPUBLISHED_RETURN_FY ? [[], [NOTE_RETURN_NOT_PUBLISHED]] : []),
    ...footer(ctx, year),
  ];
  return { fileName: fileName(year, 'label-summary'), csv: csv(rows) };
}

const SECTION_TEXT: Record<ReturnSection, string> = {
  interest: 'Interest',
  dividends: 'Dividends',
  funds: 'Managed fund distributions',
  foreign: 'Other foreign income',
  foreign_tax_offset: 'Foreign income tax offset',
  capital_gains: 'Capital gains or losses',
};

const MISSING_TEXT: Record<NonNullable<ReturnEntry['missing']>, string> = {
  statement: 'No annual tax statement entered',
  statement_not_due: 'Annual tax statement not issued yet',
  foreign_tax_claim: 'Foreign income tax offset (20O): how much to claim is not answered yet',
};

/**
 * What the screen says beside the capital gains, for whoever has only the file: the whole return's
 * totals have the holdings' gains in them, the funds' included (ITAA 1997 s 102-5(1), s 115-215(3)),
 * so adding a fund's to them would count it twice. The rows for checking are exactly what is
 * counted, so the notes point there: a printed 18H whose gains weren't entered has no such row.
 */
function capitalGainsNote(e: ReturnEntry, label: string): string {
  const total = label === '18H' || label === '18A';
  if (e.section === 'capital_gains') {
    if (e.accountId != null)
      return 'For checking only: already counted in the whole return figures';
    if (label === '18H') return 'Counts only the gains listed for checking in this section';
    // Steps 1 to 4 of the method statement (s 102-5(1)): the file has no row for these.
    return label === '18A'
      ? "Those gains after this year's and earlier years' losses, and any CGT discount"
      : '';
  }
  if (e.section !== 'funds' || !total) return '';
  const own = label === '18A' ? "The fund's own, before the taxpayer's losses" : "The fund's own";
  return `${own}. Do not add it to the whole return's ${label}: the gains counted there are listed for checking under Capital gains or losses`;
}

/** What myTax asks for, holding by holding (design spec, "By holding"). */
export function returnByHoldingReport(year: TaxYearResult, ctx: ReportContext): CsvReport {
  const entries = returnEntries(year);
  // A fund with no statement still has a row, or it would look as if there were nothing to enter.
  const rows = entries.flatMap((e): Cell[][] => {
    const who = [
      SECTION_TEXT[e.section],
      e.accountId == null ? 'Whole return' : (e.symbol ?? e.assetId ?? ''),
      e.accountId == null ? '' : ctx.accountName(e.accountId),
    ];
    return e.lines.length === 0
      ? [[...who, '', MISSING_TEXT[e.missing!], '', STATUS_TEXT[e.status], '']]
      : e.lines.map((l) => [
          ...who,
          l.label,
          l.description,
          money(l.amountAud),
          STATUS_TEXT[l.status],
          capitalGainsNote(e, l.label),
        ]);
  });
  const unconfirmed = entries
    .flatMap((e) => (e.lines.length === 0 ? [e.status] : e.lines.map((l) => l.status)))
    .filter((status) => status !== 'confirmed').length;
  return {
    fileName: fileName(year, 'return-by-holding'),
    csv: csv([
      ...header('Tax return by holding', year, unconfirmed),
      ['section', 'holding', 'account', 'label', 'description', 'amount_aud', 'status', 'note'],
      ...rows,
      ...(year.fy >= FIRST_UNPUBLISHED_RETURN_FY ? [[], [NOTE_RETURN_NOT_PUBLISHED]] : []),
      ...footer(ctx, year),
    ]),
  };
}

/** CGT schedule: one row per parcel consumed (design spec, "CGT schedule CSV columns"). */
export function cgtScheduleReport(year: TaxYearResult, ctx: ReportContext): CsvReport {
  const unconfirmed = year.disposals.filter((d) => d.status !== 'confirmed').length;
  // From 1 July 2027 each line's gains by category (s 102-6); earlier years keep their columns.
  const post2027 = year.disposals.some((d) => d.post2027);
  const parts = (d: Disposal): Cell[] => {
    if (!post2027) return [];
    const p = d.post2027;
    if (!p) return ['', '', '', '', '', ''];
    return [
      p.deferred == null ? '' : money(p.deferred),
      p.deferred == null ? '' : p.deferredDiscountable,
      p.transitionValue == null ? '' : money(p.transitionValue),
      money(p.gain),
      money(p.costBase),
      p.indexationFactor ?? '',
    ];
  };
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
      ...(post2027
        ? [
            'deferred_gain_aud',
            'deferred_discountable',
            'value_30_june_2027_aud',
            'gain_from_1_july_2027_aud',
            'cost_base_from_1_july_2027_aud',
            'indexation_factor',
          ]
        : []),
      'held_days',
      'discount_eligible',
      'matching',
      'matching_from',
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
      ...parts(d),
      d.heldDays,
      d.discountEligible,
      d.matching ?? '',
      d.matchingFrom ? methodOriginText(d.matchingFrom) : '',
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
        : // The whole dividend goes at 20E and 20M, its foreign tax towards 20O and any Australian
          // franking credit (a New Zealand franking company's) at 20F (question 20 Parts E-H).
          // The row's tax is the tax paid: over $1,000 for the year, 20O is the amount claimed
          // (s 770-75(2)), so the kind doesn't say the tax goes at 20O as it stands.
          i.taxFieldMeans === 'foreign'
          ? `Foreign dividend (20E, 20M; foreign tax paid counts towards 20O${i.frankingCreditAud > 0 ? '; franking credit at 20F' : ''})`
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

/**
 * Cost base register: open parcels with every adjustment applied (design spec, "Other reports").
 * `today` decides what the CGT discount covers.
 */
export function costBaseRegisterReport(
  year: TaxYearResult,
  parcels: Parcel[],
  ctx: ReportContext,
  today: IsoDate,
): CsvReport {
  const rules = cgtRulesFor(year.taxpayer);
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
      'cgt_discount',
      'units',
      'cost_base_aud',
      'reduced_cost_base_aud',
      'adjustments_aud',
      'adjustment_count',
      'status',
      'notes',
    ],
    ...open.map((p) => [
      ctx.accountName(p.accountId),
      p.symbol ?? p.assetId,
      p.id,
      p.acquired,
      // A sale from this day passes the 12-month test (s 115-25(1)). From 1 July 2027 a pre-CGT
      // parcel counts as bought again that day (s 112-175(2)(b), note 4).
      discountEligibleFrom(
        isPreCgt(p.acquired) && requiresPost2027Rules(today) ? POST_2027_START : p.acquired,
      ),
      // From 1 July 2027 that can be only the gain to 30 June 2027, or none (s 112-160(3)).
      discountToday(p.acquired, today, rules).short,
      p.units,
      money(p.costBase),
      money(p.reducedCostBase),
      money(p.adjustments.reduce((t, a) => t + a.amountAud, 0)),
      p.adjustments.length,
      STATUS_TEXT[statusOf(p)],
      // The rate used, for the user's records (ATO, "General information on average rates").
      p.converted ? conversionText(p.converted) : '',
    ]),
    ...footer(ctx, year),
  ];
  return { fileName: fileName(year, 'cost-base-register'), csv: csv(rows) };
}
