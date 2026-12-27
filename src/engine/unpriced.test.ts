// Holdings with no recent price (design spec, "Holdings with no recent price"). Synthetic only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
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
/** Added by the user in Wealthfolio: the holding is worthless. */
const zero = () => ({ ...q('2026-06-01', 0), manual: true });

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
    // Why a price is needed at all, and that what stands in for it is an estimate.
    expect(row.notes.join(' ')).toMatch(
      /It was held when this period starts, so it needs a value on (\S+)\. It had no market price on or within 7 days before \1, so its value then is an estimate: the \$101\.00 it went on to pay until it was sold\./,
    );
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

  it('leaves out what was paid after the sale, so no date before it shows a false loss', () => {
    const later = act({ ...returned, id: 'later', date: '2026-04-01', amount: 7 });
    expect(rowOf([...wound, later], delisted)).toMatchObject({ startValue: 101, totalReturn: 16 });
    const { points } = performanceSeries(input([...wound, later], delisted));
    for (const p of points) expect(p.totalReturn).toBeGreaterThanOrEqual(0);
  });

  it('stops at the sale when units are bought again', () => {
    const again = [buy('2026-05-01', 10, 1), sell('2026-06-01', 10, 3)];
    const row = rowOf([...wound, ...again], delisted);
    expect([row.startValue, row.totalReturn]).toEqual([101, 9 + 20]);
  });

  it('that never had a price is Needs review: nothing says it stopped trading', () => {
    expect(rowOf(wound, [])).toMatchObject({ startValue: 0, status: 'needs_review' });
  });

  it('paid a dividend in another currency falls back, as its value is not known', () => {
    const usd = { ...dividend, currency: 'USD' };
    const row = rowOf([bought, usd, gone], delisted);
    expect(row.startValue).toBe(500);
  });

  it('sold at a doubtful exchange rate is Needs review for that rate', () => {
    const doubtful = {
      ...sell('2026-03-09', 1000, 0.1),
      converted: {
        currency: 'USD',
        rate: 2,
        source: 'trade' as const,
        rateDate: '2026-03-09',
        status: 'needs_review' as const,
      },
    } as TaxActivity;
    // Up to a day before the sale, so only the value is worked out from it.
    const row = rowOf([bought, doubtful], delisted, { end: '2026-02-01' });
    expect([row.startValue, row.status]).toEqual([100, 'needs_review']);
  });

  it('priced again before it was sold: the last price, not a gain of years later', () => {
    const row = rowOf(wound, [...delisted, q('2026-02-20', 0.1)]);
    expect(row.startValue).toBe(500);
    expect(row.notes.join(' ')).toContain('from 2025-09-19');
  });

  it('that the user priced at $0 before the sale stays $0 until then', () => {
    const row = rowOf([bought, sell('2026-07-01', 1000, 0.1)], [...delisted, zero()], {
      start: '2026-06-20',
    });
    expect([row.startValue, row.totalReturn]).toEqual([0, 100]);
  });

  it('moved to an account the report is not showing is not sold', () => {
    const move = { sourceGroupId: 'g', quantity: 1000, unitPrice: 0.9 };
    const out = act({ type: 'TRANSFER_OUT', date: '2026-01-10', ...move });
    const into = act({ type: 'TRANSFER_IN', date: '2026-01-12', accountId: 'acc2', ...move });
    const history = { activities: [bought, out, into], income: [] };
    expect(rowOf([bought, out], delisted, { history }).startValue).toBe(500);
    // To someone else, it is.
    expect(rowOf([bought, out], delisted).startValue).toBe(900);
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

  it('that has paid since its last price is Needs review, asking for a price from then', () => {
    for (const paid of [returned, dividend, { ...dividend, currency: 'USD' }]) {
      const row = rowOf([bought, paid], delisted);
      expect([row.startValue, row.endValue, row.status]).toEqual([500, 0, 'needs_review']);
      expect(row.reasons).toContainEqual(
        expect.objectContaining({ kind: 'no_price', assetId: 'VAS' }),
      );
      expect(row.notes.join(' ')).toContain('This has paid you since the last price');
      expect(row.notes.join(' ')).toContain(`dated from 2026-02-13 to ${END}`);
    }
  });

  it('keeps the last price after a payment of $0, or with no amount', () => {
    for (const paid of [returned, dividend, { ...returned, currency: 'USD' }])
      for (const amount of [0, null]) {
        const activities = [bought, { ...paid, id: 'nothing', amount }];
        expect(rowOf(activities, delisted).endValue).toBe(500);
      }
  });

  it('is settled by a price from the day of the latest payment, not an earlier one', () => {
    const later = { ...returned, id: 'later', date: '2026-04-01' };
    const activities = [bought, returned, later];
    const priced = (date: string) => rowOf(activities, [...delisted, q(date, 0.3)]);
    expect(priced('2026-03-31').notes.join(' ')).toContain('dated from 2026-04-01');
    expect(priced('2026-04-01')).toMatchObject({ endValue: 300, status: 'estimated' });
  });

  it('is worth nothing from the day a $0 price is added in Wealthfolio', () => {
    const row = rowOf([bought], [...delisted, zero()]);
    expect(row).toMatchObject({ startValue: 500, endValue: 0, status: 'estimated' });
  });

  it('stays worth nothing after a split, or with no exchange rate for the $0', () => {
    const split = act({ type: 'SPLIT', date: '2026-08-01', amount: 2 });
    expect(rowOf([bought, split], [...delisted, zero()]).status).toBe('estimated');
    const usd = convertPrices({ VAS: [...delisted, { ...zero(), currency: 'USD' }] }, {});
    expect(rowOf([bought], usd.VAS!)).toMatchObject({ endValue: 0, status: 'estimated' });
  });

  it('ignores a $0 from a price provider, which only stands for no price', () => {
    expect(rowOf([bought], [...delisted, q('2026-06-01', 0)]).endValue).toBe(500);
    expect(rowOf([bought], [q('2025-06-01', 0)]).status).toBe('needs_review');
  });

  it('ignores a payment whose saved ex-date is by the day of the price, which had fallen for it', () => {
    const activities = [bought, returned];
    const at = (exDate?: string) =>
      rowOf(activities, delisted, {
        history: {
          activities,
          income: [],
          exDates: new Map(exDate ? [[returned.id, exDate]] : []),
        },
      });
    expect(at('2025-09-19')).toMatchObject({ endValue: 500, status: 'estimated' });
    expect(at('2025-09-22').status).toBe('needs_review');
    expect(at().status).toBe('needs_review');
  });

  it('does not trust an ex-date from saved details that no longer match their payment', () => {
    const r = computeTax({
      activities: [bought, returned],
      annotations: [divAnn(returned.id, { exDate: '2025-09-10', fingerprint: 'changed' })],
      fingerprint: activityFingerprint,
      assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
    });
    expect(r.exDates.size).toBe(0);
  });

  it('reads splits and payments in accounts the report is not showing', () => {
    const other = (a: TaxActivity) => ({ ...a, accountId: 'acc2' });
    const split = other(act({ type: 'SPLIT', date: '2026-02-01', amount: 2 }));
    const history = { activities: [bought, other({ ...bought, id: 'b2' }), split], income: [] };
    expect(rowOf([bought], delisted, { history }).status).toBe('needs_review');
    const activities = [bought, other({ ...bought, id: 'b2' }), other(returned)];
    const paid = rowOf([bought], delisted, { history: { activities, income: [] } });
    expect(paid.status).toBe('needs_review');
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
    expect(row.notes.join(' ')).toContain('The units were split since');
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
  const report = (activities: TaxActivity[], prices: PriceQuote[], asOf = END) => {
    const r = computeTax({
      activities,
      annotations: [],
      assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
    });
    return unrealisedReport(r.parcels, { VAS: prices }, asOf, {
      taxpayer: { entity: 'individual' },
      history: { activities, income: r.years.flatMap((y) => y.income) },
    }).rows.at(-1)!;
  };

  it('values the parcel at the last price, Estimated and dated', () => {
    const row = report([bought], delisted);
    expect(row).toMatchObject({ marketValue: 500, gain: -100, status: 'estimated' });
    expect(row.notes.join(' ')).toContain('valued at the last price, from 2025-09-19');
  });

  it('does not after a split, for units bought after it too', () => {
    const split = act({ type: 'SPLIT', date: '2026-02-01', amount: 2 });
    const after = buy('2026-04-01', 1000, 0.05);
    expect(report([bought, split], delisted).status).toBe('needs_review');
    expect(report([bought, split, after], delisted)).toMatchObject({
      acquired: '2026-04-01',
      marketValue: 0,
      status: 'needs_review',
    });
  });

  it('is Needs review once paid since the last price, asking for a newer one', () => {
    const row = report([bought, returned], delisted);
    expect(row).toMatchObject({ marketValue: 0, status: 'needs_review' });
    expect(row.reasons).toEqual([expect.objectContaining({ kind: 'no_price', assetId: 'VAS' })]);
    expect(row.notes.join(' ')).toContain('dated from 2026-02-13');
    expect(report([bought, returned], [...delisted, q('2026-02-13', 0.4)])).toMatchObject({
      marketValue: 400,
      status: 'estimated',
    });
  });

  it('never uses an old price for the 30 June 2027 value (s 112-155)', () => {
    const row = report([bought], delisted, '2028-01-10');
    expect(row).toMatchObject({ marketValue: 500, deferredGain: null, status: 'needs_review' });
    expect(row.notes.join(' ')).toContain('No 30 June 2027 value');
  });
});
