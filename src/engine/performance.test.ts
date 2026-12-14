// Performance report (design spec, "Performance report"). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { performanceReport } from './performance';
import { closeOn, type PriceQuote } from './prices';
import {
  act,
  ammaStatement,
  buy,
  divAnn,
  etf,
  sell,
  statementPaymentA,
  statementPaymentB,
} from './test-helpers';
import type { Annotation, AssetDefaults, TaxActivity } from './types';

const q = (date: string, close: number): PriceQuote => ({ date, close, currency: 'AUD' });

function report(
  activities: TaxActivity[],
  opts: {
    annotations?: Annotation[];
    defaults?: AssetDefaults[];
    prices?: Record<string, PriceQuote[]>;
    start?: string | null;
    end?: string;
  } = {},
) {
  const r = computeTax({
    activities,
    annotations: opts.annotations ?? [],
    assetDefaults: opts.defaults ?? [],
  });
  return performanceReport({
    activities,
    income: r.years.flatMap((y) => y.income),
    statements: r.statements,
    prices: opts.prices ?? {},
    start: opts.start ?? null,
    end: opts.end ?? '2026-12-01',
  });
}

describe('closeOn', () => {
  it('uses the last close on or before the date, within a week', () => {
    const quotes = [q('2026-06-26', 10), q('2026-06-29', 11), q('2026-07-02', 12)];
    expect(closeOn(quotes, '2026-06-30')).toBe(11);
    expect(closeOn(quotes, '2026-07-20')).toBeNull();
  });

  it('ignores closes in another currency', () => {
    expect(closeOn([{ date: '2026-06-30', close: 5, currency: 'USD' }], '2026-06-30')).toBeNull();
  });
});

