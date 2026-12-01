// The 45-day holding period rule (ITAA 1997 s 207-145(1)(a); ATO, You and your shares
// 2026, "Holding period rule"). Synthetic fixtures, plus the ATO's worked examples.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { holdingPeriodTest, qualifyingDays } from './holding-period';
import { act, buy, divAnn, sell } from './test-helpers';
import type { DistributionAnnotation, OpeningParcel, Settings } from './types';

const settings = (extra: Partial<Settings> = {}): Settings => ({
  schemaVersion: 1,
  taxpayers: [{ id: 'me', name: 'Me', entity: 'individual' }],
  accounts: [
    { accountId: 'acc1', taxpayerId: 'me', ownershipPct: 100 },
    { accountId: 'acc2', taxpayerId: 'me', ownershipPct: 100 },
  ],
  matching: 'fifo_account',
  amitApportionment: 'record_date_weighted',
  cgtRules: { version: '2026.1', smsfDiscount: 1 / 3, withinCategoryLossOrder: 'largest_gain_first' },
  cpi: { source: 'abs' },
  carriedLosses: [],
  relatedPaymentsDeclaration: [{ taxpayerId: 'me', fy: 2026, noneMade: true }],
  ...extra,
});

const test = (activities: ReturnType<typeof act>[], exDate: string, extra: { secondary?: boolean; asOf?: string; openingParcels?: OpeningParcel[] } = {}) =>
  holdingPeriodTest({ activities, accountId: 'acc1', assetId: 'VAS', exDate, asOf: extra.asOf ?? '2027-06-30', ...extra });

describe('qualifying days exclude the days of acquisition and disposal (You and your shares 2026, "Holding period rule")', () => {
  it('bought 1 March, sold 16 April: 45 days held (2 March to 15 April)', () => {
    expect(qualifyingDays('2026-03-01', '2026-04-16', '2026-03-10', false)).toBe(45);
  });
  it('sold a day earlier: 44 days', () => {
    expect(qualifyingDays('2026-03-01', '2026-04-15', '2026-03-10', false)).toBe(44);
  });
  it('the primary period ends 45 days after the ex-dividend date (ATO, "Franking credit trading")', () => {
    // Held long before; counting stops at ex + 45.
    expect(qualifyingDays('2020-01-01', undefined, '2026-03-10', false)).toBeGreaterThanOrEqual(45);
  });
  it('the secondary period starts 45 days before the ex-dividend date (related payment made)', () => {
    // Held from long before, sold the day after the ex-date: 45 days before ex + ex day itself = 46 days.
    expect(qualifyingDays('2020-01-01', '2026-03-11', '2026-03-10', true)).toBe(46);
    // Bought 28 Feb (counting from 1 March), sold 9 April: 31 + 8 = 39 days.
    expect(qualifyingDays('2026-02-28', '2026-04-09', '2026-03-10', true)).toBe(39);
  });
});

describe('holding period test for one dividend (ITAA 1997 s 207-145; You and your shares 2026)', () => {
  it('units held well before and after the ex-dividend date pass', () => {
    const r = test([buy('2025-01-10', 100, 10)], '2026-03-10');
    expect(r).toMatchObject({ outcome: 'pass', unitsAtEx: 100, qualifyingUnits: 100, pending: false });
  });

  it('bought just before the ex-date and sold soon after fails', () => {
    const r = test([buy('2026-03-05', 100, 10), sell('2026-03-20', 100, 10)], '2026-03-10');
    expect(r).toMatchObject({ outcome: 'fail', unitsAtEx: 100, qualifyingUnits: 0 });
  });

  it('units bought on the ex-dividend date do not carry the dividend', () => {
    const r = test([buy('2025-01-10', 100, 10), buy('2026-03-10', 50, 10)], '2026-03-10');
    expect(r.unitsAtEx).toBe(100);
  });

  it('a later sale takes the most recently acquired units first, last in first out (You and your shares 2026, Example 7)', () => {
    // 100 old units and 100 bought days before the ex-date; 100 sold soon after.
    // LIFO: the sale takes the new units, so the old ones still qualify: half the units pass.
    const r = test([buy('2025-01-10', 100, 10), buy('2026-03-05', 100, 10), sell('2026-03-20', 100, 10)], '2026-03-10');
    expect(r).toMatchObject({ outcome: 'partial', unitsAtEx: 200, qualifyingUnits: 100 });
  });

  it('units bought after the ex-date are sold before the units that carry the dividend (LIFO)', () => {
    const r = test([buy('2026-03-05', 100, 10), buy('2026-03-12', 100, 10), sell('2026-03-20', 100, 10)], '2026-03-10');
    expect(r).toMatchObject({ outcome: 'pass', unitsAtEx: 100, qualifyingUnits: 100 });
  });

  it('still held, inside the 45 days: passes for now, but pending', () => {
    const r = test([buy('2026-03-05', 100, 10)], '2026-03-10', { asOf: '2026-03-25' });
    expect(r).toMatchObject({ outcome: 'pass', pending: true });
  });

  it('a split scales the units but keeps the count of units at the ex-date', () => {
    const r = test([buy('2026-03-05', 100, 10), act({ type: 'SPLIT', date: '2026-03-15', amount: 2 }), sell('2026-03-20', 100, 5)], '2026-03-10');
    // 200 units after the split; 100 sold (LIFO, all from the one parcel): half the original 100 fail.
    expect(r).toMatchObject({ outcome: 'partial', unitsAtEx: 100, qualifyingUnits: 50 });
  });

  it('a transfer between the taxpayer’s own accounts keeps the units held', () => {
    const out = act({ type: 'TRANSFER_OUT', date: '2026-03-15', quantity: 100, accountId: 'acc1' });
    const inn = act({ type: 'TRANSFER_IN', date: '2026-03-15', quantity: 100, accountId: 'acc2' });
    const r = test([buy('2026-03-05', 100, 10), out, inn], '2026-03-10');
    expect(r).toMatchObject({ outcome: 'pass', unitsAtEx: 100 });
  });

  it('no units held on the ex-date: no_units', () => {
    expect(test([buy('2026-04-01', 100, 10)], '2026-03-10').outcome).toBe('no_units');
  });
});

