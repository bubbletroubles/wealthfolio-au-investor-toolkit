// Holdings with no recent price (design spec, "Holdings with no recent price"). Synthetic only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import type { PaymentExDate } from './ex-dates';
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
/** A payment's saved ex-date. */
const on = (date: string) => ({ date, status: 'confirmed' as const });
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

  it('takes off what each unit was paid since the last price, so it is not counted twice', () => {
    const row = rowOf([bought, { ...returned, amount: 450 }, dividend], delisted);
    expect(row).toMatchObject({ startValue: 500, endValue: 29, capitalGain: -21, totalReturn: 9 });
    expect(row.notes.join(' ')).toContain('less $0.4710 a unit paid since');
  });

  it('takes a payment off per unit held then, not per unit held now', () => {
    const half = sell('2026-03-09', 500, 0.42);
    expect(rowOf([bought, returned, half], delisted).endValue).toBe(500 * 0.42);
  });

  it('is never worth less than $0', () => {
    expect(rowOf([bought, { ...returned, amount: 900 }], delisted).endValue).toBe(0);
  });

  it('is Needs review once paid in another currency since the last price', () => {
    const row = rowOf([bought, { ...dividend, currency: 'USD' }], delisted);
    expect([row.endValue, row.status]).toEqual([0, 'needs_review']);
    expect(row.notes.join(' ')).toContain('payment came in another currency');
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

  it('takes a payment off per unit held at its ex-date, not when it was paid', () => {
    const exDates = new Map([[returned.id, on('2026-02-05')]]);
    const activities = [bought, sell('2026-02-10', 900, 0.4), returned];
    const { income } = input(activities, delisted);
    const history = { activities, income, exDates };
    expect(rowOf(activities, delisted, { history }).endValue).toBe(42);
  });

  it('takes nothing off a price that had already fallen for the payment', () => {
    const exDates = new Map([[returned.id, on('2025-09-10')]]);
    const activities = [bought, returned];
    const history = { activities, income: [], exDates };
    expect(rowOf(activities, delisted, { history }).endValue).toBe(500);
  });

  it('takes a payment off units entered in Wealthfolio only after its ex-date', () => {
    const moved = act({ type: 'TRANSFER_IN', date: '2026-02-10', quantity: 1000, unitPrice: 0.6 });
    const history = {
      activities: [moved, returned],
      income: [],
      exDates: new Map([[returned.id, on('2026-02-05')]]),
    };
    expect(rowOf([moved, returned], delisted, { history }).endValue).toBe(420);
  });

  it('uses one ex-date for a payment made to two accounts, whichever has it saved', () => {
    const other = (a: TaxActivity) => ({ ...a, id: `${a.id}-2`, accountId: 'acc2' });
    const early = sell('2026-02-10', 900, 0.4);
    const history = {
      activities: [bought, other(bought), early, returned, other(returned)],
      income: [],
      exDates: new Map([[returned.id, on('2026-02-05')]]),
    };
    // $160 on 2,000 units.
    const row = rowOf([other(bought), other(returned)], delisted, { history });
    expect(row.endValue).toBe(420);
  });

  it('uses each payment’s own ex-date when a dividend and a return of capital share a day', () => {
    const activities = [bought, returned, dividend];
    const history = {
      ...input(activities, delisted),
      exDates: new Map([
        ['div', on('2025-09-10')],
        [returned.id, on('2026-02-05')],
      ]),
    };
    // Only the return of capital is taken off, whichever is listed first.
    expect(rowOf(activities, delisted, { history }).endValue).toBe(420);
  });

  it('adds up two dividends paid to an account on one day', () => {
    const special = { ...dividend, id: 'special', amount: 30 };
    const activities = [bought, dividend, special];
    expect(rowOf(activities, delisted).endValue).toBe(500 - 21 - 30);
  });

  it('works out each account by its own units when one was entered after the ex-date', () => {
    const small = buy('2023-09-05', 100, 0.6);
    const ten = { ...returned, amount: 10 };
    const moved = act({
      type: 'TRANSFER_IN',
      date: '2026-02-10',
      accountId: 'acc2',
      quantity: 1000,
      unitPrice: 0.6,
    });
    const hundred = { ...returned, id: 'roc-2', accountId: 'acc2', amount: 100 };
    const history = {
      activities: [small, ten, moved, hundred],
      income: [],
      exDates: new Map([[returned.id, on('2026-02-05')]]),
    };
    // 10 cents a unit in both.
    expect(rowOf([small, ten], delisted, { history }).endValue).toBeCloseTo(40);
  });

  it('counts units moved between accounts after the ex-date with the account paid for them', () => {
    const move = { sourceGroupId: 'g', quantity: 900, unitPrice: 0.6 };
    const activities = [
      buy('2023-09-05', 900, 0.6),
      buy('2023-09-05', 100, 0.6, { accountId: 'acc2' }),
      act({ type: 'TRANSFER_OUT', date: '2026-02-10', ...move }),
      act({ type: 'TRANSFER_IN', date: '2026-02-10', accountId: 'acc2', ...move }),
      { ...returned, accountId: 'acc2' },
    ];
    const history = {
      activities,
      income: [],
      exDates: new Map([[returned.id, on('2026-02-05')]]),
    };
    expect(rowOf(activities, delisted, { history }).endValue).toBeCloseTo(420);
  });

  it('is Needs review when one account’s saved date is stale, though another’s is not', () => {
    const second = { ...returned, id: 'roc-2', accountId: 'acc2' };
    const issue = { code: 'annotation_stale' as const, activityId: 'roc-2', message: 'Changed' };
    const stale = { kind: 'issue' as const, issue };
    const activities = [bought, { ...bought, id: 'b2', accountId: 'acc2' }, returned, second];
    const history = {
      activities,
      income: [],
      exDates: new Map<string, PaymentExDate>([
        [returned.id, on('2025-09-10')],
        ['roc-2', { date: '2026-02-05', status: 'needs_review', reasons: [stale] }],
      ]),
    };
    expect(rowOf(activities, delisted, { history }).status).toBe('needs_review');
  });

  it('is Needs review in both reports when the ex-date is from details that no longer match', () => {
    const issue = {
      code: 'annotation_stale' as const,
      activityId: returned.id,
      message: 'Changed',
    };
    const stale = {
      date: '2025-09-10',
      status: 'needs_review' as const,
      reasons: [{ kind: 'issue' as const, issue }],
    };
    const activities = [bought, returned];
    const history = { activities, income: [], exDates: new Map([[returned.id, stale]]) };
    const row = rowOf(activities, delisted, { history });
    expect(row.status).toBe('needs_review');
    expect(row.reasons).toEqual([{ kind: 'issue', issue }]);
    const { parcels } = computeTax({ activities, annotations: [], assetDefaults: [] });
    const parcel = unrealisedReport(parcels, { VAS: delisted }, END, {
      taxpayer: { entity: 'individual' },
      history,
    }).rows[0]!;
    expect(parcel.status).toBe('needs_review');
    expect(parcel.reasons).toContainEqual({ kind: 'issue', issue });
  });

  it('reads splits and payments in accounts the report is not showing', () => {
    const other = (a: TaxActivity) => ({ ...a, accountId: 'acc2' });
    const split = other(act({ type: 'SPLIT', date: '2026-02-01', amount: 2 }));
    const history = { activities: [bought, other({ ...bought, id: 'b2' }), split], income: [] };
    expect(rowOf([bought], delisted, { history }).status).toBe('needs_review');
    // 80 paid on the other account's 1,000 units: 8 cents on every unit.
    const activities = [bought, other({ ...bought, id: 'b2' }), other(returned)];
    expect(rowOf([bought], delisted, { history: { activities, income: [] } }).endValue).toBe(420);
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
    expect(row.notes.join(' ')).toContain('the units were split');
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

  it('takes off what each unit was paid since the last price', () => {
    const row = report([bought, { ...returned, amount: 450 }], delisted);
    expect(row).toMatchObject({ marketValue: 50, costBase: 150, gain: -100 });
  });

  it('never uses an old price for the 30 June 2027 value (s 112-155)', () => {
    const row = report([bought], delisted, '2028-01-10');
    expect(row).toMatchObject({ marketValue: 500, deferredGain: null, status: 'needs_review' });
    expect(row.notes.join(' ')).toContain('No 30 June 2027 value');
  });
});
