// The Performance report over time, for its chart (design spec, "Performance report", Chart).
// Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { closeOn, performanceReport, type PerformanceInput, type PriceQuote } from './performance';
import {
  addMonths,
  CHART_RANGES,
  chartDates,
  chartRangeStart,
  MAX_CHART_POINTS,
  performanceSeries,
} from './performance-series';
import { act, buy, divAnn, sell } from './test-helpers';
import type { TaxActivity } from './types';

const q = (date: string, close: number): PriceQuote => ({ date, close, currency: 'AUD' });

/** A close every day from start to end, rising by a cent a day from `from`. */
function dailyPrices(start: string, end: string, from: number): PriceQuote[] {
  const out: PriceQuote[] = [];
  for (let d = new Date(`${start}T00:00:00Z`), i = 0; d.toISOString().slice(0, 10) <= end; i++) {
    out.push(q(d.toISOString().slice(0, 10), from + i / 100));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function input(activities: TaxActivity[], start: string | null, end: string): PerformanceInput {
  const div = activities.find((a) => a.type === 'DIVIDEND');
  const r = computeTax({
    activities,
    annotations: div
      ? [divAnn(div.id, { frankedAud: 70, unfrankedAud: 0, frankingCreditAud: 30 })]
      : [],
    assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
  });
  return {
    activities,
    income: r.years.flatMap((y) => y.income),
    statements: r.statements,
    prices: { VAS: dailyPrices('2025-01-01', '2026-12-31', 10) },
    start,
    end,
  };
}

describe('chart ranges', () => {
  it('takes a month back to the same day, or the last day of a shorter month', () => {
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
    expect(addMonths('2024-03-31', -1)).toBe('2024-02-29');
    expect(addMonths('2026-01-15', -3)).toBe('2025-10-15');
    expect(addMonths('2026-12-06', -6)).toBe('2026-06-06');
  });

  it('starts each range back from today, FY at the start of the financial year and All with no start, for since the first purchase', () => {
    const today = '2026-12-06';
    expect(CHART_RANGES.map((r) => chartRangeStart(r, today))).toEqual([
      '2026-11-06',
      '2026-09-06',
      '2026-06-06',
      '2026-07-01',
      '2025-12-06',
      '2021-12-06',
      null,
    ]);
  });

  it('plots evenly spaced dates including both ends, never more than the most points', () => {
    const dates = chartDates('2021-12-06', '2026-12-06', undefined);
    expect(dates[0]).toBe('2021-12-06');
    expect(dates.at(-1)).toBe('2026-12-06');
    expect(dates.length).toBeLessThanOrEqual(MAX_CHART_POINTS);
    expect(chartDates('2026-11-06', '2026-12-06', undefined)).toHaveLength(31);
    expect(chartDates(null, '2026-12-06', '2026-12-01')).toHaveLength(6);
    expect(chartDates(null, '2026-12-06', undefined)).toEqual([]);
  });
});

describe('performanceSeries', () => {
  const activities = [
    buy('2025-02-03', 100, 10),
    act({ type: 'DIVIDEND', date: '2025-09-15', amount: 70, id: 'div' }),
    sell('2026-03-02', 40, 12),
  ];

  it('ends on the Performance report for the same period, so the chart and table agree', () => {
    for (const start of [null, '2025-07-01']) {
      const i = input(activities, start, '2026-12-01');
      const last = performanceSeries(i).at(-1)!;
      const t = performanceReport(i).totals;
      expect(last.date).toBe('2026-12-01');
      expect(last.marketValue).toBe(t.endValue);
      expect(last.capitalGain).toBe(t.capitalGain);
      expect(last.dividends).toBe(t.dividends);
      expect(last.taxCredits).toBe(t.frankingCredits + t.foreignTaxCredits);
      expect(last.totalReturn).toBe(t.totalReturn);
    }
  });

  it('counts the money put in as purchases less sale proceeds, with the start value for a dated range', () => {
    const since = performanceSeries(input(activities, null, '2026-12-01')).at(-1)!;
    // $1,000 paid; 40 sold at $12 = $480 back.
    expect(since.invested).toBe(1000 - 480);
    const fyInput = input(activities, '2025-07-01', '2026-12-01');
    const fy = performanceSeries(fyInput);
    // The range starts holding 100 units, valued as the report values the start (the close
    // before the first day), with nothing bought or sold yet.
    expect(fy[0]!.invested).toBe(performanceReport(fyInput).totals.startValue);
    expect(fy.at(-1)!.invested).toBe(fy[0]!.invested - 480);
  });

  it('adds the dividend and its franking credit to the return from their payment date', () => {
    const s = performanceSeries(input(activities, null, '2026-12-01'));
    const before = s.filter((p) => p.date < '2025-09-15').at(-1)!;
    const after = s.find((p) => p.date >= '2025-09-15')!;
    expect(before.dividends).toBe(0);
    expect(after.dividends).toBe(70);
    expect(after.taxCredits).toBe(30);
    expect(after.totalReturn).toBe(after.capitalGain + 70 + 30);
  });
});

describe('performanceSeries: where the series starts', () => {
  it('starts since first purchase at the purchase, not at an earlier cash deposit', () => {
    const deposit = act({ type: 'DEPOSIT', date: '2015-01-05', amount: 5000, assetId: null });
    const s = performanceSeries(input([deposit, buy('2025-02-03', 100, 10)], null, '2026-12-01'));
    expect(s[0]!.date).toBe('2025-02-03');
  });

  it('starts a dated range from the day of its start value, so the return starts at zero', () => {
    const s = performanceSeries(input([buy('2025-02-03', 100, 10)], '2025-07-01', '2026-06-30'));
    expect(s[0]!.date).toBe('2025-06-30');
    expect(s[0]!.totalReturn).toBe(0);
    expect(s[0]!.invested).toBe(s[0]!.marketValue);
  });

  it('gives two points to draw between when the range is a single day', () => {
    const dates = (start: string | null, bought: string) =>
      performanceSeries(input([buy(bought, 100, 10)], start, '2026-07-01')).map((p) => p.date);
    // The first day of a financial year, and the day of the first purchase.
    expect(dates('2026-07-01', '2025-02-03')).toEqual(['2026-06-30', '2026-07-01']);
    expect(dates(null, '2026-07-01')).toEqual(['2026-06-30', '2026-07-01']);
  });

  it('is empty when nothing was held in the range, as the report is', () => {
    const sold = [buy('2025-02-03', 100, 10), sell('2025-03-03', 100, 11)];
    expect(performanceSeries(input([], '2025-12-01', '2026-12-01'))).toEqual([]);
    expect(performanceSeries(input(sold, '2025-12-01', '2026-12-01'))).toEqual([]);
    expect(performanceSeries(input(sold, null, '2026-12-01'))).not.toEqual([]);
  });
});

describe('performanceSeries: missing prices', () => {
  it('names the holdings with no price on a date, where the report values them at $0', () => {
    const i = input([buy('2025-02-03', 100, 10)], null, '2026-12-01');
    const s = performanceSeries({
      ...i,
      prices: { VAS: dailyPrices('2026-01-01', '2026-12-31', 10) },
    });
    for (const p of s) {
      expect(p.unpriced).toEqual(p.date < '2026-01-01' ? ['VAS'] : []);
      if (p.unpriced.length) expect(p.status).toBe('needs_review');
    }
    expect(s[0]!.unpriced).toEqual(['VAS']);
    expect(s.at(-1)!.status).toBe('confirmed');
  });

  it('agrees with the report at every date, with gaps, other currencies and unsorted prices', () => {
    const i = input(
      [buy('2025-02-03', 100, 10), sell('2026-03-02', 40, 12)],
      '2025-07-01',
      '2026-12-01',
    );
    const usd = { date: '2026-08-03', close: 99, currency: 'USD' };
    const VAS = [usd, ...i.prices.VAS!.filter((x) => x.date.slice(5, 7) !== '10').reverse()];
    const gappy = { ...i, prices: { VAS } };
    for (const p of performanceSeries(gappy, 60)) {
      const t = performanceReport({ ...gappy, end: p.date }).totals;
      const held = p.date < '2026-03-02' ? 100 : 60;
      expect(p.marketValue).toBe(t.endValue);
      expect(p.marketValue).toBeCloseTo(held * (closeOn(VAS, p.date) ?? 0), 2);
      expect(p.totalReturn).toBe(t.totalReturn);
    }
  });
});

describe('performanceSeries: dividends reinvested', () => {
  it('leaves DRP shares out of the money put in, and counts the dividend once in value plus income', () => {
    const drp = act({
      type: 'DIVIDEND',
      subtype: 'DRIP',
      date: '2025-09-15',
      quantity: 5,
      unitPrice: 11,
      amount: 55,
      id: 'drp',
    });
    const i = input([buy('2025-02-03', 100, 10), drp], null, '2026-12-01');
    const flat = [q('2025-02-03', 10), q('2025-09-15', 11), q('2026-12-01', 11)];
    const last = performanceSeries({ ...i, prices: { VAS: flat } }).at(-1)!;
    expect(last.invested).toBe(1000);
    expect(last.marketValue).toBe(105 * 11);
    // The $55 is already in the market value; only the $30 franking credit is added.
    expect(last.valueWithIncome).toBe(105 * 11 + 30);
    expect(last.valueWithIncome - last.invested).toBe(last.totalReturn);
  });
});
