// Holdings with no recent price (design spec, "Holdings with no recent price"). Synthetic only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { performanceReport, type PerformanceInput } from './performance';
import { performanceSeries } from './performance-series';
import { convertPrices, type PriceQuote } from './prices';
import { act, buy, divAnn, sell } from './test-helpers';
import type { TaxActivity } from './types';
import { unrealisedReport } from './unrealised';

const q = (date: string, close: number, currency = 'AUD'): PriceQuote => ({
  date,
  close,
  currency,
});
const START = '2025-12-27';
const END = '2026-12-27';

function input(
  activities: TaxActivity[],
  VAS: PriceQuote[],
  over: Partial<PerformanceInput> = {},
): PerformanceInput {
  const r = computeTax({
    activities,
    annotations: activities.some((a) => a.id === 'div')
      ? [divAnn('div', { frankedAud: 21, unfrankedAud: 0, frankingCreditAud: 9 })]
      : [],
    assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
  });
  return {
    activities,
    income: r.years.flatMap((y) => y.income),
    statements: r.statements,
    prices: { VAS },
    start: START,
    end: END,
    ...over,
  };
}
const rowOf = (activities: TaxActivity[], VAS: PriceQuote[], over = {}) =>
  performanceReport(input(activities, VAS, over)).rows[0]!;

// Delisted at 50 cents, then a return of capital, a dividend and a sale for nothing.
const bought = buy('2023-09-05', 1000, 0.6);
const returned = act({
  type: 'DIVIDEND',
  subtype: 'RETURN_OF_CAPITAL',
  date: '2026-02-13',
  amount: 80,
});
const dividend = act({ id: 'div', type: 'DIVIDEND', date: '2026-02-13', amount: 21 });
const gone = sell('2026-03-09', 1000, 0);
const wound = [bought, returned, dividend, gone];
const delisted = [q('2025-09-19', 0.5)];

describe('a holding since sold, with no price until then', () => {
  it('starts at what it went on to pay, Estimated, so only its tax credit is a return', () => {
    const row = rowOf(wound, delisted);
    expect(row).toMatchObject({
      startValue: 101,
      endValue: 0,
      capitalReturns: 80,
      capitalGain: -21,
      dividends: 21,
      frankingCredits: 9,
      totalReturn: 9,
      status: 'estimated',
    });
    expect(row.reasons).toBeUndefined();
    expect(row.notes.join(' ')).toContain('what it went on to pay: $101.00');
  });

  it('is drawn on the chart, with no false gain or loss on any date', () => {
    const { leftOut, points } = performanceSeries(input(wound, delisted));
    expect(leftOut).toEqual([]);
    for (const p of points) expect([0, 9]).toContain(p.totalReturn);
    expect(points.at(-1)).toMatchObject({ totalReturn: 9, status: 'estimated' });
  });

  it('that paid nothing more is worth $0, still Estimated', () => {
    expect(rowOf([bought, gone], delisted)).toMatchObject({
      startValue: 0,
      totalReturn: 0,
      status: 'estimated',
    });
  });

  it('takes brokerage off the sale, and what was bought meanwhile off its value', () => {
    const more = buy('2026-01-10', 100, 0.1, { fee: 2 });
    const row = rowOf([bought, more, sell('2026-03-09', 1100, 0.2, { fee: 5 })], delisted);
    expect(row.startValue).toBe(220 - 5 - 12);
    expect(row.totalReturn).toBe(0);
  });

  it('counts what was paid after the sale, but nothing once units are bought again', () => {
    const later = act({ ...returned, id: 'later', date: '2026-04-01', amount: 7 });
    expect(rowOf([...wound, later], delisted).startValue).toBe(108);
    const again = [buy('2026-05-01', 10, 1), sell('2026-06-01', 10, 3)];
    const row = rowOf([...wound, later, ...again], delisted);
    expect(row.startValue).toBe(108);
    expect(row.totalReturn).toBe(9 + 20);
  });

  it('priced again before it was sold: the last price, not a gain of years later', () => {
    const row = rowOf(wound, [...delisted, q('2026-02-20', 0.1)]);
    expect(row.startValue).toBe(500);
    expect(row.notes.join(' ')).toContain('from 2025-09-19');
  });

  it('moved between two accounts is not sold until the last units are', () => {
    const move = { sourceGroupId: 'g', quantity: 1000, unitPrice: 0.6 };
    const out = act({ type: 'TRANSFER_OUT', date: '2026-01-10', ...move });
    const into = act({ type: 'TRANSFER_IN', date: '2026-01-12', accountId: 'acc2', ...move });
    const sold = { ...gone, accountId: 'acc2' };
    const paid = { ...returned, accountId: 'acc2' };
    expect(rowOf([bought, out, into, paid, sold], delisted).startValue).toBe(80);
  });

  it('with a sale of unknown proceeds falls back to the last price', () => {
    const unknown = act({ type: 'SELL', date: '2026-03-09', quantity: 1000 });
    expect(rowOf([bought, unknown], delisted).startValue).toBe(500);
  });
});

