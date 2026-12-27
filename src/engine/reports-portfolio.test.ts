// Portfolio report exports as CSV (design spec, "Portfolio reports"). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { performanceReport } from './performance';
import type { PriceQuote } from './prices';
import type { ReportContext } from './reports';
import {
  performanceCsv,
  PORTFOLIO_NOT_FOR_LODGING,
  soldSecuritiesCsv,
  taxableIncomeCsv,
  unrealisedCsv,
} from './reports-portfolio';
import { soldSecuritiesReport } from './sold-securities';
import { taxableIncomeReport } from './taxable-income';
import { act, buy, divAnn, sell, settings } from './test-helpers';
import { unrealisedReport } from './unrealised';

const ctx: ReportContext = {
  accountName: (id) => (id === 'acc1' ? 'Broker, main' : id),
  footer: ['Not tax or financial advice.'],
  generatedAt: '2026-12-01T00:00:00Z',
};
const q = (date: string, close: number): PriceQuote => ({ date, close, currency: 'AUD' });

const activities = [
  buy('2024-01-10', 100, 10),
  sell('2025-03-01', 40, 20, { id: 's1' }),
  act({ type: 'DIVIDEND', date: '2025-04-01', amount: 70, id: 'd1' }),
];
const result = computeTax({
  activities,
  annotations: [divAnn('d1', { frankedAud: 70, unfrankedAud: 0, frankingCreditAud: 30 })],
  assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
  settings: settings(),
});
const year = result.years.find((y) => y.fy === 2025)!;
const lines = (s: string) => s.split('\r\n');

describe('performanceCsv', () => {
  const report = performanceReport({
    activities,
    income: result.years.flatMap((y) => y.income),
    statements: result.statements,
    prices: { VAS: [q('2026-12-01', 12)] },
    start: null,
    end: '2026-12-01',
  });
  const out = lines(performanceCsv(report, 'Me', ctx).csv);

  it('says it is not for lodging, and ends with the disclaimer footer', () => {
    expect(out[0]).toBe('Performance - Me - since first purchase to 2026-12-01');
    expect(out[1]).toBe(PORTFOLIO_NOT_FOR_LODGING);
    expect(out).toContain('Not tax or financial advice.');
  });

  it('lists each holding with capital gain, dividends, franking and foreign tax credits and a total row', () => {
    // Paid 1000; sold 40 for 800; 60 left at 12 = 720. Gain 520; dividend 70; credit 30; no foreign tax.
    expect(out).toContain('VAS,0,60,0,1000,800,0,720,520,70,30,0,620,52,7,3,0,62,Confirmed,');
    expect(out.some((l) => l.startsWith('Total,,,0,1000,800,0,720,520,70,30,0,620,'))).toBe(true);
  });

  it('names the file for the accounts, the start (so a year and since first purchase differ) and the end date', () => {
    expect(performanceCsv(report, 'Me', ctx).fileName).toBe(
      'au-portfolio-me-performance-since-first-purchase-2026-12-01.csv',
    );
  });

  it('puts the year start in the file name for a financial year ending today', () => {
    const year = performanceReport({
      activities,
      income: result.years.flatMap((y) => y.income),
      statements: result.statements,
      prices: { VAS: [q('2026-12-01', 12)] },
      start: '2026-07-01',
      end: '2026-12-01',
    });
    expect(performanceCsv(year, 'Me', ctx).fileName).toBe(
      'au-portfolio-me-performance-2026-07-01-2026-12-01.csv',
    );
  });
});