describe('ATO worked examples (You and your shares 2026, "Holding period rule")', () => {
  const share = [{ assetId: 'VAS', structure: 'ordinary_share' as const }];
  const year = (r: ReturnType<typeof computeTax>) => r.years.find((y) => y.fy === 2026)!;

  it('Example 6, Matthew: bought 1 March, sold 10 April after an 8 April dividend; no credit, franked amount still shown', () => {
    // $13,066 fully franked with $5,600 credits. The ex-dividend date isn't given in the
    // example; any date before the payment gives the same result, since he held only
    // 39 days (2 March to 9 April).
    const d = act({ type: 'DIVIDEND', date: '2026-04-08', amount: 13066, id: 'd1' });
    const r = computeTax({
      activities: [buy('2026-03-01', 1000, 10), d, sell('2026-04-10', 1000, 10)],
      annotations: [divAnn('d1', { frankedAud: 13066, unfrankedAud: 0, frankingCreditAud: 5600, exDate: '2026-03-20' })],
      assetDefaults: share,
      settings: settings(),
      asOf: '2026-11-30',
    });
    expect(year(r).labels.find((l) => l.label === '11T')!.amountAud).toBe(13066);
    expect(year(r).labels.find((l) => l.label === '11U')).toMatchObject({ amountAud: 0, status: 'confirmed' });
  });

  it('Example 7, Jessica: 10,000 held 12 months, 4,000 bought 10 days before ex and sold 20 days after; no credit on the 4,000', () => {
    const r = holdingPeriodTest({
      activities: [buy('2025-03-01', 10000, 1), buy('2026-02-28', 4000, 1), sell('2026-03-30', 4000, 1)],
      accountId: 'acc1',
      assetId: 'VAS',
      exDate: '2026-03-10',
      asOf: '2026-11-30',
    });
    expect(r).toMatchObject({ outcome: 'partial', unitsAtEx: 14000, qualifyingUnits: 10000 });
  });
});