describe('performanceReport: capital gain from what was paid and received', () => {
  it('counts purchases with brokerage, DRP shares as purchases and sale proceeds after brokerage', () => {
    const activities = [
      buy('2025-01-10', 100, 10, { fee: 10 }),
      act({
        type: 'DIVIDEND',
        subtype: 'DRIP',
        date: '2025-03-01',
        quantity: 5,
        unitPrice: 11,
        amount: 55,
      }),
      sell('2025-06-01', 50, 12, { fee: 10 }),
    ];
    const row = report(activities, { prices: { VAS: [q('2026-12-01', 13)] } }).rows[0]!;
    expect(row.endUnits).toBe(55);
    expect(row.purchases).toBe(1065);
    expect(row.proceeds).toBe(590);
    expect(row.endValue).toBe(715);
    expect(row.capitalGain).toBe(240);
    expect(row.dividends).toBe(55);
  });

  it('lets a cash return of capital raise the capital gain, but not an AMIT cost base adjustment', () => {
    const activities = [
      buy('2023-09-05', 3330, 0.595, { fee: 2, assetId: 'LLL', symbol: 'LLL' }),
      act({
        type: 'DIVIDEND',
        subtype: 'RETURN_OF_CAPITAL',
        date: '2025-01-31',
        amount: 292.43,
        assetId: 'LLL',
        symbol: 'LLL',
      }),
      act({
        type: 'ADJUSTMENT',
        subtype: 'RETURN_OF_CAPITAL',
        date: '2025-06-30',
        amount: 50,
        assetId: 'LLL',
        symbol: 'LLL',
      }),
      sell('2026-03-09', 3330, 0, { assetId: 'LLL', symbol: 'LLL' }),
    ];
    const row = report(activities).rows[0]!;
    expect(row.capitalReturns).toBe(292.43);
    expect(row.capitalGain).toBe(-1690.92);
    expect(row.dividends).toBe(0);
    expect(row.status).toBe('confirmed');
  });

  it('values the holding at the start of a financial year and measures the percent against it', () => {
    const activities = [buy('2025-01-01', 100, 10)];
    const r = report(activities, {
      prices: { VAS: [q('2025-06-30', 11), q('2026-06-30', 12)] },
      start: '2025-07-01',
      end: '2026-06-30',
    });
    const row = r.rows[0]!;
    expect(row.startValue).toBe(1100);
    expect(row.endValue).toBe(1200);
    expect(row.purchases).toBe(0);
    expect(row.capitalGain).toBe(100);
    expect(row.percent!.capitalGain).toBeCloseTo(100 / 1100);
  });

  it('leaves a transfer between two of the accounts out of purchases and proceeds', () => {
    const activities = [
      buy('2025-01-01', 10, 10),
      act({
        type: 'TRANSFER_OUT',
        date: '2025-02-01',
        quantity: 10,
        unitPrice: 10,
        amount: 100,
        sourceGroupId: 'g1',
      }),
      act({
        type: 'TRANSFER_IN',
        date: '2025-02-01',
        quantity: 10,
        unitPrice: 10,
        amount: 100,
        accountId: 'acc2',
        sourceGroupId: 'g1',
      }),
    ];
    const row = report(activities, { prices: { VAS: [q('2026-12-01', 12)] } }).rows[0]!;
    expect(row.endUnits).toBe(10);
    expect(row.purchases).toBe(100);
    expect(row.proceeds).toBe(0);
    expect(row.capitalGain).toBe(20);
  });

  it('applies a split to the units in its own account only, when the holding is in two accounts', () => {
    const activities = [
      buy('2025-01-01', 100, 10),
      act({ type: 'BUY', date: '2025-01-01', quantity: 100, unitPrice: 10, accountId: 'acc2' }),
      act({ type: 'SPLIT', date: '2025-06-01', amount: 2 }),
      act({ type: 'SPLIT', date: '2025-06-01', amount: 2, accountId: 'acc2' }),
    ];
    const row = report(activities, { prices: { VAS: [q('2026-12-01', 6)] } }).rows[0]!;
    expect(row.endUnits).toBe(400);
    expect(row.endValue).toBe(2400);
  });

  it('counts units in the same same-day order as the parcels: a split before a transfer in', () => {
    const activities = [
      buy('2025-01-01', 100, 10, { accountId: 'acc2' }),
      act({ type: 'SPLIT', date: '2025-06-01', amount: 2, accountId: 'acc2' }),
      act({
        type: 'TRANSFER_IN',
        date: '2025-06-01',
        quantity: 100,
        unitPrice: 5,
        amount: 500,
        accountId: 'acc2',
      }),
    ];
    const r = report(activities, { prices: { VAS: [q('2026-12-01', 5)] } });
    const parcels = computeTax({ activities, annotations: [], assetDefaults: [] }).parcels;
    const held = parcels.reduce((s, p) => s + p.units, 0);
    expect(r.rows[0]!.endUnits).toBe(300);
    expect(r.rows[0]!.endUnits).toBe(held);
  });

  it('replays a paired transfer on the pair dates, as the parcels do: a split between the two dates applies to neither', () => {
    // Arrival dated 1 June, departure 3 June: the pair moves the units on 1 June (the earlier
    // date) and arrives 3 June, so A's split on 2 June finds no units in A.
    const activities = [
      buy('2025-01-01', 100, 10),
      act({
        type: 'TRANSFER_IN',
        date: '2025-06-01',
        quantity: 100,
        unitPrice: 10,
        accountId: 'acc2',
        sourceGroupId: 'g1',
      }),
      act({ type: 'SPLIT', date: '2025-06-02', amount: 2 }),
      act({
        type: 'TRANSFER_OUT',
        date: '2025-06-03',
        quantity: 100,
        unitPrice: 10,
        sourceGroupId: 'g1',
      }),
    ];
    const row = report(activities, { prices: { VAS: [q('2026-12-01', 10)] } }).rows[0]!;
    const parcels = computeTax({ activities, annotations: [], assetDefaults: [] }).parcels;
    expect(row.endUnits).toBe(parcels.reduce((t, p) => t + p.units, 0));
    expect(row.endUnits).toBe(100);
  });

  it('marks a sale of more units than the account holds Needs review, but not a sale of all of them', () => {
    const short = report([buy('2025-01-01', 10, 10), sell('2025-06-01', 20, 10)], {
      prices: { VAS: [q('2026-12-01', 10)] },
    }).rows[0]!;
    expect(short.status).toBe('needs_review');
    expect(short.notes.join(' ')).toMatch(/more units than the account holds/);
    const all = report([buy('2025-01-01', 10, 10), sell('2025-06-01', 10, 12)], {
      prices: { VAS: [q('2026-12-01', 10)] },
    }).rows[0]!;
    expect(all.status).toBe('confirmed');
  });

  it('marks a holding Needs review when there is no price to value it', () => {
    const row = report([buy('2025-01-01', 10, 10)], { prices: {} }).rows[0]!;
    expect(row.endValue).toBe(0);
    expect(row.status).toBe('needs_review');
    expect(row.notes.join(' ')).toMatch(/No price/);
  });
});

