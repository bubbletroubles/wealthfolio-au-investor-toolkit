// 45-day holding period rule across accounts and taxpayers: transfers, last in, first out, and units
// without purchase history (ITAA 1997 s 207-145; You and your shares 2026). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { holdingPeriodTest } from './holding-period';
import { act, buy, divAnn, holdingSettings as settings, sell } from './test-helpers';
import type { DistributionAnnotation, OpeningParcel } from './types';

describe('holding period test with transfers between the taxpayer’s own accounts (You and your shares 2026, "Holding period rule")', () => {
  it('a sale from the receiving account on the day the units arrive comes after the arrival, so it counts', () => {
    // Bought 5 days before ex, moved to acc2 and sold there 10 days after ex: fails.
    const r = holdingPeriodTest({
      activities: [
        buy('2026-03-05', 100, 10),
        act({ type: 'TRANSFER_OUT', date: '2026-03-20', quantity: 100, accountId: 'acc1' }),
        act({ type: 'TRANSFER_IN', date: '2026-03-20', quantity: 100, accountId: 'acc2' }),
        sell('2026-03-20', 100, 10, { accountId: 'acc2' }),
      ],
      accountId: 'acc1',
      assetId: 'VAS',
      exDate: '2026-03-10',
      asOf: '2026-11-30',
    });
    expect(r).toMatchObject({ outcome: 'fail', unitsAtEx: 100, qualifyingUnits: 0 });
  });

  it('units that left before the ex-date and are sold in the receiving account the day they arrive: the sale takes them, so they fail', () => {
    // Bought 1 March, sent 8 March (before the 10 March ex-date), arrived and sold 25 March:
    // 23 qualifying days. The sale must come after the arrival, as in the parcels.
    const r = holdingPeriodTest({
      activities: [
        buy('2026-03-01', 100, 10),
        act({
          type: 'TRANSFER_OUT',
          date: '2026-03-08',
          quantity: 100,
          accountId: 'acc1',
          sourceGroupId: 'g',
        }),
        act({
          type: 'TRANSFER_IN',
          date: '2026-03-25',
          quantity: 100,
          accountId: 'acc2',
          sourceGroupId: 'g',
        }),
        sell('2026-03-25', 100, 10, { accountId: 'acc2' }),
      ],
      accountId: 'acc2',
      assetId: 'VAS',
      exDate: '2026-03-10',
      asOf: '2026-11-30',
    });
    expect(r).toMatchObject({ outcome: 'fail', unitsAtEx: 100, qualifyingUnits: 0 });
  });

  it('units on their way to the dividend’s account on the ex-date carry the dividend', () => {
    const r = holdingPeriodTest({
      activities: [
        buy('2025-01-10', 100, 10),
        act({ type: 'TRANSFER_OUT', date: '2026-03-08', quantity: 100, accountId: 'acc1' }),
        act({ type: 'TRANSFER_IN', date: '2026-03-12', quantity: 100, accountId: 'acc2' }),
      ],
      accountId: 'acc2',
      assetId: 'VAS',
      exDate: '2026-03-10',
      asOf: '2026-11-30',
    });
    expect(r).toMatchObject({ outcome: 'pass', unitsAtEx: 100 });
  });
});

describe('holding period test across taxpayers (You and your shares 2026, "Holding period rule")', () => {
  it('units moved to another taxpayer’s account are no longer held by this taxpayer', () => {
    const d = act({ type: 'DIVIDEND', date: '2026-03-25', amount: 14000, id: 'd1' });
    const r = computeTax({
      activities: [
        buy('2026-03-01', 1000, 10),
        act({ type: 'TRANSFER_OUT', date: '2026-03-15', quantity: 1000, accountId: 'acc1' }),
        act({ type: 'TRANSFER_IN', date: '2026-03-15', quantity: 1000, accountId: 'acc2' }),
        d,
      ],
      annotations: [
        divAnn('d1', {
          frankedAud: 14000,
          unfrankedAud: 0,
          frankingCreditAud: 6000,
          exDate: '2026-03-10',
        }),
      ],
      assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
      settings: settings({
        taxpayers: [
          { id: 'me', name: 'Me', entity: 'individual' },
          { id: 'spouse', name: 'Spouse', entity: 'individual' },
        ],
        accounts: [
          { accountId: 'acc1', taxpayerId: 'me', ownershipPct: 100 },
          { accountId: 'acc2', taxpayerId: 'spouse', ownershipPct: 100 },
        ],
      }),
      asOf: '2026-11-30',
    });
    const me = r.years.find((y) => y.fy === 2026 && y.taxpayer.id === 'me')!;
    expect(me.labels.find((l) => l.label === '11U')!.amountAud).toBe(0);
    expect(me.income[0]!.holdingPeriod?.outcome).toBe('fail');
  });
});

