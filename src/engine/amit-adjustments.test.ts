// AMIT cost base net amount (ITAA 1997 s 104-107B): checks, matching to Wealthfolio
// adjustments, and sales before the adjustment. Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { exDateForRecordDate, previewSale } from './parcels';
import { defaultSettings, setMatchingDefault, updateTaxpayer } from './settings';
import { amitDraftsNeeded, amitPosted, checkStatement } from './statements';
import { act, buy, divAnn, sell } from './test-helpers';
import type { AssetDefaults, DistributionAnnotation, OpeningParcel, TaxActivity } from './types';

const etf: AssetDefaults = { assetId: 'VAS', structure: 'etf_amit' };
// A minimal synthetic annual tax statement.
const amma = (payments: TaxActivity[], extra: Partial<DistributionAnnotation> = {}): DistributionAnnotation => ({
  kind: 'distribution',
  accountId: 'acc1',
  assetId: 'VAS',
  fy: 2026,
  status: 'confirmed',
  updatedAt: '',
  labels: { '13U': 10 },
  capitalGains: { discountedShownAs: 'grossed_up' },
  cash: {},
  amit: {},
  payments: payments.map((p) => ({ activityId: p.id, fingerprint: activityFingerprint(p) })),
  ...extra,
});

describe('AMIT cost base net amount is one figure (ITAA 1997 s 104-107B)', () => {
  it('an excess and a shortfall together fail a check and draft nothing', () => {
    const s = amma([], { fy: 2026, amit: { excess: 5, shortfall: 10 } });
    expect(checkStatement(s, []).find((c) => c.id === 'amit_one_side')?.ok).toBe(false);
    expect(amitDraftsNeeded(s, { excess: false, shortfall: false }, { excess: false, shortfall: false }, '2026-06-30', 'AUD', 'FY 2025/26')).toEqual([]);
  });
});

describe('a Wealthfolio adjustment counts for one statement only (s 104-107B; design spec, "AMMA statements")', () => {
  const adj = (date: string, amount: number, extra = {}) =>
    act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date, amount, ...extra });

  it('the FY2026 adjustment does not also satisfy an FY2025 statement with the same amount', () => {
    const activities = [adj('2026-06-30', 41.2)];
    const claimed = new Set<string>();
    const fy25 = amitPosted(amma([], { fy: 2025, amit: { shortfall: 41.2 } }), activities, { start: '2024-07-01', end: '2025-06-30' }, claimed);
    const fy26 = amitPosted(amma([], { fy: 2026, amit: { shortfall: 41.2 } }), activities, { start: '2025-07-01', end: '2026-06-30' }, claimed);
    expect(fy25.shortfall).toBe(false);
    expect(fy26.shortfall).toBe(true);
  });

  it('one adjustment dated in both windows is claimed by the earlier statement only', () => {
    const activities = [adj('2025-09-01', 41.2)];
    const claimed = new Set<string>();
    expect(amitPosted(amma([], { fy: 2025, amit: { shortfall: 41.2 } }), activities, { start: '2024-07-01', end: '2025-06-30' }, claimed).shortfall).toBe(true);
    expect(amitPosted(amma([], { fy: 2026, amit: { shortfall: 41.2 } }), activities, { start: '2025-07-01', end: '2026-06-30' }, claimed).shortfall).toBe(false);
  });

  it('a cash return-of-capital DIVIDEND is not an AMIT adjustment', () => {
    const roc = act({ type: 'DIVIDEND', subtype: 'RETURN_OF_CAPITAL', date: '2026-06-30', amount: 7 });
    expect(amitPosted(amma([], { fy: 2026, amit: { excess: 7 } }), [roc], { start: '2025-07-01', end: '2026-06-30' }).excess).toBe(false);
  });
});

describe('sale before its AMIT cost base change is dated (s 104-107A(4), s 104-107B)', () => {
  const pay = act({ type: 'DIVIDEND', date: '2026-01-16', amount: 10 });
  const activities = [
    buy('2024-01-10', 100, 10),
    pay,
    sell('2026-07-15', 100, 12),
    act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2026-08-01', amount: 10 }),
  ];

  it('on a trust holding the sold units take their share before the sale, whatever date the change carries', () => {
    const r = computeTax({ activities, annotations: [amma([pay], { amit: { shortfall: 10 } })], assetDefaults: [etf] });
    const d = r.years.find((y) => y.fy === 2027)!.disposals[0]!;
    expect(d.costBase).toBeCloseTo(1010, 6);
    expect(d.notes.join(' ')).not.toMatch(/Sold before the AMIT cost base change/);
    // No record date on the payment, and units changed (the sale is within the year's
    // record-date window), so the share isn't known for sure: Needs review.
    expect(d.status).toBe('needs_review');
  });

  it('is flagged when the change is not spread by record dates (holding type not set)', () => {
    const r = computeTax({ activities, annotations: [amma([pay], { amit: { shortfall: 10 } })], assetDefaults: [] });
    const d = r.years.find((y) => y.fy === 2027)!.disposals[0]!;
    expect(d.status).toBe('needs_review');
    expect(d.notes.join(' ')).toMatch(/Sold before the AMIT cost base change/);
  });
});

