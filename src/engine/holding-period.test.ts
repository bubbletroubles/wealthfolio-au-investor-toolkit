// The 45-day holding period rule (ITAA 1997 s 207-145(1)(a); ATO, You and your shares
// 2026, "Holding period rule"). Synthetic fixtures, plus the ATO's worked examples.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { holdingPeriodTest, qualifyingDays } from './holding-period';
import {
  act,
  buy,
  divAnn,
  holdingSettings as settings,
  holdingTest as test,
  sell,
} from './test-helpers';
import type { DistributionAnnotation, OpeningParcel } from './types';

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
    expect(r).toMatchObject({
      outcome: 'pass',
      unitsAtEx: 100,
      qualifyingUnits: 100,
      pending: false,
    });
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
    const r = test(
      [buy('2025-01-10', 100, 10), buy('2026-03-05', 100, 10), sell('2026-03-20', 100, 10)],
      '2026-03-10',
    );
    expect(r).toMatchObject({ outcome: 'partial', unitsAtEx: 200, qualifyingUnits: 100 });
  });

  it('units bought after the ex-date are sold before the units that carry the dividend (LIFO)', () => {
    const r = test(
      [buy('2026-03-05', 100, 10), buy('2026-03-12', 100, 10), sell('2026-03-20', 100, 10)],
      '2026-03-10',
    );
    expect(r).toMatchObject({ outcome: 'pass', unitsAtEx: 100, qualifyingUnits: 100 });
  });

  it('still held, inside the 45 days: passes for now, but pending', () => {
    const r = test([buy('2026-03-05', 100, 10)], '2026-03-10', { asOf: '2026-03-25' });
    expect(r).toMatchObject({ outcome: 'pass', pending: true });
  });

  it('a split scales the units but keeps the count of units at the ex-date', () => {
    const r = test(
      [
        buy('2026-03-05', 100, 10),
        act({ type: 'SPLIT', date: '2026-03-15', amount: 2 }),
        sell('2026-03-20', 100, 5),
      ],
      '2026-03-10',
    );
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
      annotations: [
        divAnn('d1', {
          frankedAud: 13066,
          unfrankedAud: 0,
          frankingCreditAud: 5600,
          exDate: '2026-03-20',
        }),
      ],
      assetDefaults: share,
      settings: settings(),
      asOf: '2026-11-30',
    });
    expect(year(r).labels.find((l) => l.label === '11T')!.amountAud).toBe(13066);
    expect(year(r).labels.find((l) => l.label === '11U')).toMatchObject({
      amountAud: 0,
      status: 'confirmed',
    });
  });

  it('Example 7, Jessica: 10,000 held 12 months, 4,000 bought 10 days before ex and sold 20 days after; no credit on the 4,000', () => {
    const r = holdingPeriodTest({
      activities: [
        buy('2025-03-01', 10000, 1),
        buy('2026-02-28', 4000, 1),
        sell('2026-03-30', 4000, 1),
      ],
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
  const label11U = (r: ReturnType<typeof computeTax>) =>
    r.years.find((y) => y.fy === 2026)!.labels.find((l) => l.label === '11U')!;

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
      annotations: [
        divAnn('d1', {
          frankedAud: 700,
          unfrankedAud: 0,
          frankingCreditAud: 300,
          exDate: '2026-03-10',
          relatedPayment: 'made',
        }),
      ],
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

describe('45-day rule messages (s 207-145)', () => {
  const share = [{ assetId: 'VAS', structure: 'ordinary_share' as const }];

  it('a dividend with no holding in Wealthfolio says so, not that the ex-dividend date is missing', () => {
    const d = act({
      type: 'DIVIDEND',
      date: '2026-03-25',
      amount: 14000,
      id: 'd1',
      assetId: null,
      symbol: null,
    });
    const r = computeTax({
      activities: [d],
      annotations: [
        divAnn('d1', {
          frankedAud: 14000,
          unfrankedAud: 0,
          frankingCreditAud: 6000,
          exDate: '2026-03-10',
        }),
      ],
      assetDefaults: share,
      settings: settings(),
      asOf: '2026-11-30',
    });
    expect(
      r.issues.some((i) => i.code === 'dividend_without_holding' && i.activityId === 'd1'),
    ).toBe(true);
    expect(r.issues.some((i) => i.code === 'ex_date_missing')).toBe(false);
  });

  it('a part pass names the units without floating-point noise', () => {
    // A 1:3 split after the ex-date, then 100 of the 300 units sold (LIFO): 33.33... of the
    // original 100 fail.
    const d = act({ type: 'DIVIDEND', date: '2026-03-25', amount: 14000, id: 'd1' });
    const r = computeTax({
      activities: [
        buy('2026-03-05', 100, 10),
        act({ type: 'SPLIT', date: '2026-03-15', amount: 3 }),
        sell('2026-03-20', 100, 4),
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
      assetDefaults: share,
      settings: settings(),
      asOf: '2026-11-30',
    });
    const note = r.years.find((y) => y.fy === 2026)!.income[0]!.creditNote!;
    expect(note).toMatch(/^Only 66\.666667 of 100 units/);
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
      settings: settings({
        taxpayers: [{ id: 'me', name: 'Fund', entity: 'super_member_direct' }],
      }),
      asOf: '2026-11-30',
    });
    expect(r.years.find((y) => y.fy === 2026)!.labels.find((l) => l.label === '11U')!.status).toBe(
      'needs_review',
    );
    expect(r.issues.some((i) => i.code === 'ex_date_missing' && i.activityId === 'd1')).toBe(true);
  });

  it('a credit relying on the exemption is Estimated while another dividend’s credit is wrongly 0', () => {
    const dividends = [
      act({ type: 'DIVIDEND', date: '2026-03-01', amount: 700, id: 'd1' }),
      act({ type: 'DIVIDEND', date: '2026-04-01', amount: 14000, id: 'd2' }),
    ];
    const statusWith = (d2Credit: number | undefined) =>
      computeTax({
        activities: [buy('2025-01-10', 100, 10), ...dividends],
        annotations: [
          divAnn('d1', { frankedAud: 700, unfrankedAud: 0, frankingCreditAud: 300 }),
          divAnn('d2', {
            frankedAud: d2Credit == null ? 0 : 14000,
            unfrankedAud: d2Credit == null ? 14000 : 0,
            frankingCreditAud: d2Credit,
          }),
        ],
        assetDefaults: share,
        settings: settings(),
        asOf: '2026-11-30',
      })
        .years.find((y) => y.fy === 2026)!
        .income.find((i) => i.activityId === 'd1')!.creditStatus;
    expect(statusWith(undefined)).toBe('confirmed');
    // $14,000 franked carries $6,000, which would be over the limit.
    expect(statusWith(0)).toBe('estimated');
  });

  it('a credit relying on the exemption is Estimated while a statement in the $5,000 total is in review', () => {
    const d = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 7000, id: 'd1' });
    const pay = act({
      type: 'DIVIDEND',
      date: '2026-01-16',
      amount: 50,
      assetId: 'ETF',
      symbol: 'ETF',
    });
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
      annotations: [
        divAnn('d1', { frankedAud: 7000, unfrankedAud: 0, frankingCreditAud: 3000 }),
        st,
      ],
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
      annotations: [
        op,
        divAnn('d1', {
          frankedAud: 14000,
          unfrankedAud: 0,
          frankingCreditAud: 6000,
          exDate: '2026-03-10',
        }),
      ],
      assetDefaults: share,
      settings: settings(),
      asOf: '2026-11-30',
    });
    expect(r.years.find((y) => y.fy === 2026)!.labels.find((l) => l.label === '11U')).toMatchObject(
      { amountAud: 6000, status: 'estimated' },
    );
  });
});
