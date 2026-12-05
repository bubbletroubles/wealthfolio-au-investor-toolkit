// AMIT cost base change spread across parcels: edge cases, and totals that match the parcels
// (ITAA 1997 s 104-107A, s 104-107B, s 104-107E). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { previewSale } from './parcels';
import { defaultSettings, setMatchingDefault, updateTaxpayer } from './settings';
import { act, amma, buy, divAnn, etf, sell } from './test-helpers';
import type { OpeningParcel } from './types';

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
        act({
          type: 'ADJUSTMENT',
          subtype: 'NOTIONAL_DISTRIBUTION',
          date: '2026-06-30',
          amount: 50,
        }),
      ],
      annotations: [
        amma(pays, { amit: { shortfall: 50 } }),
        ...pays.map((p, i) => divAnn(p.id, { recordDate: recordDates[i] })),
      ],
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
      activities: [
        buy('2024-07-01', 10, 1),
        ...pays,
        act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2026-08-15', amount: 100 }),
      ],
      annotations: [amma(pays, { amit: { excess: 100 } })],
      assetDefaults: [etf],
    });
    const e10 = r.years
      .find((y) => y.fy === 2026)!
      .disposals.find((d) => d.kind === 'capital_return_excess')!;
    expect(e10).toMatchObject({ disposed: '2026-06-30' });
    expect(e10.gainOrLoss).toBeCloseTo(90, 6);
    expect(
      r.years
        .find((y) => y.fy === 2027)
        ?.disposals.some((d) => d.kind === 'capital_return_excess') ?? false,
    ).toBe(false);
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
      annotations: [
        amma(p25, { fy: 2025, amit: { excess: 100 } }),
        divAnn(p25[0]!.id, { recordDate: '2025-01-02' }),
      ],
      assetDefaults: [etf],
      settings: setMatchingDefault(defaultSettings(['acc1']), 'default', 'lifo', '2000-01-01'),
    });
    const lines = r.years.flatMap((y) => y.disposals);
    const e10 = lines.find(
      (d) => d.kind === 'capital_return_excess' && d.notes.some((n) => n.includes('units sold')),
    )!;
    expect(e10.matching).toBe('LIFO');
    expect(lines.find((d) => d.kind === 'sale')!.matching).toBe('LIFO');
  });

  it('a gain-based method ranks parcels with the AMIT share applied just before the sale (s 104-107B(4)(b))', () => {
    // A ($10) held on the record date takes all of a $30 shortfall still pending at the sale;
    // B ($20) was bought after it. Sold at $50 on minimise gain: A's gain is $10 at the sale, B's $30.
    const p25 = [act({ type: 'DIVIDEND', date: '2025-01-16', amount: 5 })];
    const r = computeTax({
      activities: [
        buy('2024-07-01', 1, 10, { id: 'A' }),
        ...p25,
        buy('2025-02-01', 1, 20, { id: 'B' }),
        sell('2025-07-20', 1, 50),
        act({
          type: 'ADJUSTMENT',
          subtype: 'NOTIONAL_DISTRIBUTION',
          date: '2025-10-01',
          amount: 30,
        }),
      ],
      annotations: [
        amma(p25, { fy: 2025, amit: { shortfall: 30 } }),
        divAnn(p25[0]!.id, { recordDate: '2025-01-02' }),
      ],
      assetDefaults: [etf],
      settings: setMatchingDefault(
        defaultSettings(['acc1']),
        'default',
        'minimise_gain',
        '2000-01-01',
      ),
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
      annotations: [
        amma(p25, { fy: 2025, amit: { excess: 100 } }),
        divAnn(p25[0]!.id, { recordDate: '2025-01-02' }),
      ],
      assetDefaults: [etf],
      settings: setMatchingDefault(
        defaultSettings(['acc1']),
        'default',
        'minimise_cgt',
        '2000-01-01',
      ),
    });
    expect(r.years.flatMap((y) => y.disposals).find((d) => d.kind === 'sale')!.parcelId).toBe(
      'p_B',
    );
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
      annotations: [
        amma(pays, { fy: 2027, amit: { excess: 400 } }),
        divAnn(pays[0]!.id, { recordDate: '2027-01-02' }),
      ],
      assetDefaults: [etf],
      settings: setMatchingDefault(
        defaultSettings(['acc1']),
        'default',
        'minimise_cgt',
        '2000-01-01',
      ),
    });
    const pool = Object.values(r.salePools)[0]!;
    expect(pool.excess['p_A']!.taxablePerUnit).toBeCloseTo(5, 6);
    expect(pool.excess['p_C']!.taxablePerUnit).toBeCloseTo(7, 6);
    expect(r.years.flatMap((y) => y.disposals).find((d) => d.kind === 'sale')!.parcelId).toBe(
      'p_A',
    );
  });

  it('an E10 gain is discounted at the rate the taxpayer had on its date, even if the entity changed before the sale (s 115-100)', () => {
    // As above, but the individual becomes a company on 15 July 2027, between A's E10 at 30 June
    // and the sale on 1 August. A's E10 keeps the individual's 50%: $5 a unit, so A is still first.
    const pays = [act({ type: 'DIVIDEND', date: '2027-01-16', amount: 5 })];
    const settings = updateTaxpayer(
      setMatchingDefault(defaultSettings(['acc1']), 'default', 'minimise_cgt', '2000-01-01'),
      'default',
      { entity: 'company' },
      '2027-07-15',
    );
    const r = computeTax({
      activities: [
        buy('2020-01-10', 10, 10, { id: 'A' }),
        buy('2026-12-01', 10, 13, { id: 'C' }),
        ...pays,
        sell('2027-08-01', 10, 30),
        act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2027-10-01', amount: 400 }),
      ],
      annotations: [
        amma(pays, { fy: 2027, amit: { excess: 400 } }),
        divAnn(pays[0]!.id, { recordDate: '2027-01-02' }),
      ],
      assetDefaults: [etf],
      settings,
    });
    expect(Object.values(r.salePools)[0]!.excess['p_A']!.taxablePerUnit).toBeCloseTo(5, 6);
    expect(r.years.flatMap((y) => y.disposals).find((d) => d.kind === 'sale')!.parcelId).toBe(
      'p_A',
    );
  });

  it('an E10 gain at the end of the fund year names no matching method: no parcels were matched', () => {
    const pays = [act({ type: 'DIVIDEND', date: '2026-01-16', amount: 5 })];
    const r = computeTax({
      activities: [
        buy('2024-07-01', 10, 1),
        ...pays,
        act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2026-08-15', amount: 100 }),
      ],
      annotations: [amma(pays, { amit: { excess: 100 } })],
      assetDefaults: [etf],
      settings: setMatchingDefault(defaultSettings(['acc1']), 'default', 'lifo', '2000-01-01'),
    });
    const e10 = r.years
      .flatMap((y) => y.disposals)
      .find((d) => d.kind === 'capital_return_excess')!;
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
      annotations: [
        amma(p25, { fy: 2025, amit: { excess: 100 } }),
        divAnn(p25[0]!.id, { recordDate: '2025-01-02' }),
      ],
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
        act({
          type: 'ADJUSTMENT',
          subtype: 'NOTIONAL_DISTRIBUTION',
          date: '2026-06-30',
          amount: 100,
        }),
      ],
      annotations: [
        amma(p25, { fy: 2025, amit: { excess: 100 } }),
        amma(p26, { fy: 2026, amit: { shortfall: 100 } }),
        divAnn(p25[0]!.id, { recordDate: '2025-01-02' }),
        divAnn(p26[0]!.id, { recordDate: '2025-07-08' }),
      ],
      assetDefaults: [etf],
    });
    const e10 = r.years
      .find((y) => y.fy === 2025)!
      .disposals.find((d) => d.kind === 'capital_return_excess')!;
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
      activities: [
        tin,
        buy('2024-09-01', 50, 10),
        ...pays,
        act({
          type: 'ADJUSTMENT',
          subtype: 'NOTIONAL_DISTRIBUTION',
          date: '2026-06-30',
          amount: 150,
        }),
      ],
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
        act({
          type: 'TRANSFER_OUT',
          date: '2026-07-20',
          quantity: 100,
          accountId: 'acc1',
          sourceGroupId: 'g',
        }),
        act({
          type: 'TRANSFER_IN',
          date: '2026-07-14',
          quantity: 100,
          accountId: 'acc2',
          sourceGroupId: 'g',
        }),
        ...pays,
        act({
          type: 'ADJUSTMENT',
          subtype: 'NOTIONAL_DISTRIBUTION',
          date: '2026-06-30',
          amount: 30,
        }),
      ],
      annotations: [amma(pays, { amit: { shortfall: 30 } })],
      assetDefaults: [etf],
    });
    expect(r.issues.some((i) => i.code === 'record_date_missing')).toBe(true);
  });
});