describe('AMIT cost base change spread by record dates (s 104-107A, s 104-107B; design spec, "AMIT apportionment across parcels")', () => {
  // Two parcels of 100 units. The first is sold in February, after two of the year's four
  // record dates. Record-date ex-dates (one business day before): 30 Sep, 1 Jan, 31 Mar, 30 Jun.
  // Units on the register: 100, 200, 100, 100 → 500 in all. The first parcel held 100 + 100 = 200
  // of them, so it takes 200/500 of the $30 shortfall ($12) before its sale; the second 300/500 ($18).
  const recordDates = ['2025-10-01', '2026-01-02', '2026-04-01', '2026-07-01'];
  const pays = recordDates.map((r, i) => act({ type: 'DIVIDEND', date: ['2025-10-15', '2026-01-16', '2026-04-16', '2026-07-16'][i]!, amount: 5 }));
  const activities = (adjDate = '2026-06-30') => [
    buy('2025-07-01', 100, 10),
    buy('2025-12-01', 100, 10),
    sell('2026-02-16', 100, 12),
    ...pays,
    act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: adjDate, amount: 30 }),
  ];
  const withRecordDates = (dates: (string | undefined)[]) =>
    pays.map((p, i) => divAnn(p.id, { ...(dates[i] && { recordDate: dates[i] }) }));

  it('a parcel sold during the year takes its share before the sale; the rest goes to the parcel held at year end', () => {
    const r = computeTax({
      activities: activities(),
      annotations: [amma(pays, { amit: { shortfall: 30 } }), ...withRecordDates(recordDates)],
      assetDefaults: [etf],
    });
    const sale = r.years.find((y) => y.fy === 2026)!.disposals[0]!;
    expect(sale.costBase).toBeCloseTo(1012, 6);
    expect(sale.gainOrLoss).toBeCloseTo(1200 - 1012, 6);
    const open = r.parcels.find((p) => p.units > 0)!;
    expect(open.costBase).toBeCloseTo(1018, 6);
    expect(open.adjustments[0]!.status).toBe('confirmed');
    expect(r.issues.some((i) => i.code === 'amit_apportionment_estimated')).toBe(false);
  });

  it('a June-quarter record date in July is counted before the share is applied', () => {
    // Same figures: the 1 July record date (ex-date 30 June) is after the 30 June adjustment's own date.
    const r = computeTax({
      activities: activities(),
      annotations: [amma(pays, { amit: { shortfall: 30 } }), ...withRecordDates(recordDates)],
      assetDefaults: [etf],
    });
    const total = r.parcels.reduce((t, p) => t + p.adjustments.reduce((s, a) => s + a.amountAud, 0), 0);
    // $18 on the open parcel's adjustments; the sold parcel's $12 went into its sale.
    expect(total).toBeCloseTo(18, 6);
  });

  it('units changed during the year and a record date missing: Needs review, never a guess, with an item for that payment', () => {
    const r = computeTax({
      activities: activities(),
      annotations: [amma(pays, { amit: { shortfall: 30 } }), ...withRecordDates([recordDates[0], undefined, recordDates[2], recordDates[3]])],
      assetDefaults: [etf],
    });
    const sale = r.years.find((y) => y.fy === 2026)!.disposals[0]!;
    expect(sale.status).toBe('needs_review');
    expect(r.issues.some((i) => i.code === 'amit_record_dates_missing' && i.activityId === sale.activityId)).toBe(true);
    expect(r.parcels.find((p) => p.units > 0)!.adjustments[0]!.status).toBe('needs_review');
    // The item points at the payment missing its record date, so Fix opens it.
    expect(r.issues.filter((i) => i.code === 'record_date_missing').map((i) => i.activityId)).toEqual([pays[1]!.id]);
  });

  it('units unchanged all year: no record dates needed, since units at 30 June give the same split, and it is Confirmed', () => {
    const r = computeTax({
      activities: [buy('2025-01-10', 100, 10), ...pays, act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2026-06-30', amount: 30 })],
      annotations: [amma(pays, { amit: { shortfall: 30 } }), ...withRecordDates([undefined, undefined, undefined, undefined])],
      assetDefaults: [etf],
    });
    const open = r.parcels.find((p) => p.units > 0)!;
    expect(open.costBase).toBeCloseTo(1030, 6);
    expect(open.adjustments[0]!.status).toBe('confirmed');
    expect(r.issues.some((i) => i.code === 'record_date_missing' || i.code === 'amit_record_dates_missing')).toBe(false);
  });

  it('a DRP allotment during the year counts as units changing, so record dates are needed', () => {
    const r = computeTax({
      activities: [
        buy('2025-01-10', 100, 10),
        act({ type: 'DIVIDEND', subtype: 'DRIP', date: '2026-01-16', quantity: 1, unitPrice: 5, amount: 5 }),
        ...pays,
        act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2026-06-30', amount: 30 }),
      ],
      annotations: [amma(pays, { amit: { shortfall: 30 } }), ...withRecordDates([undefined, undefined, undefined, undefined])],
      assetDefaults: [etf],
    });
    expect(r.parcels.find((p) => p.units > 0)!.adjustments[0]!.status).toBe('needs_review');
    // The four distributions and the reinvested one, which is a distribution of the year too.
    expect(r.issues.filter((i) => i.code === 'record_date_missing')).toHaveLength(5);
  });

  it('a sale during the statement year is Needs review while its AMIT change is not posted', () => {
    const r = computeTax({
      activities: activities().filter((a) => a.type !== 'ADJUSTMENT'),
      annotations: [amma(pays, { amit: { shortfall: 30 } }), ...withRecordDates(recordDates)],
      assetDefaults: [etf],
    });
    const sale = r.years.find((y) => y.fy === 2026)!.disposals[0]!;
    expect(sale.status).toBe('needs_review');
    expect(sale.notes.join(' ')).toMatch(/not posted in Wealthfolio/);
  });
});