describe('performanceReport: dividends and tax credits', () => {
  const bhp: AssetDefaults = { assetId: 'BHP', structure: 'ordinary_share' };

  it('adds the full franking credit of a company dividend, the tax offset it carries (s 207-20(2))', () => {
    const div = act({
      type: 'DIVIDEND',
      date: '2026-03-01',
      amount: 70,
      assetId: 'BHP',
      symbol: 'BHP',
    });
    const r = report([buy('2025-01-01', 10, 10, { assetId: 'BHP', symbol: 'BHP' }), div], {
      annotations: [divAnn(div.id, { frankedAud: 70, unfrankedAud: 0, frankingCreditAud: 30 })],
      defaults: [bhp],
      prices: { BHP: [q('2026-12-01', 10)] },
    });
    const row = r.rows[0]!;
    expect(row.dividends).toBe(70);
    expect(row.frankingCredits).toBe(30);
    expect(row.totalReturn).toBe(100);
  });

  it('spreads an annual tax statement 13Q over its payments by cash, and places each by payment date', () => {
    const activities = [buy('2025-01-01', 100, 10), statementPaymentA, statementPaymentB];
    const opts = {
      annotations: [ammaStatement()],
      defaults: [etf],
      prices: { VAS: [q('2026-06-30', 10), q('2026-12-01', 10)] },
    };
    const all = report(activities, opts).rows[0]!;
    expect(all.dividends).toBe(200);
    expect(all.frankingCredits).toBe(21);
    const fy = report(activities, {
      ...opts,
      start: '2025-07-01',
      end: '2026-06-30',
      prices: { VAS: [q('2025-06-30', 10), q('2026-06-30', 10)] },
    }).rows[0]!;
    expect(fy.dividends).toBe(120);
    expect(fy.frankingCredits).toBe(12.6);
  });

  it('counts 20O on a trust statement as foreign tax credits and its 20F with the franking credits, spread by cash (s 770-130(3), s 220-25(1), s 207-45)', () => {
    const activities = [buy('2025-01-01', 100, 10), statementPaymentA, statementPaymentB];
    const statement = ammaStatement({
      labels: { ...ammaStatement().labels, '20O': 4, '20F': 5 },
    });
    const opts = { annotations: [statement], defaults: [etf] };
    const all = report(activities, { ...opts, prices: { VAS: [q('2026-12-01', 10)] } }).rows[0]!;
    expect(all.frankingCredits).toBe(26);
    expect(all.foreignTaxCredits).toBe(4);
    // Capital gain 0: total return is the cash plus every credit.
    expect(all.totalReturn).toBe(230);
    expect(all.percent!.foreignTaxCredits).toBeCloseTo(0.004);
    // The January payment is 120 of the statement's 200 cash.
    const fy = report(activities, {
      ...opts,
      start: '2025-07-01',
      end: '2026-06-30',
      prices: { VAS: [q('2025-06-30', 10), q('2026-06-30', 10)] },
    }).rows[0]!;
    expect(fy.frankingCredits).toBe(15.6);
    expect(fy.foreignTaxCredits).toBe(2.4);
  });

  it('counts the foreign tax withheld from a company dividend as a foreign tax credit (s 770-10(1))', () => {
    const nz = { assetId: 'FPH', symbol: 'FPH' };
    const div = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 85, tax: 15, ...nz });
    const row = report([buy('2025-01-01', 10, 10, nz), div], {
      annotations: [divAnn(div.id, { taxFieldMeans: 'foreign' })],
      defaults: [{ assetId: 'FPH', structure: 'ordinary_share' }],
      prices: { FPH: [q('2026-12-01', 10)] },
    }).rows[0]!;
    expect(row.dividends).toBe(85);
    expect(row.foreignTaxCredits).toBe(15);
    expect(row.totalReturn).toBe(100);
  });

  it('counts no credit, and marks Needs review, for a distribution no annual tax statement covers yet', () => {
    const pay = act({ type: 'DIVIDEND', date: '2026-10-20', amount: 50 });
    const row = report([buy('2025-01-01', 10, 10), pay], {
      defaults: [etf],
      prices: { VAS: [q('2026-12-01', 10)] },
    }).rows[0]!;
    expect(row.dividends).toBe(50);
    expect(row.frankingCredits).toBe(0);
    expect(row.foreignTaxCredits).toBe(0);
    expect(row.status).toBe('needs_review');
    expect(row.notes.join(' ')).toMatch(/no annual tax statement/);
  });
});

describe('performanceReport: totals', () => {
  it('adds the rows and takes the least certain status', () => {
    const activities = [
      buy('2025-01-01', 10, 10),
      buy('2025-01-01', 10, 5, { assetId: 'BHP', symbol: 'BHP' }),
    ];
    const r = report(activities, { prices: { VAS: [q('2026-12-01', 12)] } });
    expect(r.rows.map((x) => x.symbol)).toEqual(['BHP', 'VAS']);
    expect(r.totals.purchases).toBe(150);
    expect(r.totals.capitalGain).toBe(-30);
    expect(r.totals.status).toBe('needs_review');
  });
});