describe('last in, first out across the taxpayer’s accounts (ATO, "Last in first out method for the holding period requirement")', () => {
  it('a sale from one account takes the newest units held in any account', () => {
    // Account A: 100 bought in January. Account B: 100 bought 1 June. Ex-date 2 June; A sells
    // 100 on 5 June. The newest units (B's) are taken as sold: they fail; A's pass.
    const r = holdingPeriodTest({
      activities: [
        buy('2026-01-02', 100, 10, { accountId: 'accA' }),
        buy('2026-06-01', 100, 10, { accountId: 'accB' }),
        sell('2026-06-05', 100, 10, { accountId: 'accA' }),
      ],
      accountId: 'accA',
      assetId: 'VAS',
      exDate: '2026-06-02',
      asOf: '2026-11-30',
    });
    expect(r).toMatchObject({ outcome: 'partial', unitsAtEx: 200, qualifyingUnits: 100 });
  });

  it('a split while units are between accounts: the transfer in carries the new count', () => {
    // 100 old units move, arriving as 200 after a 2:1 split; 100 recent units bought before the
    // ex-date are sold soon after it (last in, first out): 200 of 300 pass.
    const r = holdingPeriodTest({
      activities: [
        buy('2025-01-02', 100, 10, { accountId: 'acc1' }),
        act({
          type: 'TRANSFER_OUT',
          date: '2026-03-01',
          quantity: 100,
          accountId: 'acc1',
          sourceGroupId: 'g',
        }),
        act({
          type: 'TRANSFER_IN',
          date: '2026-03-05',
          quantity: 200,
          accountId: 'acc2',
          sourceGroupId: 'g',
        }),
        buy('2026-03-06', 100, 5, { accountId: 'acc2' }),
        sell('2026-03-20', 100, 5, { accountId: 'acc2' }),
      ],
      accountId: 'acc2',
      assetId: 'VAS',
      exDate: '2026-03-10',
      asOf: '2026-11-30',
    });
    expect(r).toMatchObject({ outcome: 'partial', unitsAtEx: 300, qualifyingUnits: 200 });
  });
});

describe('pooled 45-day test keeps each account’s count right (ATO, "Last in first out method")', () => {
  it('a sale that takes another account’s newer units leaves every account with the units it really holds', () => {
    // A buys 100 in January, B 100 in March. A sells 50 in April: B's March units are taken
    // as sold. B then moves 100 to C. The taxpayer holds 150, not 200.
    const r = holdingPeriodTest({
      activities: [
        buy('2026-01-05', 100, 10, { accountId: 'accA' }),
        buy('2026-03-02', 100, 10, { accountId: 'accB' }),
        sell('2026-04-01', 50, 10, { accountId: 'accA' }),
        act({
          type: 'TRANSFER_OUT',
          date: '2026-04-10',
          quantity: 100,
          accountId: 'accB',
          sourceGroupId: 'g',
        }),
        act({
          type: 'TRANSFER_IN',
          date: '2026-04-10',
          quantity: 100,
          accountId: 'accC',
          sourceGroupId: 'g',
        }),
      ],
      accountId: 'accA',
      assetId: 'VAS',
      exDate: '2026-05-10',
      asOf: '2026-11-30',
    });
    expect(r.unitsAtEx).toBeCloseTo(150, 6);
  });

  it('opening parcels that don’t add up to the transfer make the result Needs review', () => {
    const tin = act({ type: 'TRANSFER_IN', date: '2025-08-01', quantity: 100, id: 'tin' });
    const op: OpeningParcel = {
      kind: 'opening_parcel',
      activityId: 'tin',
      fingerprint: 'fp',
      parcelId: 'op_tin_1',
      acquired: '2020-01-01',
      units: 80,
      costBaseAud: 800,
      status: 'confirmed',
      updatedAt: '',
    };
    const r = holdingPeriodTest({
      activities: [tin],
      openingParcels: [op],
      accountId: 'acc1',
      assetId: 'VAS',
      exDate: '2026-03-10',
      asOf: '2026-11-30',
    });
    expect(r.acquisitionStatus).toBe('needs_review');
  });

  it('no units in any account: the message says any of your accounts', () => {
    const d = act({ type: 'DIVIDEND', date: '2026-03-25', amount: 14000, id: 'd1' });
    const r = computeTax({
      activities: [buy('2026-04-01', 100, 10), d],
      annotations: [
        divAnn('d1', {
          frankedAud: 14000,
          unfrankedAud: 0,
          frankingCreditAud: 6000,
          exDate: '2026-03-10',
        }),
      ],
      assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
      settings: settings(),
      asOf: '2026-11-30',
    });
    expect(r.issues.find((i) => i.code === 'holding_period_no_units')!.message).toMatch(
      /any of your accounts/,
    );
  });

  it('a statement in review with no franking credits doesn’t make exempt credits Estimated', () => {
    const d = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 700, id: 'd1' });
    const pay = act({
      type: 'DIVIDEND',
      date: '2026-01-16',
      amount: 50,
      assetId: 'ETF',
      symbol: 'ETF',
    });
    const st: DistributionAnnotation = {
      kind: 'distribution',
      accountId: 'acc1',
      assetId: 'ETF',
      fy: 2026,
      status: 'confirmed',
      updatedAt: '',
      labels: { '13U': 10 },
      capitalGains: { discountedShownAs: 'grossed_up' },
      cash: { gross: 100, net: 50 },
      amit: {},
      payments: [{ activityId: pay.id, fingerprint: activityFingerprint(pay) }],
    };
    const r = computeTax({
      activities: [d, pay],
      annotations: [divAnn('d1', { frankedAud: 700, unfrankedAud: 0, frankingCreditAud: 300 }), st],
      assetDefaults: [
        { assetId: 'VAS', structure: 'ordinary_share' },
        { assetId: 'ETF', structure: 'etf_amit' },
      ],
      settings: settings(),
      asOf: '2026-11-30',
    });
    expect(
      r.years.find((y) => y.fy === 2026)!.income.find((i) => i.activityId === 'd1')!.creditStatus,
    ).toBe('confirmed');
  });
});