describe('AMIT weighting follows the units (s 104-107A; design spec, "AMIT apportionment across parcels")', () => {
  const recordDates = ['2025-10-01', '2026-01-02', '2026-04-01', '2026-07-01'];
  const payDates = ['2025-10-15', '2026-01-16', '2026-04-16', '2026-07-16'];
  const mkPays = () => recordDates.map((_, i) => act({ type: 'DIVIDEND', date: payDates[i]!, amount: 5 }));
  const anns = (pays: ReturnType<typeof act>[]) => pays.map((p, i) => divAnn(p.id, { recordDate: recordDates[i] }));

  it('units moved to another account mid-year keep the share they earned; the whole change is applied', () => {
    // 100 units; 50 move to acc2 in February. Units on acc1's register: 100, 100, 50, 50 (300).
    // The moved half earned 50 + 50 = 100 of that: $10 of the $30; the rest $20.
    const pays = mkPays();
    const r = computeTax({
      activities: [
        buy('2025-07-01', 100, 10),
        act({ type: 'TRANSFER_OUT', date: '2026-02-16', quantity: 50, accountId: 'acc1' }),
        act({ type: 'TRANSFER_IN', date: '2026-02-16', quantity: 50, accountId: 'acc2' }),
        ...pays,
        act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2026-06-30', amount: 30 }),
      ],
      annotations: [amma(pays, { amit: { shortfall: 30 } }), ...anns(pays)],
      assetDefaults: [etf],
    });
    const applied = r.parcels.flatMap((p) => p.adjustments).reduce((t, a) => t + a.amountAud, 0);
    expect(applied).toBeCloseTo(30, 6);
    expect(r.parcels.find((p) => p.accountId === 'acc2' && p.units > 0)!.costBase).toBeCloseTo(510, 6);
    expect(r.parcels.find((p) => p.accountId === 'acc1' && p.units > 0)!.costBase).toBeCloseTo(520, 6);
  });

  it('an AMIT excess share above the sold units’ cost base is a capital gain (CGT event E10, s 104-107E)', () => {
    // 10 units costing $10, sold in February: the only units at the first two record dates,
    // so they take the whole $100 excess: $90 more than their cost base.
    const pays = mkPays();
    const r = computeTax({
      activities: [
        buy('2025-07-01', 10, 1),
        sell('2026-02-16', 10, 2),
        ...pays,
        act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2026-06-30', amount: 100 }),
      ],
      annotations: [amma(pays, { amit: { excess: 100 } }), ...anns(pays)],
      assetDefaults: [etf],
    });
    const year = r.years.find((y) => y.fy === 2026)!;
    const e10 = year.disposals.find((d) => d.kind === 'capital_return_excess')!;
    expect(e10.gainOrLoss).toBeCloseTo(90, 6);
    expect(year.disposals.find((d) => d.kind === 'sale')!.costBase).toBe(0);
  });

  it('a change not matched to a statement, dated in the months after a year end, is taken as that year’s, Estimated', () => {
    const pays = mkPays();
    const r = computeTax({
      activities: [
        buy('2025-07-01', 100, 10),
        ...pays,
        act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2026-09-10', amount: 20 }),
        sell('2026-11-01', 100, 12),
      ],
      annotations: anns(pays),
      assetDefaults: [etf],
    });
    const sale = r.years.find((y) => y.fy === 2027)!.disposals.find((d) => d.kind === 'sale')!;
    expect(sale.costBase).toBeCloseTo(980, 6);
    expect(sale.status).toBe('estimated');
    expect(r.issues.some((i) => i.code === 'amit_adjustment_unmatched')).toBe(true);
    expect(r.issues.some((i) => i.code === 'amit_record_dates_missing')).toBe(false);
  });
});