describe('AMIT totals use the same units as the parcels (s 104-107B)', () => {
  it('opening parcels saved for a transfer later paired are ignored, as the parcels ignore them', () => {
    // Opening parcels for 90 units were saved while the 100-unit transfer in was unpaired;
    // once paired, the parcels hold the 100 units moved. The whole $30 is still shared out.
    const tin = act({
      type: 'TRANSFER_IN',
      date: '2024-08-01',
      quantity: 100,
      accountId: 'acc2',
      id: 'tin',
    });
    const pays = [act({ type: 'DIVIDEND', date: '2026-01-16', amount: 5, accountId: 'acc2' })];
    const op: OpeningParcel = {
      kind: 'opening_parcel',
      activityId: 'tin',
      fingerprint: 'fp',
      parcelId: 'op_tin_1',
      acquired: '2020-01-01',
      units: 90,
      costBaseAud: 900,
      status: 'confirmed',
      updatedAt: '',
    };
    const r = computeTax({
      activities: [
        buy('2024-07-01', 100, 10, { accountId: 'acc1' }),
        act({ type: 'TRANSFER_OUT', date: '2024-08-01', quantity: 100, accountId: 'acc1' }),
        tin,
        ...pays,
        act({
          type: 'ADJUSTMENT',
          subtype: 'NOTIONAL_DISTRIBUTION',
          date: '2026-06-30',
          amount: 30,
          accountId: 'acc2',
        }),
      ],
      annotations: [op, amma(pays, { accountId: 'acc2', amit: { shortfall: 30 } })],
      assetDefaults: [etf],
    });
    const applied = r.parcels.flatMap((p) => p.adjustments).reduce((t, a) => t + a.amountAud, 0);
    expect(applied).toBeCloseTo(30, 6);
  });
});