describe('franking credit after the holding period rule (s 207-145; design spec, "45-day holding period rule")', () => {
  const big = (extra: Partial<Parameters<typeof divAnn>[1]> = {}) =>
    divAnn('d1', { frankedAud: 14000, unfrankedAud: 0, frankingCreditAud: 6000, ...extra });
  const dividend = act({ type: 'DIVIDEND', date: '2026-03-25', amount: 14000, id: 'd1' });
  const share = [{ assetId: 'VAS', structure: 'ordinary_share' as const }];
  const label11U = (r: ReturnType<typeof computeTax>) => r.years.find((y) => y.fy === 2026)!.labels.find((l) => l.label === '11U')!;

  it('above $5,000, a credit on units held 45 days is allowed and Confirmed', () => {
    const r = computeTax({
      activities: [buy('2025-01-10', 1000, 10), dividend],
      annotations: [big({ exDate: '2026-03-10' })],
      assetDefaults: share,
      settings: settings(),
      asOf: '2026-11-30',
    });
    expect(label11U(r)).toMatchObject({ amountAud: 6000, status: 'confirmed' });
  });

  it('above $5,000, a credit on units sold within 45 days is left out of 11U', () => {
    const r = computeTax({
      activities: [buy('2026-03-05', 1000, 10), sell('2026-03-20', 1000, 10), dividend],
      annotations: [big({ exDate: '2026-03-10' })],
      assetDefaults: share,
      settings: settings(),
      asOf: '2026-11-30',
    });
    expect(label11U(r)).toMatchObject({ amountAud: 0, status: 'confirmed' });
    const line = r.years.find((y) => y.fy === 2026)!.income[0]!;
    expect(line.creditNote).toMatch(/left out of 11U/);
    expect(line.frankingCreditAud).toBe(6000);
  });

  it('above $5,000 with no ex-dividend date: Needs review and a Needs data item', () => {
    const r = computeTax({
      activities: [buy('2025-01-10', 1000, 10), dividend],
      annotations: [big()],
      assetDefaults: share,
      settings: settings(),
      asOf: '2026-11-30',
    });
    expect(label11U(r).status).toBe('needs_review');
    expect(r.issues.some((i) => i.code === 'ex_date_missing' && i.activityId === 'd1')).toBe(true);
  });

  it('with a related payment made, the secondary period applies even under $5,000 (no exemption)', () => {
    const small = act({ type: 'DIVIDEND', date: '2026-03-25', amount: 700, id: 'd1' });
    const r = computeTax({
      // Bought 5 days before ex, sold a month after: 26 + 9 = 35 days in the secondary period.
      activities: [buy('2026-03-05', 100, 10), sell('2026-04-10', 100, 10), small],
      annotations: [divAnn('d1', { frankedAud: 700, unfrankedAud: 0, frankingCreditAud: 300, exDate: '2026-03-10', relatedPayment: 'made' })],
      assetDefaults: share,
      settings: settings(),
      asOf: '2026-11-30',
    });
    expect(label11U(r)).toMatchObject({ amountAud: 0, status: 'confirmed' });
  });

  it('a window still open makes the credit Estimated', () => {
    const r = computeTax({
      activities: [buy('2026-03-05', 1000, 10), dividend],
      annotations: [big({ exDate: '2026-03-10' })],
      assetDefaults: share,
      settings: settings(),
      asOf: '2026-03-28',
    });
    expect(label11U(r)).toMatchObject({ amountAud: 6000, status: 'estimated' });
  });
});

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
        act({ type: 'TRANSFER_OUT', date: '2026-03-08', quantity: 100, accountId: 'acc1', sourceGroupId: 'g' }),
        act({ type: 'TRANSFER_IN', date: '2026-03-25', quantity: 100, accountId: 'acc2', sourceGroupId: 'g' }),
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