describe('AMIT shares on units that leave or arrive (s 104-107A; design spec, "AMIT apportionment across parcels")', () => {
  const recordDates = ['2025-10-01', '2026-01-02', '2026-04-01', '2026-07-01'];
  const payDates = ['2025-10-15', '2026-01-16', '2026-04-16', '2026-07-16'];
  const mkPays = () => recordDates.map((_, i) => act({ type: 'DIVIDEND', date: payDates[i]!, amount: 5 }));
  const anns = (pays: ReturnType<typeof act>[]) => pays.map((p, i) => divAnn(p.id, { recordDate: recordDates[i] }));

  it('units leaving with no matching transfer in: their share is not applied, and the change is Needs review', () => {
    // 100 units, 40 leave in February with no transfer in. On the register: 100, 100, 60, 60 (320).
    // The 40 earned 80 of it: $250 of the $1,000; the 60 still held get $750.
    const pays = mkPays();
    const r = computeTax({
      activities: [
        buy('2025-07-01', 100, 10),
        act({ type: 'TRANSFER_OUT', date: '2026-02-16', quantity: 40, accountId: 'acc1' }),
        ...pays,
        act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2026-06-30', amount: 1000 }),
      ],
      annotations: [amma(pays, { amit: { shortfall: 1000 } }), ...anns(pays)],
      assetDefaults: [etf],
    });
    const open = r.parcels.find((p) => p.units > 0)!;
    expect(open.costBase).toBeCloseTo(600 + 750, 6);
    expect(open.adjustments[0]!.status).toBe('needs_review');
    const issue = r.issues.find((i) => i.code === 'amit_share_unapplied')!;
    expect(issue.message).toMatch(/about \$250\.00/);
  });

  it('units moving across the year end take their share when they arrive', () => {
    // All 100 units leave acc1 on 29 June and arrive in acc2 on 2 July, after the change is
    // applied. On acc1's register: 100, 100, 100, 0: they earned all of it.
    const pays = mkPays();
    const r = computeTax({
      activities: [
        buy('2025-07-01', 100, 10),
        act({ type: 'TRANSFER_OUT', date: '2026-06-29', quantity: 100, accountId: 'acc1' }),
        act({ type: 'TRANSFER_IN', date: '2026-07-02', quantity: 100, accountId: 'acc2' }),
        ...pays,
        act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2026-06-30', amount: 30 }),
      ],
      annotations: [amma(pays, { amit: { shortfall: 30 } }), ...anns(pays)],
      assetDefaults: [etf],
    });
    expect(r.parcels.find((p) => p.accountId === 'acc2' && p.units > 0)!.costBase).toBeCloseTo(1030, 6);
    expect(r.issues.some((i) => i.code === 'amit_share_unapplied')).toBe(false);
  });
});

describe('ex-date for a record date: one business day before, under ASX T+2 settlement', () => {
  it('skips weekends', () => {
    expect(exDateForRecordDate('2026-01-05')).toEqual({ date: '2026-01-02', certain: true });
  });
  it('skips Good Friday and Easter Monday', () => {
    // Easter Sunday 2026 is 5 April.
    expect(exDateForRecordDate('2026-04-07')).toEqual({ date: '2026-04-02', certain: true });
  });
  it('skips the King’s Birthday (second Monday in June)', () => {
    expect(exDateForRecordDate('2026-06-09')).toEqual({ date: '2026-06-05', certain: true });
  });
  it('a possible substitute holiday makes it an estimate', () => {
    // Christmas 2022 was a Sunday: 26 Dec (Boxing Day) and 27 Dec (substitute) were closed.
    expect(exDateForRecordDate('2022-12-28')).toEqual({ date: '2022-12-23', certain: false });
  });
});

describe('AMIT weighting with an estimated ex-date (CLAUDE.md: never present an estimate as confirmed)', () => {
  const recordDates = ['2022-10-03', '2022-12-28', '2023-04-03', '2023-07-03'];
  const payDates = ['2022-10-17', '2023-01-16', '2023-04-17', '2023-07-17'];
  // A buy just before the 28 December record date: which day was the ex-date now matters.
  const run = (exDateOnSecond?: string, tradeNear = true) => {
    const pays = recordDates.map((_, i) => act({ type: 'DIVIDEND', date: payDates[i]!, amount: 5 }));
    return computeTax({
      activities: [
        buy('2022-07-01', 100, 10),
        ...(tradeNear ? [buy('2022-12-22', 10, 10)] : []),
        ...pays,
        act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2023-06-30', amount: 30 }),
      ],
      annotations: [
        amma(pays, { fy: 2023, amit: { shortfall: 30 } }),
        ...pays.map((p, i) => divAnn(p.id, { recordDate: recordDates[i], ...(i === 1 && exDateOnSecond && { exDate: exDateOnSecond }) })),
      ],
      assetDefaults: [etf],
    });
  };

  it('a trade in the days before a record date: the worked-out ex-date is Estimated, with a Needs data item', () => {
    const r = run();
    expect(r.parcels[0]!.adjustments[0]!.status).toBe('estimated');
    expect(r.issues.some((i) => i.code === 'amit_ex_date_estimated')).toBe(true);
  });

  it('no trade near the record date: the exact ex-date can’t matter, so it is Confirmed even next to a holiday', () => {
    const r = run(undefined, false);
    expect(r.parcels[0]!.adjustments[0]!.status).toBe('confirmed');
    expect(r.issues.some((i) => i.code === 'amit_ex_date_estimated')).toBe(false);
  });

  it('an exchange closure no calendar rule knows (22 September 2022) is covered: a trade near it makes the ex-date Estimated', () => {
    const pays = [act({ type: 'DIVIDEND', date: '2022-10-10', amount: 5 })];
    const r = computeTax({
      activities: [
        buy('2022-07-01', 100, 10),
        buy('2022-09-21', 10, 10),
        ...pays,
        act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2023-06-30', amount: 30 }),
      ],
      annotations: [amma(pays, { fy: 2023, amit: { shortfall: 30 } }), divAnn(pays[0]!.id, { recordDate: '2022-09-23' })],
      assetDefaults: [etf],
    });
    expect(r.issues.some((i) => i.code === 'amit_ex_date_estimated')).toBe(true);
  });

  it('a split in the days before a record date makes the worked-out ex-date Estimated (units are counted as they stood that day)', () => {
    // 22 September 2022 was an unscheduled closure: the ex-date worked out for a 23 September
    // record date (22 September) may really be 21 September, the day of the split.
    const pays = [act({ type: 'DIVIDEND', date: '2022-10-10', amount: 5 })];
    const r = computeTax({
      activities: [
        buy('2022-07-01', 100, 10),
        act({ type: 'SPLIT', date: '2022-09-21', amount: 2 }),
        ...pays,
        act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2023-06-30', amount: 30 }),
      ],
      annotations: [amma(pays, { fy: 2023, amit: { shortfall: 30 } }), divAnn(pays[0]!.id, { recordDate: '2022-09-23' })],
      assetDefaults: [etf],
    });
    expect(r.issues.some((i) => i.code === 'amit_ex_date_estimated')).toBe(true);
  });

  it('the ex-date entered from the payment advice confirms it', () => {
    const r = run('2022-12-23');
    expect(r.parcels[0]!.adjustments[0]!.status).toBe('confirmed');
    expect(r.issues.some((i) => i.code === 'amit_ex_date_estimated')).toBe(false);
  });
});

