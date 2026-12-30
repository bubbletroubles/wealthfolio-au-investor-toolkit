// Every file for a tax agent carries every figure it is made from (design spec, "Reports and
// exports"): see reports-test-helpers.ts. Synthetic fixtures only (CLAUDE.md, "Data privacy").
import { describe, expect, it } from 'vitest';
import type { TaxYearResult } from './compute';
import {
  cgtScheduleReport,
  costBaseRegisterReport,
  incomeScheduleReport,
  labelSummaryReport,
} from './reports';
import {
  as,
  type Columns,
  compare,
  ctx,
  ID,
  parse,
  REASONS,
  STATUS,
  SYMBOL,
  tableOf,
  year,
} from './reports-test-helpers';
import type { Disposal, Parcel, Post2027Parts } from './types';

describe('files for a tax agent', () => {
  const sale: Disposal = {
    activityId: 's1',
    kind: 'sale',
    accountId: 'a1',
    assetId: 'x1',
    symbol: 'ABC',
    parcelId: 'p1',
    acquired: '2024-01-02',
    disposed: '2025-03-04',
    units: 11.5,
    proceeds: 202.02,
    costBase: 303.03,
    reducedCostBase: 304.04,
    gainOrLoss: -101.01,
    heldDays: 427,
    discountEligible: true,
    matching: 'LIFO',
    matchingFrom: { source: 'holding' },
    status: 'estimated',
    notes: ['First note', 'second, with a comma'],
  };
  const excess: Disposal = {
    ...sale,
    kind: 'capital_return_excess',
    symbol: null,
    matching: null,
    matchingFrom: undefined,
    status: 'needs_review',
    notes: [],
  };
  const columns: Columns<Disposal> = {
    activityId: ID,
    kind: as('event', (d) => (d.kind === 'sale' ? 'A1 sale' : 'Return of capital over cost base')),
    accountId: as('account', (d) => `Account ${d.accountId}, main`),
    assetId: SYMBOL,
    symbol: as('symbol', (d) => d.symbol ?? d.assetId),
    parcelId: as('parcel_id', (d) => d.parcelId),
    acquired: as('acquired', (d) => d.acquired),
    disposed: as('disposed', (d) => d.disposed),
    units: as('units', (d) => d.units),
    proceeds: as('proceeds_aud', (d) => d.proceeds),
    costBase: as('cost_base_aud', (d) => d.costBase),
    reducedCostBase: as('reduced_cost_base_aud', (d) => d.reducedCostBase),
    gainOrLoss: as('gain_aud', (d) => d.gainOrLoss),
    heldDays: as('held_days', (d) => d.heldDays),
    discountEligible: as('discount_eligible', (d) => d.discountEligible),
    matching: as('matching', (d) => d.matching),
    matchingFrom: as('matching_from', (d) => d.matchingFrom && 'This holding, all accounts'),
    atSale: ID,
    paidAfterSale: ID,
    cpiMissing: 'said in the line’s note',
    adjustments: 'already in the cost base; the cost base register totals them for units held',
    splits: 'already in the units',
    post2027: 'its own columns, checked below',
    via: 'the transfers the units came through, read by the statement review',
    status: as('status', (d) => STATUS[d.status]),
    reasons: REASONS,
    notes: as('notes', (d) => d.notes.join('; ')),
  };

  it('the CGT schedule has every figure of every line', () => {
    const y = year({ fy: 2025, disposals: [sale, excess] });
    const { rows, got, want } = compare(cgtScheduleReport(y, ctx), 'fy', y.disposals, columns, {
      fy: () => 2025,
    });
    expect(got).toEqual(want);
    expect(rows).toHaveLength(2);
  });

  it('and from 1 July 2027 each line’s two gains, blank on a line without them (s 102-6)', () => {
    const parts: Columns<Post2027Parts> = {
      deferred: as('deferred_gain_aud', (p) => p.deferred),
      deferredDiscountable: as('deferred_discountable', (p) => p.deferredDiscountable),
      transitionValue: as('value_30_june_2027_aud', (p) => p.transitionValue),
      gain: as('gain_from_1_july_2027_aud', (p) => p.gain),
      costBase: as('cost_base_from_1_july_2027_aud', (p) => p.costBase),
      indexationFactor: as('indexation_factor', (p) => p.indexationFactor),
    };
    const split = {
      ...sale,
      post2027: {
        deferred: 51.51,
        deferredDiscountable: true,
        transitionValue: 52.52,
        gain: -53.53,
        costBase: 54.54,
        indexationFactor: 1.045,
      },
    };
    const y = year({ fy: 2028, disposals: [split, sale] });
    const more = Object.fromEntries(
      Object.values(parts).flatMap((c) =>
        typeof c === 'string'
          ? []
          : Object.entries(c).map(([h, f]) => [
              h,
              (d: Disposal) => (d.post2027 ? f(d.post2027) : ''),
            ]),
      ),
    );
    const { got, want } = compare(cgtScheduleReport(y, ctx), 'fy', y.disposals, columns, {
      fy: () => 2028,
      ...more,
    });
    expect(got).toEqual(want);
  });

  it('the income schedule has every payment and every interest amount', () => {
    type Line = TaxYearResult['income'][number];
    const dividend = {
      activityId: 'd1',
      accountId: 'a1',
      assetId: 'x1',
      symbol: 'ABC',
      paymentDate: '2025-03-04',
      periodEnd: '2024-12-31',
      recordDate: '2025-02-03',
      fy: 2025,
      fyStatus: 'confirmed',
      structure: 'ordinary_share',
      cashAud: 101.01,
      frankedAud: 102.02,
      unfrankedAud: 103.03,
      frankingCreditAud: 104.04,
      eligibleCreditAud: 105.05,
      creditNote: 'Credit note',
      taxWithheldAud: 109.09,
      taxFieldMeans: 'tfn',
      tfnWithheldAud: 106.06,
      foreignTaxAud: 107.07,
      nonResidentWithheldAud: 108.08,
      amountsStatus: 'estimated',
      holdingPeriod: { outcome: 'partial' },
      issues: [],
    } as unknown as Line;
    const trust: Line = { ...dividend, structure: 'etf_amit', creditNote: null };
    const interest = {
      activityId: 'i1',
      accountId: 'a2',
      date: '2025-05-06',
      amountAud: 201.01,
      tfnWithheldAud: 202.02,
      status: 'needs_review' as const,
    };
    const YEAR = 'the file is for one year';
    const DETAIL = 'behind the status; the amounts it checks are shown';
    const file = incomeScheduleReport(
      year({ income: [dividend, trust], interest: [interest] }),
      ctx,
    );
    const lines: Columns<Line> = {
      activityId: ID,
      accountId: as('account', (i) => `Account ${i.accountId}, main`),
      assetId: SYMBOL,
      symbol: as('symbol', (i) => i.symbol),
      paymentDate: as('date', (i) => i.paymentDate),
      periodEnd: as('period_end', (i) => i.periodEnd),
      recordDate: as('record_date', (i) => i.recordDate),
      fy: YEAR,
      fyStatus: 'the worst of the statuses is shown',
      fyNote: YEAR,
      structure: as('kind', (i) =>
        i.structure === 'etf_amit'
          ? 'Trust distribution (taxed from the annual statement)'
          : 'Dividend',
      ),
      cashAud: as('cash_aud', (i) => i.cashAud),
      parts: 'added together in the cash',
      frankedAud: as('franked_aud', (i) => i.frankedAud),
      unfrankedAud: as('unfranked_aud', (i) => i.unfrankedAud),
      frankingCreditAud: as('franking_credit_aud', (i) => i.frankingCreditAud),
      eligibleCreditAud: as('credit_allowed_aud', (i) => i.eligibleCreditAud),
      creditStatus: 'the worst of the statuses is shown',
      creditNote: as('note', (i) => i.creditNote),
      creditReasons: REASONS,
      creditAwaits: 'an answer asked for in Needs data',
      holdingPeriod: as('holding_period', () => 'Part passed'),
      amountsOff: DETAIL,
      creditOff: DETAIL,
      creditReview: DETAIL,
      taxWithheldAud: 'shown in the column for what the tax was',
      taxFieldMeans: 'says which tax column is filled',
      tfnWithheldAud: as('tfn_withheld_aud', (i) => i.tfnWithheldAud),
      foreignTaxAud: as('foreign_tax_aud', (i) => i.foreignTaxAud),
      nonResidentWithheldAud: as('non_resident_withheld_aud', (i) => i.nonResidentWithheldAud),
      amountsStatus: as('status', () => 'Estimated'),
      reasons: REASONS,
      amountsReasons: REASONS,
      onStatement: DETAIL,
      statementNotDue: DETAIL,
      statementSavedUnder: DETAIL,
      recordDates: DETAIL,
      issues: 'listed in Needs data; the file says how many there are',
    };
    const { rows, got, want } = compare(file, 'date', [dividend, trust], lines);
    expect(got).toEqual(want);
    expect(rows).toHaveLength(3);
    const { head } = tableOf(file, 'date');
    const last = Object.fromEntries(head.map((h, i) => [h, rows[2]![i]]).filter(([, v]) => v));
    expect(last).toEqual({
      date: '2025-05-06',
      account: 'Account a2, main',
      kind: 'Interest',
      cash_aud: '201.01',
      tfn_withheld_aud: '202.02',
      status: 'Needs review',
    });
  });

  it('the cost base register has every parcel held, and none sold', () => {
    const parcel: Parcel = {
      id: 'p1',
      accountId: 'a1',
      assetId: 'x1',
      symbol: 'ABC',
      acquired: '2024-01-02',
      units: 11.5,
      originalUnits: 20,
      costBase: 303.03,
      reducedCostBase: 304.04,
      adjustments: [
        { activityId: 'j1', date: '2025-06-30', amountAud: -5.05, status: 'confirmed' },
        { activityId: 'j2', date: '2026-06-30', amountAud: 2.02, status: 'estimated' },
      ] as Parcel['adjustments'],
      sourceActivityId: 'b1',
      via: [],
      status: 'confirmed',
    };
    const second = { ...parcel, id: 'p2', symbol: null, acquired: '2024-05-06', adjustments: [] };
    const sold = { ...parcel, id: 'p3', units: 0 };
    const register: Columns<Parcel> = {
      id: as('parcel_id', (p) => p.id),
      accountId: as('account', (p) => `Account ${p.accountId}, main`),
      assetId: SYMBOL,
      symbol: as('symbol', (p) => p.symbol ?? p.assetId),
      acquired: {
        acquired: (p) => p.acquired,
        discount_eligible_from: (p) => (p.id === 'p1' ? '2025-01-03' : '2025-05-07'),
        cgt_discount: () => 'Eligible',
      },
      units: as('units', (p) => p.units),
      originalUnits: 'the units held now are shown',
      costBase: as('cost_base_aud', (p) => p.costBase),
      reducedCostBase: as('reduced_cost_base_aud', (p) => p.reducedCostBase),
      adjustments: {
        adjustments_aud: (p) => (p.adjustments.length ? -3.03 : 0),
        adjustment_count: (p) => p.adjustments.length,
      },
      sourceActivityId: ID,
      via: ID,
      splits: 'already in the units',
      converted: as('notes', () => ''),
      status: as('status', (p) => (p.adjustments.length ? 'Estimated' : 'Confirmed')),
      reasons: REASONS,
    };
    // A holding with no symbol sorts first.
    const file = costBaseRegisterReport(year(), [parcel, sold, second], ctx, '2026-12-01');
    const { rows, got, want } = compare(file, 'account', [second, parcel], register);
    expect(got).toEqual(want);
    expect(rows).toHaveLength(2);
  });

  it('the label summary has every label, and every step of the method statement (s 102-5)', () => {
    const cgt: TaxYearResult['cgt'] = {
      totalCurrentYearGains: 1.01,
      deferredGains: 2.02,
      deferredAfterLosses: 3.03,
      currentYearLosses: 4.04,
      currentYearLossesApplied: 5.05,
      priorYearLosses: 6.6,
      priorYearLossesApplied: 6.06,
      discountableAfterLosses: 7.07,
      nonDiscountableAfterLosses: 8.08,
      discountPercentage: 0.5,
      discountAmount: 9.09,
      netCapitalGain: 10.1,
      lossesCarriedForward: 11.11,
      status: 'confirmed',
    };
    const labels: TaxYearResult['labels'] = [
      { label: '11S', description: 'Unfranked, amount', amountAud: 21.21, status: 'confirmed' },
      { label: '18A', description: 'Net gain', amountAud: 22.22, status: 'needs_review' },
    ];
    const file = labelSummaryReport(year({ cgt, labels }), ctx);
    const { rows, got, want } = compare(file, 'label', labels, {
      label: as('label', (l) => l.label),
      description: as('description', (l) => l.description),
      amountAud: as('amount_aud', (l) => l.amountAud),
      status: as('status', (l) => STATUS[l.status]),
      reasons: REASONS,
    });
    expect(got).toEqual(want);
    expect(rows).toHaveLength(2);
    const steps: Record<keyof Required<typeof cgt>, [string, number] | string> = {
      totalCurrentYearGains: ['total_current_year_gains', 1.01],
      deferredGains: ['deferred_gains', 2.02],
      deferredAfterLosses: ['deferred_gains_after_losses', 3.03],
      currentYearLosses: ['current_year_losses', 4.04],
      currentYearLossesApplied: ['current_year_losses_applied', 5.05],
      priorYearLosses: 'those applied, and what of them is left in the losses carried forward',
      priorYearLossesApplied: ['prior_year_losses_applied', 6.06],
      discountableAfterLosses: 'follows from the discount amount and percentage',
      nonDiscountableAfterLosses: 'the rest of the net capital gain',
      discountPercentage: ['discount_percentage', 50],
      discountAmount: ['discount_amount', 9.09],
      netCapitalGain: ['net_capital_gain', 10.1],
      lossesCarriedForward: ['losses_carried_forward', 11.11],
      status: 'on label 18A',
      reasons: REASONS,
    };
    const all = parse(file.csv);
    for (const s of Object.values(steps))
      if (typeof s !== 'string') expect(all).toContainEqual([s[0], String(s[1])]);
  });
});