describe('45-day rule messages (s 207-145)', () => {
  const share = [{ assetId: 'VAS', structure: 'ordinary_share' as const }];

  it('a dividend with no holding in Wealthfolio says so, not that the ex-dividend date is missing', () => {
    const d = act({ type: 'DIVIDEND', date: '2026-03-25', amount: 14000, id: 'd1', assetId: null, symbol: null });
    const r = computeTax({
      activities: [d],
      annotations: [divAnn('d1', { frankedAud: 14000, unfrankedAud: 0, frankingCreditAud: 6000, exDate: '2026-03-10' })],
      assetDefaults: share,
      settings: settings(),
      asOf: '2026-11-30',
    });
    expect(r.issues.some((i) => i.code === 'dividend_without_holding' && i.activityId === 'd1')).toBe(true);
    expect(r.issues.some((i) => i.code === 'ex_date_missing')).toBe(false);
  });

  it('a part pass names the units without floating-point noise', () => {
    // A 1:3 split after the ex-date, then 100 of the 300 units sold (LIFO): 33.33... of the
    // original 100 fail.
    const d = act({ type: 'DIVIDEND', date: '2026-03-25', amount: 14000, id: 'd1' });
    const r = computeTax({
      activities: [buy('2026-03-05', 100, 10), act({ type: 'SPLIT', date: '2026-03-15', amount: 3 }), sell('2026-03-20', 100, 4), d],
      annotations: [divAnn('d1', { frankedAud: 14000, unfrankedAud: 0, frankingCreditAud: 6000, exDate: '2026-03-10' })],
      assetDefaults: share,
      settings: settings(),
      asOf: '2026-11-30',
    });
    const note = r.years.find((y) => y.fy === 2026)!.income[0]!.creditNote!;
    expect(note).toMatch(/^Only 66\.666667 of 100 units/);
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
      annotations: [divAnn('d1', { frankedAud: 14000, unfrankedAud: 0, frankingCreditAud: 6000, exDate: '2026-03-10' })],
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
      activities: [buy('2026-01-02', 100, 10, { accountId: 'accA' }), buy('2026-06-01', 100, 10, { accountId: 'accB' }), sell('2026-06-05', 100, 10, { accountId: 'accA' })],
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
        act({ type: 'TRANSFER_OUT', date: '2026-03-01', quantity: 100, accountId: 'acc1', sourceGroupId: 'g' }),
        act({ type: 'TRANSFER_IN', date: '2026-03-05', quantity: 200, accountId: 'acc2', sourceGroupId: 'g' }),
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

describe('who gets the small shareholder exemption, and how sure (former ITAA 1936 s 160APHT)', () => {
  const share = [{ assetId: 'VAS', structure: 'ordinary_share' as const }];

  it('only individuals: a super fund account gets the 45-day rule even under $5,000 (s 160APHT(1)(a))', () => {
    const d = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 700, id: 'd1' });
    const r = computeTax({
      activities: [buy('2025-01-10', 100, 10), d],
      annotations: [divAnn('d1', { frankedAud: 700, unfrankedAud: 0, frankingCreditAud: 300 })],
      assetDefaults: share,
      settings: settings({ taxpayers: [{ id: 'me', name: 'Fund', entity: 'super_member_direct' }] }),
      asOf: '2026-11-30',
    });
    expect(r.years.find((y) => y.fy === 2026)!.labels.find((l) => l.label === '11U')!.status).toBe('needs_review');
    expect(r.issues.some((i) => i.code === 'ex_date_missing' && i.activityId === 'd1')).toBe(true);
  });

  it('a credit relying on the exemption is Estimated while a statement in the $5,000 total is in review', () => {
    const d = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 7000, id: 'd1' });
    const pay = act({ type: 'DIVIDEND', date: '2026-01-16', amount: 50, assetId: 'ETF', symbol: 'ETF' });
    // Net cash doesn't match gross cash less withholding: the statement fails a check.
    const st: DistributionAnnotation = {
      kind: 'distribution',
      accountId: 'acc1',
      assetId: 'ETF',
      fy: 2026,
      status: 'confirmed',
      updatedAt: '',
      labels: { '13U': 10, '13Q': 500 },
      capitalGains: { discountedShownAs: 'grossed_up' },
      cash: { gross: 100, net: 50 },
      amit: {},
      payments: [{ activityId: pay.id, fingerprint: activityFingerprint(pay) }],
    };
    const r = computeTax({
      activities: [d, pay],
      annotations: [divAnn('d1', { frankedAud: 7000, unfrankedAud: 0, frankingCreditAud: 3000 }), st],
      assetDefaults: [...share, { assetId: 'ETF', structure: 'etf_amit' }],
      settings: settings(),
      asOf: '2026-11-30',
    });
    const line = r.years.find((y) => y.fy === 2026)!.income.find((i) => i.activityId === 'd1')!;
    expect(line.creditStatus).toBe('estimated');
  });

  it('a 45-day pass that relies on an estimated opening parcel date is Estimated', () => {
    const tin = act({ type: 'TRANSFER_IN', date: '2025-08-01', quantity: 1000, id: 'tin' });
    const d = act({ type: 'DIVIDEND', date: '2026-03-25', amount: 14000, id: 'd1' });
    const op: OpeningParcel = {
      kind: 'opening_parcel',
      activityId: 'tin',
      fingerprint: 'fp',
      parcelId: 'op_tin_1',
      acquired: '2020-01-01',
      units: 1000,
      costBaseAud: 10000,
      status: 'estimated',
      updatedAt: '',
    };
    const r = computeTax({
      activities: [tin, d],
      annotations: [op, divAnn('d1', { frankedAud: 14000, unfrankedAud: 0, frankingCreditAud: 6000, exDate: '2026-03-10' })],
      assetDefaults: share,
      settings: settings(),
      asOf: '2026-11-30',
    });
    expect(r.years.find((y) => y.fy === 2026)!.labels.find((l) => l.label === '11U')).toMatchObject({ amountAud: 6000, status: 'estimated' });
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
        act({ type: 'TRANSFER_OUT', date: '2026-04-10', quantity: 100, accountId: 'accB', sourceGroupId: 'g' }),
        act({ type: 'TRANSFER_IN', date: '2026-04-10', quantity: 100, accountId: 'accC', sourceGroupId: 'g' }),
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
    const op: OpeningParcel = { kind: 'opening_parcel', activityId: 'tin', fingerprint: 'fp', parcelId: 'op_tin_1', acquired: '2020-01-01', units: 80, costBaseAud: 800, status: 'confirmed', updatedAt: '' };
    const r = holdingPeriodTest({ activities: [tin], openingParcels: [op], accountId: 'acc1', assetId: 'VAS', exDate: '2026-03-10', asOf: '2026-11-30' });
    expect(r.acquisitionStatus).toBe('needs_review');
  });

  it('no units in any account: the message says any of your accounts', () => {
    const d = act({ type: 'DIVIDEND', date: '2026-03-25', amount: 14000, id: 'd1' });
    const r = computeTax({
      activities: [buy('2026-04-01', 100, 10), d],
      annotations: [divAnn('d1', { frankedAud: 14000, unfrankedAud: 0, frankingCreditAud: 6000, exDate: '2026-03-10' })],
      assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
      settings: settings(),
      asOf: '2026-11-30',
    });
    expect(r.issues.find((i) => i.code === 'holding_period_no_units')!.message).toMatch(/any of your accounts/);
  });

  it('a statement in review with no franking credits doesn’t make exempt credits Estimated', () => {
    const d = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 700, id: 'd1' });
    const pay = act({ type: 'DIVIDEND', date: '2026-01-16', amount: 50, assetId: 'ETF', symbol: 'ETF' });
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
      assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }, { assetId: 'ETF', structure: 'etf_amit' }],
      settings: settings(),
      asOf: '2026-11-30',
    });
    expect(r.years.find((y) => y.fy === 2026)!.income.find((i) => i.activityId === 'd1')!.creditStatus).toBe('confirmed');
  });
});