describe('unrealisedCsv', () => {
  it('lists each open parcel with its discount date and a total row', () => {
    const report = unrealisedReport(result.parcels, { VAS: [q('2026-12-01', 12)] }, '2026-12-01', {
      taxpayer: { entity: 'individual' },
    });
    const out = lines(unrealisedCsv(report, 'Me', ctx).csv);
    expect(out[1]).toBe(PORTFOLIO_NOT_FOR_LODGING);
    expect(out).toContain(
      'VAS,"Broker, main",2024-01-10,60,600,12,720,120,2025-01-11,true,Eligible,Current rules,,,60,Estimated,',
    );
    expect(out).toContain('Total,,,,600,,720,120,,,,,,,60,Estimated,');
  });

  it('says what the discount covers beside its date, with every row as wide as the header (s 112-160(3))', () => {
    const parcels = computeTax({
      activities: [buy('2026-07-02', 100, 10)],
      annotations: [],
      assetDefaults: [],
    }).parcels;
    const report = unrealisedReport(parcels, { VAS: [q('2026-12-26', 12)] }, '2026-12-26', {
      taxpayer: { entity: 'individual' },
    });
    const out = lines(unrealisedCsv(report, 'Me', ctx).csv);
    const header = out.find((l) => l.startsWith('holding,'))!;
    expect(header).toContain(',discount_eligible_from,discount_eligible_now,cgt_discount,rules,');
    expect(out).toContain(
      'VAS,"Broker, main",2026-07-02,100,1000,12,1200,200,2027-07-03,false,"Gain to 30 June 2027, from 2027-07-03",Current rules,,,200,Estimated,',
    );
    const total = out.find((l) => l.startsWith('Total,'))!;
    expect(total.split(',')).toHaveLength(header.split(',').length);
  });

  it('shows the deferred and post-2027 gains of a deemed sale at 30 June 2027 (Subdiv 112-E)', () => {
    const report = unrealisedReport(
      result.parcels,
      { VAS: [q('2027-06-30', 15), q('2027-08-15', 16)] },
      '2027-08-15',
      { taxpayer: { entity: 'individual' } },
    );
    const out = lines(unrealisedCsv(report, 'Me', ctx).csv);
    // 60 units, cost base 600: deferred 900 - 600 = 300, post 960 - 900 = 60, taxable 150 + 60.
    expect(out).toContain(
      'VAS,"Broker, main",2024-01-10,60,600,16,960,360,2025-01-11,true,Gain to 30 June 2027,Deemed sale at 30 June 2027,300,60,210,Estimated,',
    );
  });
});

describe('taxableIncomeCsv', () => {
  it('carries the year header, the holding rows and the footer', () => {
    const out = lines(taxableIncomeCsv(taxableIncomeReport(year), year, ctx).csv);
    expect(out[0]).toMatch(/^Taxable income - Me - /);
    expect(out.some((l) => l.startsWith('VAS,Company,70,70,0,'))).toBe(true);
    expect(out.some((l) => l.startsWith('Total,,70,70,0,'))).toBe(true);
    // Apart, so neither label is declared twice.
    expect(out.some((l) => l.includes(',foreign_income_20E,cfc_income_19K,'))).toBe(true);
    expect(out).toContain('Not tax or financial advice.');
  });
});

describe('tax CSVs with the Account or Holding filter on', () => {
  it('names the filter in the header and the file name, and says not to lodge from it', () => {
    const csv = soldSecuritiesCsv(soldSecuritiesReport(year), year, ctx, 'Broker');
    expect(csv.fileName).toBe('au-tax-me-fy2025-sold-securities-filtered-broker.csv');
    expect(lines(csv.csv)[0]).toBe('"Sold securities - Me, Broker only - FY 2024/25"');
    expect(lines(csv.csv)[1]).toMatch(/^"FILTERED - only Broker, not the whole year for Me\./);
    const income = taxableIncomeCsv(taxableIncomeReport(year), year, ctx, 'VAS');
    expect(income.fileName).toBe('au-tax-me-fy2025-taxable-income-filtered-vas.csv');
  });

  it('keeps the whole-year header and file name with no filter', () => {
    const csv = soldSecuritiesCsv(soldSecuritiesReport(year), year, ctx);
    expect(csv.fileName).toBe('au-tax-me-fy2025-sold-securities.csv');
    expect(csv.csv).not.toContain('FILTERED');
  });
});

describe('soldSecuritiesCsv', () => {
  it('shows one row per sale with the discountable gain (s 115-25)', () => {
    const csv = soldSecuritiesCsv(soldSecuritiesReport(year), year, ctx);
    const out = lines(csv.csv);
    expect(out).toContain(
      '2025-03-01,VAS,"Broker, main",Sale,40,1,800,400,400,0,0,FIFO,No default set,Confirmed',
    );
    expect(out).toContain('Total,,,,,,800,400,400,0,0,,,Confirmed');
    expect(csv.fileName).toBe('au-tax-me-fy2025-sold-securities.csv');
  });
});