describe('a transfer in with no purchase history (design spec, "Holdings without full history")', () => {
  const transferThenSale = [
    act({ type: 'TRANSFER_IN', date: '2026-03-01', quantity: 100, id: 'tin' }),
    sell('2026-03-20', 100, 10),
  ];

  it('the transfer date stands in for the purchase date, so a result built on it is Needs review', () => {
    const r = holdingPeriodTest({
      activities: transferThenSale,
      accountId: 'acc1',
      assetId: 'VAS',
      exDate: '2026-03-10',
      asOf: '2026-11-30',
    });
    expect(r).toMatchObject({ outcome: 'fail', acquisitionStatus: 'needs_review' });
  });

  it('once opening parcels are entered the result uses their dates and is Confirmed', () => {
    const op: OpeningParcel = {
      kind: 'opening_parcel',
      activityId: 'tin',
      fingerprint: 'fp',
      parcelId: 'op_tin_1',
      acquired: '2020-01-01',
      units: 100,
      costBaseAud: 1000,
      status: 'confirmed',
      updatedAt: '',
    };
    const r = holdingPeriodTest({
      activities: transferThenSale,
      openingParcels: [op],
      accountId: 'acc1',
      assetId: 'VAS',
      exDate: '2026-03-10',
      asOf: '2026-11-30',
    });
    expect(r).toMatchObject({ outcome: 'pass', acquisitionStatus: 'confirmed' });
  });

  it('a denied credit on stand-in units shows as Needs review, not Confirmed', () => {
    const d = act({ type: 'DIVIDEND', date: '2026-03-25', amount: 14000, id: 'd1' });
    const r = computeTax({
      activities: [...transferThenSale, d],
      annotations: [
        divAnn('d1', {
          frankedAud: 14000,
          unfrankedAud: 0,
          frankingCreditAud: 6000,
          exDate: '2026-03-10',
        }),
      ],
      assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
      settings: settings(),
      asOf: '2026-11-30',
    });
    expect(
      r.years.find((y) => y.fy === 2026)!.income.find((i) => i.activityId === 'd1')!.creditStatus,
    ).toBe('needs_review');
  });
});

describe('units a sale took still steer last in, first out (You and your shares 2026, Example 7)', () => {
  it('a sale that takes stand-in units from a transfer in with no purchase history leaves the result Needs review', () => {
    // The 15 March stand-in is taken first; with an earlier real purchase date the sale
    // would have taken the 1 March units, which would then fail.
    const r = holdingPeriodTest({
      activities: [
        buy('2026-03-01', 100, 10),
        act({ type: 'TRANSFER_IN', date: '2026-03-15', quantity: 100, id: 'tin' }),
        sell('2026-03-20', 100, 10),
      ],
      accountId: 'acc1',
      assetId: 'VAS',
      exDate: '2026-03-10',
      asOf: '2026-11-30',
    });
    expect(r).toMatchObject({ outcome: 'pass', acquisitionStatus: 'needs_review' });
  });

  it('a sale that takes units bought after the ex-date keeps the result Confirmed', () => {
    const r = holdingPeriodTest({
      activities: [
        buy('2026-03-01', 100, 10),
        buy('2026-03-15', 100, 10),
        sell('2026-03-20', 100, 10),
      ],
      accountId: 'acc1',
      assetId: 'VAS',
      exDate: '2026-03-10',
      asOf: '2026-11-30',
    });
    expect(r).toMatchObject({ outcome: 'pass', acquisitionStatus: 'confirmed' });
  });
});

describe('units a sale took stop mattering once nothing is left before the ex-date', () => {
  it('stand-in units all sold before later purchases: the units held at the ex-date decide the status', () => {
    const r = holdingPeriodTest({
      activities: [
        act({ type: 'TRANSFER_IN', date: '2026-01-01', quantity: 100, id: 'tin' }),
        sell('2026-01-10', 100, 10),
        buy('2026-02-01', 100, 10),
      ],
      accountId: 'acc1',
      assetId: 'VAS',
      exDate: '2026-03-10',
      asOf: '2026-11-30',
    });
    expect(r).toMatchObject({ outcome: 'pass', acquisitionStatus: 'confirmed' });
  });
});