describe('a holding still held', () => {
  it('is valued at the last price, however old, Estimated and dated', () => {
    const row = rowOf([bought], delisted);
    expect(row).toMatchObject({ startValue: 500, endValue: 500, endPriced: true });
    expect(row.status).toBe('estimated');
    expect(row.reasons).toBeUndefined();
    expect(row.notes.join(' ')).toContain('valued at the last price, from 2025-09-19');
  });

  it('uses a price added in Wealthfolio from its day on', () => {
    const row = rowOf([bought], [...delisted, q('2025-12-01', 0.1)]);
    expect([row.startValue, row.endValue]).toEqual([100, 100]);
  });

  it('is Needs review with no earlier price at all, saying how to add one', () => {
    const row = rowOf([bought], [q('2026-12-26', 1)]);
    expect(row).toMatchObject({ startValue: 0, endValue: 1000, status: 'needs_review' });
    expect(row.reasons).toEqual([expect.objectContaining({ kind: 'no_price' })]);
    expect(row.notes.join(' ')).toContain('Add Quote');
  });

  it('is Needs review when the units were split since the last price', () => {
    const split = act({ type: 'SPLIT', date: '2026-02-01', amount: 2 });
    const row = rowOf([bought, split], delisted);
    expect([row.startValue, row.endValue, row.status]).toEqual([500, 0, 'needs_review']);
    expect(row.notes.join(' ')).toContain('split since the last one');
  });

  it('is Needs review for a rate, not at an older price, when the last price has none', () => {
    const prices = convertPrices({ VAS: [...delisted, q('2025-11-01', 0.4, 'USD')] }, {});
    const row = rowOf([bought], prices.VAS!);
    expect(row.status).toBe('needs_review');
    expect(row.reasons).toEqual([
      expect.objectContaining({ kind: 'no_rate', currency: 'USD', date: '2025-11-01' }),
    ]);
  });

  it('names the rate of an old price in another currency', () => {
    const prices = convertPrices(
      { VAS: [q('2025-09-19', 0.5, 'USD')] },
      { USD: [{ date: '2025-09-19', rate: 1.5 }] },
    );
    const row = rowOf([bought], prices.VAS!);
    expect(row.endValue).toBe(750);
    expect(row.notes.join(' ')).toContain('converted at 1.5');
  });
});

describe('Unrealised CGT with no recent price', () => {
  const report = (activities: TaxActivity[], prices: PriceQuote[], asOf = END) =>
    unrealisedReport(
      computeTax({ activities, annotations: [], assetDefaults: [] }).parcels,
      { VAS: prices },
      asOf,
      {
        taxpayer: { entity: 'individual' },
      },
    ).rows[0]!;

  it('values the parcel at the last price, Estimated and dated', () => {
    const row = report([bought], delisted);
    expect(row).toMatchObject({ marketValue: 500, gain: -100, status: 'estimated' });
    expect(row.notes.join(' ')).toContain('valued at the last price, from 2025-09-19');
  });

  it('does not after a split', () => {
    const split = act({ type: 'SPLIT', date: '2026-02-01', amount: 2 });
    expect(report([bought, split], delisted).status).toBe('needs_review');
  });

  it('never uses an old price for the 30 June 2027 value (s 112-155)', () => {
    const row = report([bought], delisted, '2028-01-10');
    expect(row).toMatchObject({ marketValue: 500, deferredGain: null, status: 'needs_review' });
    expect(row.notes.join(' ')).toContain('No 30 June 2027 value');
  });
});