describe('a transfer in with no purchase history (design spec, "Holdings without full history")', () => {
  const transferThenSale = [
    act({ type: 'TRANSFER_IN', date: '2026-03-01', quantity: 100, id: 'tin' }),
    sell('2026-03-20', 100, 10),
  ];

  it('the transfer date stands in for the purchase date, so a result built on it is Needs review', () => {
    const r = holdingPeriodTest({ activities: transferThenSale, accountId: 'acc1', assetId: 'VAS', exDate: '2026-03-10', asOf: '2026-11-30' });
    expect(r).toMatchObject({ outcome: 'fail', acquisitionStatus: 'needs_review' });
  });

  it('once opening parcels are entered the result uses their dates and is Confirmed', () => {
    const op: OpeningParcel = { kind: 'opening_parcel', activityId: 'tin', fingerprint: 'fp', parcelId: 'op_tin_1', acquired: '2020-01-01', units: 100, costBaseAud: 1000, status: 'confirmed', updatedAt: '' };
    const r = holdingPeriodTest({ activities: transferThenSale, openingParcels: [op], accountId: 'acc1', assetId: 'VAS', exDate: '2026-03-10', asOf: '2026-11-30' });
    expect(r).toMatchObject({ outcome: 'pass', acquisitionStatus: 'confirmed' });
  });

  it('a denied credit on stand-in units shows as Needs review, not Confirmed', () => {
    const d = act({ type: 'DIVIDEND', date: '2026-03-25', amount: 14000, id: 'd1' });
    const r = computeTax({
      activities: [...transferThenSale, d],
      annotations: [divAnn('d1', { frankedAud: 14000, unfrankedAud: 0, frankingCreditAud: 6000, exDate: '2026-03-10' })],
      assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
      settings: settings(),
      asOf: '2026-11-30',
    });
    expect(r.years.find((y) => y.fy === 2026)!.income.find((i) => i.activityId === 'd1')!.creditStatus).toBe('needs_review');
  });
});

describe('units a sale took still steer last in, first out (You and your shares 2026, Example 7)', () => {
  it('a sale that takes stand-in units from a transfer in with no purchase history leaves the result Needs review', () => {
    // The 15 March stand-in is taken first; with an earlier real purchase date the sale
    // would have taken the 1 March units, which would then fail.
    const r = holdingPeriodTest({
      activities: [buy('2026-03-01', 100, 10), act({ type: 'TRANSFER_IN', date: '2026-03-15', quantity: 100, id: 'tin' }), sell('2026-03-20', 100, 10)],
      accountId: 'acc1',
      assetId: 'VAS',
      exDate: '2026-03-10',
      asOf: '2026-11-30',
    });
    expect(r).toMatchObject({ outcome: 'pass', acquisitionStatus: 'needs_review' });
  });

  it('a sale that takes units bought after the ex-date keeps the result Confirmed', () => {
    const r = holdingPeriodTest({
      activities: [buy('2026-03-01', 100, 10), buy('2026-03-15', 100, 10), sell('2026-03-20', 100, 10)],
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
