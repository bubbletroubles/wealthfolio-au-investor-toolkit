// Every portfolio report's CSV carries every figure it is made from (design spec, "Portfolio
// reports"): see reports-test-helpers.ts. Synthetic fixtures only (CLAUDE.md, "Data privacy").
import { describe, expect, it } from 'vitest';
import type { PerformanceRow } from './performance';
import type { CsvReport } from './reports';
import {
  performanceCsv,
  soldSecuritiesCsv,
  taxableIncomeCsv,
  unrealisedCsv,
} from './reports-portfolio';
import {
  as,
  type Columns,
  compare,
  ctx,
  ID,
  REASONS,
  STATUS,
  SYMBOL,
  tableOf,
  year,
} from './reports-test-helpers';
import type { SoldSecurityRow } from './sold-securities';
import type { TaxableIncomeRow } from './taxable-income';
import type { UnrealisedRow } from './unrealised';

describe('portfolio reports', () => {
  const totalRow = (rows: string[][], file: CsvReport, first: string) => {
    const { head } = tableOf(file, first);
    return Object.fromEntries(head.map((h, i) => [h, rows[rows.length - 1]![i]]));
  };

  it('performance has every figure of every holding, and of the total', () => {
    const row: PerformanceRow = {
      assetId: 'x1',
      symbol: 'ABC',
      startUnits: 1.5,
      endUnits: 2.5,
      endPriced: true,
      startValue: 10.01,
      endValue: 11.01,
      purchases: 12.01,
      reinvested: 13.01,
      proceeds: 14.01,
      capitalReturns: 15.01,
      capitalGain: 16.01,
      dividends: 17.01,
      frankingCredits: 18.01,
      foreignTaxCredits: 19.01,
      totalReturn: 20.01,
      percent: {
        capitalGain: 0.21,
        dividends: 0.22,
        frankingCredits: 0.23,
        foreignTaxCredits: 0.24,
        totalReturn: 0.25,
      },
      status: 'estimated',
      notes: ['One.', 'Two, three.'],
    };
    const unnamed: PerformanceRow = { ...row, symbol: null, percent: null, notes: [] };
    const columns: Columns<PerformanceRow> = {
      assetId: SYMBOL,
      symbol: as('holding', (r) => r.symbol ?? r.assetId),
      startUnits: as('start_units', (r) => r.startUnits),
      endUnits: as('end_units', (r) => r.endUnits),
      endPriced: 'a holding with no price has a note',
      startValue: as('start_value', (r) => r.startValue),
      endValue: as('end_value', (r) => r.endValue),
      purchases: as('purchases', (r) => r.purchases),
      reinvested: 'part of purchases; only the chart shows it apart',
      proceeds: as('proceeds', (r) => r.proceeds),
      capitalReturns: as('capital_returns', (r) => r.capitalReturns),
      capitalGain: as('capital_gain', (r) => r.capitalGain),
      dividends: as('dividends', (r) => r.dividends),
      frankingCredits: as('franking_credits', (r) => r.frankingCredits),
      foreignTaxCredits: as('foreign_tax_credits', (r) => r.foreignTaxCredits),
      totalReturn: as('total_return', (r) => r.totalReturn),
      percent: {
        capital_gain_pct: (r) => r.percent && 21,
        dividends_pct: (r) => r.percent && 22,
        franking_credits_pct: (r) => r.percent && 23,
        foreign_tax_credits_pct: (r) => r.percent && 24,
        total_return_pct: (r) => r.percent && 25,
      },
      status: as('status', (r) => STATUS[r.status]),
      reasons: REASONS,
      notes: as('notes', (r) => r.notes.join(' ')),
    };
    const { assetId: _a, symbol: _s, startUnits: _u, endUnits: _e, ...totals } = row;
    const file = performanceCsv(
      { start: '2025-07-01', end: '2026-06-30', rows: [row, unnamed], totals },
      'Me',
      ctx,
    );
    const { rows, got, want } = compare(file, 'holding', [row, unnamed], columns);
    expect(got).toEqual(want);
    expect(rows).toHaveLength(3);
    const total = totalRow(rows, file, 'holding');
    expect(total).toMatchObject({ holding: 'Total', purchases: '12.01', total_return_pct: '25' });
    expect(total.status).toBe('Estimated');
  });

  it('unrealised CGT has every figure of every parcel, and the totals', () => {
    const row: UnrealisedRow = {
      parcelId: 'p1',
      accountId: 'a1',
      assetId: 'x1',
      symbol: 'ABC',
      acquired: '2025-01-02',
      units: 11.5,
      costBase: 21.01,
      price: 3.456,
      marketValue: 22.01,
      gain: 23.01,
      discountEligibleFrom: '2026-01-03',
      discountEligibleNow: true,
      discount: 'Gain to 30 June 2027',
      rule: 'deemed_sale',
      deferredGain: 24.01,
      post2027Gain: -25.01,
      estimatedTaxableGain: 26.01,
      status: 'estimated',
      notes: ['One.', 'Two.'],
    };
    const unpriced: UnrealisedRow = {
      ...row,
      price: null,
      deferredGain: null,
      post2027Gain: null,
      status: 'needs_review',
    };
    const columns: Columns<UnrealisedRow> = {
      parcelId: 'in the cost base register; the account and date tell parcels apart',
      accountId: as('account', (r) => `Account ${r.accountId}, main`),
      assetId: SYMBOL,
      symbol: as('holding', (r) => r.symbol),
      acquired: as('acquired', (r) => r.acquired),
      units: as('units', (r) => r.units),
      costBase: as('cost_base', (r) => r.costBase),
      price: as('price', (r) => r.price),
      marketValue: as('market_value', (r) => r.marketValue),
      gain: as('gain', (r) => r.gain),
      discountEligibleFrom: as('discount_eligible_from', (r) => r.discountEligibleFrom),
      discountEligibleNow: as('discount_eligible_now', (r) => r.discountEligibleNow),
      discount: as('cgt_discount', (r) => r.discount),
      rule: as('rules', () => 'Deemed sale at 30 June 2027'),
      deferredGain: as('deferred_gain', (r) => r.deferredGain),
      post2027Gain: as('post_2027_gain', (r) => r.post2027Gain),
      estimatedTaxableGain: as('estimated_taxable_gain', (r) => r.estimatedTaxableGain),
      status: as('status', (r) => STATUS[r.status]),
      reasons: REASONS,
      notes: as('notes', (r) => r.notes.join(' ')),
    };
    const totals = {
      costBase: 31.01,
      marketValue: 32.01,
      gain: 33.01,
      estimatedTaxableGain: 34.01,
      status: 'needs_review' as const,
    };
    const file = unrealisedCsv({ asOf: '2027-08-01', rows: [row, unpriced], totals }, 'Me', ctx);
    const { rows, got, want } = compare(file, 'holding', [row, unpriced], columns);
    expect(got).toEqual(want);
    expect(rows).toHaveLength(3);
    expect(totalRow(rows, file, 'holding')).toMatchObject({
      holding: 'Total',
      cost_base: '31.01',
      market_value: '32.01',
      gain: '33.01',
      estimated_taxable_gain: '34.01',
      status: 'Needs review',
    });
  });

  it('taxable income has every figure of every holding, and of the total', () => {
    const row: TaxableIncomeRow = {
      assetId: 'x1',
      symbol: 'ABC',
      kind: 'trust',
      cash: 1.01,
      franked: 2.01,
      unfranked: 3.01,
      frankingCredits: 4.01,
      tfnWithheld: 5.01,
      trustIncome: 6.01,
      trustFranked: 7.01,
      capitalGains: 8.01,
      foreignIncome: 9.01,
      cfcIncome: 10.01,
      foreignTaxOffset: 11.01,
      amitExcess: 12.01,
      amitShortfall: 13.01,
      status: 'estimated',
      notes: ['One.', 'Two.'],
    };
    const company: TaxableIncomeRow = { ...row, symbol: null, kind: 'company', notes: [] };
    const columns: Columns<TaxableIncomeRow> = {
      assetId: SYMBOL,
      symbol: as('holding', (r) => r.symbol ?? r.assetId),
      kind: as('type', (r) => (r.kind === 'trust' ? 'Trust or ETF' : 'Company')),
      cash: as('cash', (r) => r.cash),
      franked: as('franked', (r) => r.franked),
      unfranked: as('unfranked', (r) => r.unfranked),
      frankingCredits: as('franking_credits', (r) => r.frankingCredits),
      tfnWithheld: as('tfn_withheld', (r) => r.tfnWithheld),
      trustIncome: as('trust_income_13U', (r) => r.trustIncome),
      trustFranked: as('trust_franked_13C', (r) => r.trustFranked),
      capitalGains: as('capital_gains_18H', (r) => r.capitalGains),
      foreignIncome: as('foreign_income_20E', (r) => r.foreignIncome),
      cfcIncome: as('cfc_income_19K', (r) => r.cfcIncome),
      foreignTaxOffset: as('foreign_tax_paid', (r) => r.foreignTaxOffset),
      amitExcess: as('amit_excess', (r) => r.amitExcess),
      amitShortfall: as('amit_shortfall', (r) => r.amitShortfall),
      status: as('status', (r) => STATUS[r.status]),
      reasons: REASONS,
      notes: as('notes', (r) => r.notes.join(' ')),
    };
    const file = taxableIncomeCsv({ fy: 2025, rows: [row, company], totals: row }, year(), ctx);
    const { rows, got, want } = compare(file, 'holding', [row, company], columns);
    expect(got).toEqual(want);
    expect(rows).toHaveLength(3);
    expect(totalRow(rows, file, 'holding')).toMatchObject({
      holding: 'Total',
      cash: '1.01',
      amit_shortfall: '13.01',
      status: 'Estimated',
    });
  });

  it.each([
    ['with no deferred gain', 0],
    ['and the deferred gain in a year with one (s 102-6(3))', 6.01],
  ])('sold securities has every figure of every sale, and of the total, %s', (_when, deferred) => {
    const row: SoldSecurityRow = {
      id: 's1',
      activityId: 's1',
      kind: 'sale',
      date: '2025-03-04',
      accountId: 'a1',
      assetId: 'x1',
      symbol: 'ABC',
      units: 11.5,
      parcels: 3,
      matching: 'MINIMISE_CGT',
      matchingFrom: { source: 'portfolio' },
      status: 'estimated',
      proceeds: 1.01,
      costBase: 2.01,
      discountableGain: 3.01,
      otherGain: 4.01,
      loss: 5.01,
      deferredGain: deferred,
    };
    const excess: SoldSecurityRow = {
      ...row,
      kind: 'capital_return_excess',
      matching: null,
      matchingFrom: undefined,
    };
    const columns: Columns<SoldSecurityRow> = {
      id: ID,
      activityId: ID,
      kind: as('event', (r) => (r.kind === 'sale' ? 'Sale' : 'Capital return above cost base')),
      date: as('date', (r) => r.date),
      accountId: as('account', (r) => `Account ${r.accountId}, main`),
      assetId: SYMBOL,
      symbol: as('holding', (r) => r.symbol),
      units: as('units', (r) => r.units),
      parcels: as('parcels', (r) => r.parcels),
      matching: as('matching', (r) => r.matching),
      matchingFrom: as('matching_from', (r) => r.matchingFrom && 'Portfolio default'),
      status: as('status', (r) => STATUS[r.status]),
      reasons: REASONS,
      proceeds: as('proceeds', (r) => r.proceeds),
      costBase: as('cost_base', (r) => r.costBase),
      discountableGain: as('discountable_gain', (r) => r.discountableGain),
      otherGain: as('other_gain', (r) => r.otherGain),
      loss: as('loss', (r) => r.loss),
      deferredGain: deferred ? as('deferred_gain', (r) => r.deferredGain) : 'none this year',
    };
    const report = { fy: 2025, rows: [row, excess], totals: { ...row } };
    const file = soldSecuritiesCsv(report, year(), ctx);
    const { rows, got, want } = compare(file, 'date', [row, excess], columns);
    expect(got).toEqual(want);
    expect(rows).toHaveLength(3);
    expect(totalRow(rows, file, 'date')).toMatchObject({
      date: 'Total',
      proceeds: '1.01',
      loss: '5.01',
      status: 'Estimated',
      ...(deferred && { deferred_gain: '6.01' }),
    });
  });
});
