// AMIT cost base change spread across parcels by the units held at each record date
// (ITAA 1997 s 104-107B). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { act, amma, buy, divAnn, etf, sell } from './test-helpers';

describe('AMIT cost base change spread by record dates (s 104-107B; design spec, "AMIT apportionment across parcels")', () => {
  // Two parcels of 100 units. The first is sold in February, after two of the year's four
  // record dates. Record-date ex-dates (one business day before): 30 Sep, 1 Jan, 31 Mar, 30 Jun.
  // Units on the register: 100, 200, 100, 100 → 500 in all. The first parcel held 100 + 100 = 200
  // of them, so it takes 200/500 of the $30 shortfall ($12) before its sale; the second 300/500 ($18).
  const recordDates = ['2025-10-01', '2026-01-02', '2026-04-01', '2026-07-01'];
  const pays = recordDates.map((r, i) =>
    act({
      type: 'DIVIDEND',
      date: ['2025-10-15', '2026-01-16', '2026-04-16', '2026-07-16'][i]!,
      amount: 5,
    }),
  );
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
    const total = r.parcels.reduce(
      (t, p) => t + p.adjustments.reduce((s, a) => s + a.amountAud, 0),
      0,
    );
    // $18 on the open parcel's adjustments; the sold parcel's $12 went into its sale.
    expect(total).toBeCloseTo(18, 6);
  });

  it('units changed during the year and a record date missing: Needs review, never a guess, with an item for that payment', () => {
    const r = computeTax({
      activities: activities(),
      annotations: [
        amma(pays, { amit: { shortfall: 30 } }),
        ...withRecordDates([recordDates[0], undefined, recordDates[2], recordDates[3]]),
      ],
      assetDefaults: [etf],
    });
    const sale = r.years.find((y) => y.fy === 2026)!.disposals[0]!;
    expect(sale.status).toBe('needs_review');
    expect(
      r.issues.some(
        (i) => i.code === 'amit_record_dates_missing' && i.activityId === sale.activityId,
      ),
    ).toBe(true);
    expect(r.parcels.find((p) => p.units > 0)!.adjustments[0]!.status).toBe('needs_review');
    // The item points at the payment missing its record date, so Fix opens it.
    expect(
      r.issues.filter((i) => i.code === 'record_date_missing').map((i) => i.activityId),
    ).toEqual([pays[1]!.id]);
  });

  it('units unchanged all year: no record dates needed, since units at 30 June give the same split, and it is Confirmed', () => {
    const r = computeTax({
      activities: [
        buy('2025-01-10', 100, 10),
        ...pays,
        act({
          type: 'ADJUSTMENT',
          subtype: 'NOTIONAL_DISTRIBUTION',
          date: '2026-06-30',
          amount: 30,
        }),
      ],
      annotations: [
        amma(pays, { amit: { shortfall: 30 } }),
        ...withRecordDates([undefined, undefined, undefined, undefined]),
      ],
      assetDefaults: [etf],
    });
    const open = r.parcels.find((p) => p.units > 0)!;
    expect(open.costBase).toBeCloseTo(1030, 6);
    expect(open.adjustments[0]!.status).toBe('confirmed');
    expect(
      r.issues.some(
        (i) => i.code === 'record_date_missing' || i.code === 'amit_record_dates_missing',
      ),
    ).toBe(false);
  });

  it('a DRP allotment during the year counts as units changing, so record dates are needed', () => {
    const r = computeTax({
      activities: [
        buy('2025-01-10', 100, 10),
        act({
          type: 'DIVIDEND',
          subtype: 'DRIP',
          date: '2026-01-16',
          quantity: 1,
          unitPrice: 5,
          amount: 5,
        }),
        ...pays,
        act({
          type: 'ADJUSTMENT',
          subtype: 'NOTIONAL_DISTRIBUTION',
          date: '2026-06-30',
          amount: 30,
        }),
      ],
      annotations: [
        amma(pays, { amit: { shortfall: 30 } }),
        ...withRecordDates([undefined, undefined, undefined, undefined]),
      ],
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

describe('AMIT weighting follows the units (s 104-107B; design spec, "AMIT apportionment across parcels")', () => {
  const recordDates = ['2025-10-01', '2026-01-02', '2026-04-01', '2026-07-01'];
  const payDates = ['2025-10-15', '2026-01-16', '2026-04-16', '2026-07-16'];
  const mkPays = () =>
    recordDates.map((_, i) => act({ type: 'DIVIDEND', date: payDates[i]!, amount: 5 }));
  const anns = (pays: ReturnType<typeof act>[]) =>
    pays.map((p, i) => divAnn(p.id, { recordDate: recordDates[i] }));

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
        act({
          type: 'ADJUSTMENT',
          subtype: 'NOTIONAL_DISTRIBUTION',
          date: '2026-06-30',
          amount: 30,
        }),
      ],
      annotations: [amma(pays, { amit: { shortfall: 30 } }), ...anns(pays)],
      assetDefaults: [etf],
    });
    const applied = r.parcels.flatMap((p) => p.adjustments).reduce((t, a) => t + a.amountAud, 0);
    expect(applied).toBeCloseTo(30, 6);
    expect(r.parcels.find((p) => p.accountId === 'acc2' && p.units > 0)!.costBase).toBeCloseTo(
      510,
      6,
    );
    expect(r.parcels.find((p) => p.accountId === 'acc1' && p.units > 0)!.costBase).toBeCloseTo(
      520,
      6,
    );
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

describe('AMIT shares on units that leave or arrive (s 104-107B; design spec, "AMIT apportionment across parcels")', () => {
  const recordDates = ['2025-10-01', '2026-01-02', '2026-04-01', '2026-07-01'];
  const payDates = ['2025-10-15', '2026-01-16', '2026-04-16', '2026-07-16'];
  const mkPays = () =>
    recordDates.map((_, i) => act({ type: 'DIVIDEND', date: payDates[i]!, amount: 5 }));
  const anns = (pays: ReturnType<typeof act>[]) =>
    pays.map((p, i) => divAnn(p.id, { recordDate: recordDates[i] }));

  it('units leaving with no matching transfer in: their share is not applied, and the change is Needs review', () => {
    // 100 units, 40 leave in February with no transfer in. On the register: 100, 100, 60, 60 (320).
    // The 40 earned 80 of it: $250 of the $1,000; the 60 still held get $750.
    const pays = mkPays();
    const r = computeTax({
      activities: [
        buy('2025-07-01', 100, 10),
        act({ type: 'TRANSFER_OUT', date: '2026-02-16', quantity: 40, accountId: 'acc1' }),
        ...pays,
        act({
          type: 'ADJUSTMENT',
          subtype: 'NOTIONAL_DISTRIBUTION',
          date: '2026-06-30',
          amount: 1000,
        }),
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
        act({
          type: 'ADJUSTMENT',
          subtype: 'NOTIONAL_DISTRIBUTION',
          date: '2026-06-30',
          amount: 30,
        }),
      ],
      annotations: [amma(pays, { amit: { shortfall: 30 } }), ...anns(pays)],
      assetDefaults: [etf],
    });
    expect(r.parcels.find((p) => p.accountId === 'acc2' && p.units > 0)!.costBase).toBeCloseTo(
      1030,
      6,
    );
    expect(r.issues.some((i) => i.code === 'amit_share_unapplied')).toBe(false);
  });
});

describe('AMIT weighting with an estimated ex-date (CLAUDE.md: never present an estimate as confirmed)', () => {
  const recordDates = ['2022-10-03', '2022-12-28', '2023-04-03', '2023-07-03'];
  const payDates = ['2022-10-17', '2023-01-16', '2023-04-17', '2023-07-17'];
  // A buy just before the 28 December record date: which day was the ex-date now matters.
  const run = (exDateOnSecond?: string, tradeNear = true) => {
    const pays = recordDates.map((_, i) =>
      act({ type: 'DIVIDEND', date: payDates[i]!, amount: 5 }),
    );
    return computeTax({
      activities: [
        buy('2022-07-01', 100, 10),
        ...(tradeNear ? [buy('2022-12-22', 10, 10)] : []),
        ...pays,
        act({
          type: 'ADJUSTMENT',
          subtype: 'NOTIONAL_DISTRIBUTION',
          date: '2023-06-30',
          amount: 30,
        }),
      ],
      annotations: [
        amma(pays, { fy: 2023, amit: { shortfall: 30 } }),
        ...pays.map((p, i) =>
          divAnn(p.id, {
            recordDate: recordDates[i],
            ...(i === 1 && exDateOnSecond && { exDate: exDateOnSecond }),
          }),
        ),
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
        act({
          type: 'ADJUSTMENT',
          subtype: 'NOTIONAL_DISTRIBUTION',
          date: '2023-06-30',
          amount: 30,
        }),
      ],
      annotations: [
        amma(pays, { fy: 2023, amit: { shortfall: 30 } }),
        divAnn(pays[0]!.id, { recordDate: '2022-09-23' }),
      ],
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
        act({
          type: 'ADJUSTMENT',
          subtype: 'NOTIONAL_DISTRIBUTION',
          date: '2023-06-30',
          amount: 30,
        }),
      ],
      annotations: [
        amma(pays, { fy: 2023, amit: { shortfall: 30 } }),
        divAnn(pays[0]!.id, { recordDate: '2022-09-23' }),
      ],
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
    const pays = recordDates.map((_, i) =>
      act({ type: 'DIVIDEND', date: payDates[i]!, amount: 5 }),
    );
    return computeTax({
      activities: [
        buy('2025-07-01', 100, 10),
        ...pays,
        act({
          type: 'ADJUSTMENT',
          subtype: 'NOTIONAL_DISTRIBUTION',
          date: '2026-06-30',
          amount: 30,
        }),
      ],
      annotations: [
        amma(pays, { amit: { shortfall: 30 } }),
        ...pays.map((p, i) =>
          divAnn(p.id, {
            recordDate: recordDates[i],
            fingerprint: staleFirst && i === 0 ? 'changed' : activityFingerprint(p),
          }),
        ),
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

describe('a split during the fund year (s 104-107B; ATO, "Share splits and consolidations")', () => {
  // 100 units, split 2:1 after the second record date, then 200 more bought. In the same units
  // throughout: the first parcel held 200 at all four (800), the second 200 at two (400).
  const recordDates = ['2025-10-01', '2026-01-02', '2026-04-01', '2026-07-01'];
  const pays = recordDates.map((r, i) =>
    act({
      type: 'DIVIDEND',
      date: ['2025-10-15', '2026-01-16', '2026-04-16', '2026-07-16'][i]!,
      amount: 5,
    }),
  );
  for (const [name, ratio, later] of [
    ['split', 2, 200],
    ['consolidation', 0.5, 50],
  ] as const)
    it(`weighs units before and after a ${name} on one scale`, () => {
      const r = computeTax({
        activities: [
          buy('2025-07-01', 100, 10),
          act({ type: 'SPLIT', date: '2026-02-01', amount: ratio }),
          buy('2026-02-10', later, 5),
          ...pays,
          act({
            type: 'ADJUSTMENT',
            subtype: 'NOTIONAL_DISTRIBUTION',
            date: '2026-06-30',
            amount: 30,
          }),
        ],
        annotations: [
          amma(pays, { amit: { shortfall: 30 } }),
          ...pays.map((p, i) => divAnn(p.id, { recordDate: recordDates[i] })),
        ],
        assetDefaults: [etf],
      });
      const share = r.parcels.map((p) => p.adjustments.reduce((t, a) => t + a.amountAud, 0));
      expect(share[0]).toBeCloseTo(20, 6);
      expect(share[1]).toBeCloseTo(10, 6);
    });
});