describe('AMIT weighting from saved details whose activity changed (CLAUDE.md: fingerprints)', () => {
  const recordDates = ['2025-10-01', '2026-01-02', '2026-04-01', '2026-07-01'];
  const payDates = ['2025-10-15', '2026-01-16', '2026-04-16', '2026-07-16'];
  const run = (staleFirst: boolean) => {
    const pays = recordDates.map((_, i) => act({ type: 'DIVIDEND', date: payDates[i]!, amount: 5 }));
    return computeTax({
      activities: [buy('2025-07-01', 100, 10), ...pays, act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2026-06-30', amount: 30 })],
      annotations: [
        amma(pays, { amit: { shortfall: 30 } }),
        ...pays.map((p, i) => divAnn(p.id, { recordDate: recordDates[i], fingerprint: staleFirst && i === 0 ? 'changed' : activityFingerprint(p) })),
      ],
      assetDefaults: [etf],
      fingerprint: activityFingerprint,
    });
  };

  it('a record date from stale details makes the change Needs review', () => {
    expect(run(true).parcels[0]!.adjustments[0]!.status).toBe('needs_review');
  });

  it('with every detail current it is Confirmed', () => {
    expect(run(false).parcels[0]!.adjustments[0]!.status).toBe('confirmed');
  });
});

describe('AMIT weighting edge cases (s 104-107A, s 104-107B, s 104-107E)', () => {
  it('two distributions sharing an ex-date each count', () => {
    // A: 100 units all year. B: 100 bought in May. Record dates: one in April, two sharing a
    // June ex-date. Units on the register: 100, 200, 200 (500). A held 300, B 200: $30 and $20.
    const pays = [
      act({ type: 'DIVIDEND', date: '2026-04-16', amount: 5 }),
      act({ type: 'DIVIDEND', date: '2026-07-10', amount: 5 }),
      act({ type: 'DIVIDEND', date: '2026-07-12', amount: 5 }),
    ];
    const recordDates = ['2026-04-01', '2026-06-26', '2026-06-26'];
    const r = computeTax({
      activities: [
        buy('2025-07-01', 100, 10),
        buy('2026-05-01', 100, 10),
        ...pays,
        act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2026-06-30', amount: 50 }),
      ],
      annotations: [amma(pays, { amit: { shortfall: 50 } }), ...pays.map((p, i) => divAnn(p.id, { recordDate: recordDates[i] }))],
      assetDefaults: [etf],
    });
    const byAcquired = Object.fromEntries(r.parcels.map((p) => [p.acquired, p.costBase]));
    expect(byAcquired['2025-07-01']).toBeCloseTo(1030, 6);
    expect(byAcquired['2026-05-01']).toBeCloseTo(1020, 6);
  });

  it('an AMIT excess over the cost base is a gain at the end of the fund year, even when posted later (s 104-107B(4))', () => {
    // $10 parcel held all year; a $100 excess posted in August: a $90 E10 gain in FY 2025/26.
    const pays = [act({ type: 'DIVIDEND', date: '2026-01-16', amount: 5 })];
    const r = computeTax({
      activities: [buy('2024-07-01', 10, 1), ...pays, act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2026-08-15', amount: 100 })],
      annotations: [amma(pays, { amit: { excess: 100 } })],
      assetDefaults: [etf],
    });
    const e10 = r.years.find((y) => y.fy === 2026)!.disposals.find((d) => d.kind === 'capital_return_excess')!;
    expect(e10).toMatchObject({ disposed: '2026-06-30' });
    expect(e10.gainOrLoss).toBeCloseTo(90, 6);
    expect(r.years.find((y) => y.fy === 2027)?.disposals.some((d) => d.kind === 'capital_return_excess') ?? false).toBe(false);
  });

  it('an E10 gain made at a sale says the parcels were chosen the same way as the sale’s own lines (s 104-107E)', () => {
    // $10 parcel, $100 excess for FY2025 pending when it is sold; the portfolio default is last in, first out.
    const p25 = [act({ type: 'DIVIDEND', date: '2025-01-16', amount: 5 })];
    const r = computeTax({
      activities: [
        buy('2024-07-01', 10, 1),
        ...p25,
        sell('2025-07-20', 10, 12),
        act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2025-10-01', amount: 100 }),
      ],
      annotations: [amma(p25, { fy: 2025, amit: { excess: 100 } }), divAnn(p25[0]!.id, { recordDate: '2025-01-02' })],
      assetDefaults: [etf],
      settings: setMatchingDefault(defaultSettings(['acc1']), 'default', 'lifo', '2000-01-01'),
    });
    const lines = r.years.flatMap((y) => y.disposals);
    const e10 = lines.find((d) => d.kind === 'capital_return_excess' && d.notes.some((n) => n.includes('units sold')))!;
    expect(e10.matching).toBe('LIFO');
    expect(lines.find((d) => d.kind === 'sale')!.matching).toBe('LIFO');
  });

  it('a gain-based method ranks parcels with the AMIT share applied just before the sale (s 104-107A(4))', () => {
    // A ($10) held on the record date takes all of a $30 shortfall still pending at the sale;
    // B ($20) was bought after it. Sold at $50 on minimise gain: A's gain is $10 at the sale, B's $30.
    const p25 = [act({ type: 'DIVIDEND', date: '2025-01-16', amount: 5 })];
    const r = computeTax({
      activities: [
        buy('2024-07-01', 1, 10, { id: 'A' }),
        ...p25,
        buy('2025-02-01', 1, 20, { id: 'B' }),
        sell('2025-07-20', 1, 50),
        act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2025-10-01', amount: 30 }),
      ],
      annotations: [amma(p25, { fy: 2025, amit: { shortfall: 30 } }), divAnn(p25[0]!.id, { recordDate: '2025-01-02' })],
      assetDefaults: [etf],
      settings: setMatchingDefault(defaultSettings(['acc1']), 'default', 'minimise_gain', '2000-01-01'),
    });
    const line = r.years.flatMap((y) => y.disposals).find((d) => d.kind === 'sale')!;
    expect(line.parcelId).toBe('p_A');
    expect(line.gainOrLoss).toBeCloseTo(10, 6);
    // The sale's pool shows the cost base the sale uses, so the parcel picker ranks the same way.
    const pool = Object.values(r.salePools)[0]!;
    expect(pool.parcels.find((p) => p.id === 'p_A')!.costBase).toBeCloseTo(40, 6);
  });

  it('ranking counts an E10 gain at its own date: the cost base stops at nil and the excess is discounted on its own test (s 104-107E)', () => {
    // A: 10 units at $1, bought 2024-08-01, takes all of a $100 excess still pending at the sale:
    // $9 a unit E10 at 30 June 2025, when A is under 12 months, so not discounted. B: 10 at $0.50,
    // bought after the record date. Sold at $12 on 20 August 2025 (A eligible, B not), Minimise CGT.
    // A: $12 discounted to $6, plus $9 E10 = $15 a unit. B: $11.50. So B. (Treating A's whole $21
    // as discounted at the sale would give $10.50 and pick A.)
    const p25 = [act({ type: 'DIVIDEND', date: '2025-01-16', amount: 5 })];
    const r = computeTax({
      activities: [
        buy('2024-08-01', 10, 1, { id: 'A' }),
        ...p25,
        buy('2025-02-01', 10, 0.5, { id: 'B' }),
        sell('2025-08-20', 10, 12),
        act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2025-10-01', amount: 100 }),
      ],
      annotations: [amma(p25, { fy: 2025, amit: { excess: 100 } }), divAnn(p25[0]!.id, { recordDate: '2025-01-02' })],
      assetDefaults: [etf],
      settings: setMatchingDefault(defaultSettings(['acc1']), 'default', 'minimise_cgt', '2000-01-01'),
    });
    expect(r.years.flatMap((y) => y.disposals).find((d) => d.kind === 'sale')!.parcelId).toBe('p_B');
    // The picker's pool shows A's cost base at nil, not below it, and its E10 gain apart.
    const pool = Object.values(r.salePools)[0]!;
    expect(pool.parcels.find((p) => p.id === 'p_A')!.costBase).toBe(0);
    expect(pool.excess['p_A']!.perUnit).toBeCloseTo(9, 6);
    expect(pool.excess['p_A']!.taxablePerUnit).toBeCloseTo(9, 6);
  });

  it('a sale from 1 July 2027 still ranks an E10 gain dated before then with the discount it gets (s 104-107E, s 115-100)', () => {
    // A $400 excess for FY 2026-27, still pending at a sale on 1 August 2027, is $20 a unit on
    // each parcel held on the record date. A (10 at $10, held for years): $10 a unit E10 at
    // 30 June 2027, discounted to $5. C (10 at $13, bought December 2026): $7, not discounted.
    // The sale itself has no discount (new rules). Minimise CGT: A ($30 + $5) before C ($30 + $7).
    // With the sale's rate of 0 for A's E10 too, A would count $40 and C would be taken.
    const pays = [act({ type: 'DIVIDEND', date: '2027-01-16', amount: 5 })];
    const r = computeTax({
      activities: [
        buy('2020-01-10', 10, 10, { id: 'A' }),
        buy('2026-12-01', 10, 13, { id: 'C' }),
        ...pays,
        sell('2027-08-01', 10, 30),
        act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2027-10-01', amount: 400 }),
      ],
      annotations: [amma(pays, { fy: 2027, amit: { excess: 400 } }), divAnn(pays[0]!.id, { recordDate: '2027-01-02' })],
      assetDefaults: [etf],
      settings: setMatchingDefault(defaultSettings(['acc1']), 'default', 'minimise_cgt', '2000-01-01'),
    });
    const pool = Object.values(r.salePools)[0]!;
    expect(pool.excess['p_A']!.taxablePerUnit).toBeCloseTo(5, 6);
    expect(pool.excess['p_C']!.taxablePerUnit).toBeCloseTo(7, 6);
    expect(r.years.flatMap((y) => y.disposals).find((d) => d.kind === 'sale')!.parcelId).toBe('p_A');
  });

  it('an E10 gain is discounted at the rate the taxpayer had on its date, even if the entity changed before the sale (s 115-100)', () => {
    // As above, but the individual becomes a company on 15 July 2027, between A's E10 at 30 June
    // and the sale on 1 August. A's E10 keeps the individual's 50%: $5 a unit, so A is still first.
    const pays = [act({ type: 'DIVIDEND', date: '2027-01-16', amount: 5 })];
    const settings = updateTaxpayer(setMatchingDefault(defaultSettings(['acc1']), 'default', 'minimise_cgt', '2000-01-01'), 'default', { entity: 'company' }, '2027-07-15');
    const r = computeTax({
      activities: [
        buy('2020-01-10', 10, 10, { id: 'A' }),
        buy('2026-12-01', 10, 13, { id: 'C' }),
        ...pays,
        sell('2027-08-01', 10, 30),
        act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2027-10-01', amount: 400 }),
      ],
      annotations: [amma(pays, { fy: 2027, amit: { excess: 400 } }), divAnn(pays[0]!.id, { recordDate: '2027-01-02' })],
      assetDefaults: [etf],
      settings,
    });
    expect(Object.values(r.salePools)[0]!.excess['p_A']!.taxablePerUnit).toBeCloseTo(5, 6);
    expect(r.years.flatMap((y) => y.disposals).find((d) => d.kind === 'sale')!.parcelId).toBe('p_A');
  });

  it('an E10 gain at the end of the fund year names no matching method: no parcels were matched', () => {
    const pays = [act({ type: 'DIVIDEND', date: '2026-01-16', amount: 5 })];
    const r = computeTax({
      activities: [buy('2024-07-01', 10, 1), ...pays, act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2026-08-15', amount: 100 })],
      annotations: [amma(pays, { amit: { excess: 100 } })],
      assetDefaults: [etf],
      settings: setMatchingDefault(defaultSettings(['acc1']), 'default', 'lifo', '2000-01-01'),
    });
    const e10 = r.years.flatMap((y) => y.disposals).find((d) => d.kind === 'capital_return_excess')!;
    expect(e10.matching).toBeNull();
  });

  it('a sale preview includes the E10 gain its parcels make just before it (s 104-107E)', () => {
    // $10 parcel with a $100 excess pending, sold for $120: a $90 E10 gain and a $120 sale gain.
    const p25 = [act({ type: 'DIVIDEND', date: '2025-01-16', amount: 5 })];
    const r = computeTax({
      activities: [
        buy('2024-07-01', 10, 1),
        ...p25,
        sell('2025-07-20', 10, 12, { id: 's1' }),
        act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2025-10-01', amount: 100 }),
      ],
      annotations: [amma(p25, { fy: 2025, amit: { excess: 100 } }), divAnn(p25[0]!.id, { recordDate: '2025-01-02' })],
      assetDefaults: [etf],
    });
    const preview = previewSale(r.parcelInput, 's1', null);
    expect(preview.disposals.map((d) => d.kind).sort()).toEqual(['capital_return_excess', 'sale']);
    expect(preview.disposals.reduce((t, d) => t + d.gainOrLoss, 0)).toBeCloseTo(210, 6);
  });

  it('two years’ shares pending at a sale are applied in turn: an excess first makes an E10 gain, then a shortfall raises the base', () => {
    // $10 parcel. FY2025: $100 excess, posted in October 2025. FY2026: $100 shortfall, with an
    // early-July record date. Sold 20 July 2025, after both record dates, before both postings.
    const p25 = [act({ type: 'DIVIDEND', date: '2025-01-16', amount: 5 })];
    const p26 = [act({ type: 'DIVIDEND', date: '2025-07-16', amount: 5 })];
    const r = computeTax({
      activities: [
        buy('2024-07-01', 10, 1),
        ...p25,
        ...p26,
        sell('2025-07-20', 10, 12),
        act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2025-10-01', amount: 100 }),
        act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2026-06-30', amount: 100 }),
      ],
      annotations: [
        amma(p25, { fy: 2025, amit: { excess: 100 } }),
        amma(p26, { fy: 2026, amit: { shortfall: 100 } }),
        divAnn(p25[0]!.id, { recordDate: '2025-01-02' }),
        divAnn(p26[0]!.id, { recordDate: '2025-07-08' }),
      ],
      assetDefaults: [etf],
    });
    const e10 = r.years.find((y) => y.fy === 2025)!.disposals.find((d) => d.kind === 'capital_return_excess')!;
    expect(e10.gainOrLoss).toBeCloseTo(90, 6);
    expect(e10.disposed).toBe('2025-06-30');
    const sale = r.years.find((y) => y.fy === 2026)!.disposals.find((d) => d.kind === 'sale')!;
    expect(sale.costBase).toBeCloseTo(100, 6);
  });

  it('opening parcels that don’t match the transfer in: the split uses the parcels’ units, so the whole change is applied', () => {
    // Transfer in of 100 units, opening parcels for 50; another 50 bought. $150 shared by 100 units.
    const tin = act({ type: 'TRANSFER_IN', date: '2024-08-01', quantity: 100, id: 'tin' });
    const pays = [act({ type: 'DIVIDEND', date: '2026-01-16', amount: 5 })];
    const op: OpeningParcel = {
      kind: 'opening_parcel',
      activityId: 'tin',
      fingerprint: 'fp',
      parcelId: 'op_tin_1',
      acquired: '2020-01-01',
      units: 50,
      costBaseAud: 500,
      status: 'confirmed',
      updatedAt: '',
    };
    const r = computeTax({
      activities: [tin, buy('2024-09-01', 50, 10), ...pays, act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2026-06-30', amount: 150 })],
      annotations: [op, amma(pays, { amit: { shortfall: 150 } })],
      assetDefaults: [etf],
    });
    const applied = r.parcels.flatMap((p) => p.adjustments).reduce((t, a) => t + a.amountAud, 0);
    expect(applied).toBeCloseTo(150, 6);
  });

  it('units counted as moving on the day a paired transfer actually moves them (the earlier leg)', () => {
    // Transfer out dated 20 July, in dated 14 July: the units moved on 14 July, inside the
    // year's record-date window, so units weren't steady and record dates are needed.
    const pays = [act({ type: 'DIVIDEND', date: '2026-01-16', amount: 5 })];
    const r = computeTax({
      activities: [
        buy('2024-07-01', 100, 10),
        act({ type: 'TRANSFER_OUT', date: '2026-07-20', quantity: 100, accountId: 'acc1', sourceGroupId: 'g' }),
        act({ type: 'TRANSFER_IN', date: '2026-07-14', quantity: 100, accountId: 'acc2', sourceGroupId: 'g' }),
        ...pays,
        act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2026-06-30', amount: 30 }),
      ],
      annotations: [amma(pays, { amit: { shortfall: 30 } })],
      assetDefaults: [etf],
    });
    expect(r.issues.some((i) => i.code === 'record_date_missing')).toBe(true);
  });
});

describe('AMIT totals use the same units as the parcels (s 104-107A)', () => {
  it('opening parcels saved for a transfer later paired are ignored, as the parcels ignore them', () => {
    // Opening parcels for 90 units were saved while the 100-unit transfer in was unpaired;
    // once paired, the parcels hold the 100 units moved. The whole $30 is still shared out.
    const tin = act({ type: 'TRANSFER_IN', date: '2024-08-01', quantity: 100, accountId: 'acc2', id: 'tin' });
    const pays = [act({ type: 'DIVIDEND', date: '2026-01-16', amount: 5, accountId: 'acc2' })];
    const op: OpeningParcel = { kind: 'opening_parcel', activityId: 'tin', fingerprint: 'fp', parcelId: 'op_tin_1', acquired: '2020-01-01', units: 90, costBaseAud: 900, status: 'confirmed', updatedAt: '' };
    const r = computeTax({
      activities: [
        buy('2024-07-01', 100, 10, { accountId: 'acc1' }),
        act({ type: 'TRANSFER_OUT', date: '2024-08-01', quantity: 100, accountId: 'acc1' }),
        tin,
        ...pays,
        act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2026-06-30', amount: 30, accountId: 'acc2' }),
      ],
      annotations: [op, amma(pays, { accountId: 'acc2', amit: { shortfall: 30 } })],
      assetDefaults: [etf],
    });
    const applied = r.parcels.flatMap((p) => p.adjustments).reduce((t, a) => t + a.amountAud, 0);
    expect(applied).toBeCloseTo(30, 6);
  });
});
