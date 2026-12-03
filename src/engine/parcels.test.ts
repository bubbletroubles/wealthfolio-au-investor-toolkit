import { describe, expect, it } from 'vitest';
import { activityFingerprint } from './fingerprint';
import { buildParcels, gainOrLoss, openingSetStatus } from './parcels';
import { act, buy, sell } from './test-helpers';
import type { OpeningParcel, ParcelSelection } from './types';

const ann = { fingerprint: 'fp', status: 'confirmed' as const, updatedAt: '2026-01-01T00:00:00Z' };

describe('cost base (ITAA 1997 s 110-25)', () => {
  it('includes brokerage on purchase as an incidental cost (s 110-25(3))', () => {
    const r = buildParcels({ activities: [buy('2024-01-10', 100, 10, { fee: 19.95 })] });
    expect(r.parcels[0]!.costBase).toBeCloseTo(1019.95, 6);
  });
  it('does not add brokerage twice when the amount already includes it (Wealthfolio shape; s 110-25(3))', () => {
    // Shape seen in real data (synthetic figures): 10 × 50.00 = 500.00, fee 9.50, amount 509.50.
    const r = buildParcels({ activities: [buy('2020-04-16', 10, 50, { fee: 9.5, amount: 509.5 })] });
    expect(r.parcels[0]!.costBase).toBeCloseTo(509.5, 6);
  });
  it('falls back to the amount, with no fee added, when quantity × price is unknown', () => {
    const r = buildParcels({ activities: [act({ type: 'BUY', date: '2024-01-10', quantity: 10, amount: 1019.95, fee: 19.95 })] });
    expect(r.parcels[0]!.costBase).toBeCloseTo(1019.95, 6);
  });
  it('nets brokerage off sale proceeds once (s 110-25(2))', () => {
    const r = buildParcels({ activities: [buy('2020-01-10', 10, 10), sell('2024-01-10', 10, 20, { fee: 10, amount: 190 })] });
    expect(r.disposals[0]!.proceeds).toBeCloseTo(190, 6);
  });
  it('uses the trade date as the acquisition date, not settlement (s 109-5 item 1)', () => {
    const r = buildParcels({ activities: [buy('2024-01-10', 1, 10)] });
    expect(r.parcels[0]!.acquired).toBe('2024-01-10');
  });
});

describe('gain or loss (s 104-10(4))', () => {
  it('gain when proceeds exceed cost base, loss below reduced cost base, nil between', () => {
    expect(gainOrLoss(120, 100, 100)).toBe(20);
    expect(gainOrLoss(80, 100, 100)).toBe(-20);
    expect(gainOrLoss(95, 100, 90)).toBe(0);
  });
});

describe('matching sales to parcels (design spec: FIFO per account, specific identification)', () => {
  it('FIFO consumes the oldest parcel first and splits a parcel pro rata', () => {
    const r = buildParcels({
      activities: [buy('2023-01-10', 100, 10), buy('2024-01-10', 100, 20), sell('2024-06-10', 150, 30, { fee: 30 })],
    });
    expect(r.disposals).toHaveLength(2);
    const [first, second] = r.disposals;
    expect(first!.units).toBe(100);
    expect(first!.costBase).toBeCloseTo(1000);
    expect(first!.proceeds).toBeCloseTo(2980); // (4500 − 30) × 100/150
    expect(first!.discountEligible).toBe(true);
    expect(second!.units).toBe(50);
    expect(second!.costBase).toBeCloseTo(1000);
    expect(second!.discountEligible).toBe(false);
    const left = r.parcels.find((p) => p.units > 0)!;
    expect(left.units).toBe(50);
    expect(left.costBase).toBeCloseTo(1000);
  });

  it('never pools parcels across accounts: a sale only draws on its own account', () => {
    const r = buildParcels({
      activities: [
        buy('2020-01-10', 100, 5, { accountId: 'broker1' }),
        buy('2024-01-10', 100, 20, { accountId: 'broker2' }),
        sell('2024-06-10', 100, 30, { accountId: 'broker2' }),
      ],
    });
    expect(r.disposals).toHaveLength(1);
    expect(r.disposals[0]!.costBase).toBeCloseTo(2000);
    expect(r.disposals[0]!.accountId).toBe('broker2');
  });

  it('a valid parcel selection overrides FIFO (ATO: identifiable parcels may be chosen)', () => {
    const b1 = buy('2023-01-10', 100, 10, { id: 'b1' });
    const b2 = buy('2024-01-10', 100, 20, { id: 'b2' });
    const s = sell('2024-06-10', 100, 15, { id: 's1' });
    const selection: ParcelSelection = { ...ann, kind: 'parcel_selection', activityId: 's1', picks: [{ parcelId: 'p_b2', units: 100 }] };
    const r = buildParcels({ activities: [b1, b2, s], parcelSelections: [selection] });
    expect(r.disposals[0]!.parcelId).toBe('p_b2');
    expect(r.disposals[0]!.matching).toBe('SPECIFIC');
    expect(r.disposals[0]!.gainOrLoss).toBeCloseTo(-500);
  });

  it('a selection that no longer fits falls back to FIFO and needs review', () => {
    const s = sell('2024-06-10', 100, 15, { id: 's2' });
    const selection: ParcelSelection = { ...ann, kind: 'parcel_selection', activityId: 's2', picks: [{ parcelId: 'gone', units: 100 }] };
    const r = buildParcels({ activities: [buy('2023-01-10', 100, 10), s], parcelSelections: [selection] });
    expect(r.disposals[0]!.matching).toBe('FIFO');
    expect(r.disposals[0]!.status).toBe('needs_review');
    expect(r.issues.map((i) => i.code)).toContain('bad_parcel_selection');
  });

  it('selling more than held reports the unmatched units for review', () => {
    const r = buildParcels({ activities: [buy('2023-01-10', 10, 10), sell('2024-06-10', 15, 12)] });
    expect(r.issues.map((i) => i.code)).toContain('oversold');
    const unmatched = r.disposals.find((d) => d.parcelId === 'unmatched')!;
    expect(unmatched.units).toBe(5);
    expect(unmatched.status).toBe('needs_review');
  });
});

describe('corporate actions and DRP', () => {
  it('split scales units and keeps cost base and acquisition date (ATO share splits: no CGT event)', () => {
    const r = buildParcels({
      activities: [buy('2023-01-10', 100, 10), act({ type: 'SPLIT', date: '2023-06-01', amount: 2 })],
    });
    expect(r.parcels[0]!.units).toBe(200);
    expect(r.parcels[0]!.costBase).toBeCloseTo(1000);
    expect(r.parcels[0]!.acquired).toBe('2023-01-10');
  });

  it('DRP as a DIVIDEND with subtype DRIP creates a parcel at the reinvested amount (ATO DRP guidance)', () => {
    const r = buildParcels({
      activities: [act({ type: 'DIVIDEND', subtype: 'DRIP', date: '2024-07-16', quantity: 2, unitPrice: 60.5, amount: 125 })],
    });
    expect(r.parcels).toHaveLength(1);
    expect(r.parcels[0]!.costBase).toBeCloseTo(121);
  });

  it('DRP recorded as a cash DIVIDEND plus a BUY creates exactly one parcel', () => {
    const r = buildParcels({
      activities: [
        act({ type: 'DIVIDEND', date: '2024-07-16', amount: 64.2 }),
        buy('2024-07-16', 2, 60.5012, { amount: 121 }),
      ],
    });
    expect(r.parcels).toHaveLength(1);
    expect(r.parcels[0]!.costBase).toBeCloseTo(121.0024);
  });
});

describe('transfers between accounts', () => {
  it('same-owner transfer moves parcels with original date and cost, no CGT event (Wealthfolio R2.4)', () => {
    const r = buildParcels({
      activities: [
        buy('2020-01-10', 100, 10, { accountId: 'A' }),
        act({ type: 'TRANSFER_OUT', date: '2024-03-01', accountId: 'A', quantity: 100 }),
        act({ type: 'TRANSFER_IN', date: '2024-03-02', accountId: 'B', quantity: 100 }),
        sell('2024-06-01', 100, 20, { accountId: 'B' }),
      ],
    });
    expect(r.disposals).toHaveLength(1);
    expect(r.disposals[0]!.acquired).toBe('2020-01-10');
    expect(r.disposals[0]!.costBase).toBeCloseTo(1000);
    expect(r.disposals[0]!.status).toBe('confirmed');
  });

  it('a moved parcel records the transfers it came through, so its status can be explained', () => {
    const r = buildParcels({
      activities: [
        buy('2020-01-10', 100, 10, { accountId: 'A', id: 'b1' }),
        act({ type: 'TRANSFER_OUT', date: '2024-03-01', accountId: 'A', quantity: 100, id: 'o1' }),
        act({ type: 'TRANSFER_IN', date: '2024-03-02', accountId: 'B', quantity: 100, id: 'i1' }),
        act({ type: 'TRANSFER_OUT', date: '2025-03-01', accountId: 'B', quantity: 100, id: 'o2' }),
        act({ type: 'TRANSFER_IN', date: '2025-03-02', accountId: 'C', quantity: 100, id: 'i2' }),
      ],
    });
    expect(r.parcels.filter((p) => p.units > 0).map((p) => [p.accountId, p.sourceActivityId, p.via])).toEqual([['C', 'b1', ['o1', 'i1', 'o2', 'i2']]]);
  });

  it('transfer in with no history needs an opening parcel', () => {
    const r = buildParcels({ activities: [act({ type: 'TRANSFER_IN', date: '2024-03-02', quantity: 50, amount: 500 })] });
    expect(r.issues.map((i) => i.code)).toContain('missing_opening_parcel');
    expect(r.parcels[0]!.status).toBe('needs_review');
  });

  it('opening parcel annotations supply acquisition dates and cost bases', () => {
    const tin = act({ type: 'TRANSFER_IN', date: '2024-03-02', quantity: 50, id: 't1' });
    const ops: OpeningParcel[] = [
      { ...ann, kind: 'opening_parcel', activityId: 't1', parcelId: 'op1', acquired: '2015-05-01', units: 30, costBaseAud: 900 },
      { ...ann, kind: 'opening_parcel', activityId: 't1', parcelId: 'op2', acquired: '2018-05-01', units: 20, costBaseAud: 800 },
    ];
    const r = buildParcels({ activities: [tin], openingParcels: ops });
    expect(r.parcels.map((p) => [p.id, p.acquired, p.units])).toEqual([
      ['op1', '2015-05-01', 30],
      ['op2', '2018-05-01', 20],
    ]);
    expect(r.issues).toHaveLength(0);
  });

  it('transfer between taxpayers is flagged as a change of ownership (s 104-10)', () => {
    const r = buildParcels({
      activities: [
        buy('2020-01-10', 10, 10, { accountId: 'A' }),
        act({ type: 'TRANSFER_OUT', date: '2024-03-01', accountId: 'A', quantity: 10 }),
        act({ type: 'TRANSFER_IN', date: '2024-03-01', accountId: 'B', quantity: 10 }),
      ],
      settings: {
        accounts: [
          { accountId: 'A', taxpayerId: 'me', ownershipPct: 100 },
          { accountId: 'B', taxpayerId: 'partner', ownershipPct: 100 },
        ],
      },
    });
    expect(r.issues.map((i) => i.code)).toContain('transfer_between_taxpayers');
  });
});

describe('cost base adjustments', () => {
  it('return of capital lowers the cost base (CGT event G1 s 104-135 / E4 s 104-70)', () => {
    const r = buildParcels({
      activities: [buy('2023-01-10', 100, 10), act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2024-01-10', amount: 150 })],
    });
    expect(r.parcels[0]!.costBase).toBeCloseTo(850);
    expect(r.disposals).toHaveLength(0);
  });

  it('return of capital exceeding the cost base is a capital gain, discountable after 12 months (s 104-135(3), s 115-25)', () => {
    const r = buildParcels({
      activities: [buy('2023-01-10', 10, 10), act({ type: 'DIVIDEND', subtype: 'RETURN_OF_CAPITAL', date: '2024-02-10', amount: 130 })],
    });
    expect(r.parcels[0]!.costBase).toBeCloseTo(0);
    expect(r.disposals).toHaveLength(1);
    expect(r.disposals[0]!.kind).toBe('capital_return_excess');
    expect(r.disposals[0]!.gainOrLoss).toBeCloseTo(30);
    expect(r.disposals[0]!.discountEligible).toBe(true);
  });

  it('AMIT shortfall (NOTIONAL_DISTRIBUTION) raises cost base pro rata by units, marked Estimated (s 104-107B)', () => {
    const r = buildParcels({
      activities: [
        buy('2023-01-10', 100, 10),
        buy('2023-03-10', 300, 10),
        act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2023-06-30', amount: 40 }),
      ],
    });
    expect(r.parcels[0]!.costBase).toBeCloseTo(1010);
    expect(r.parcels[1]!.costBase).toBeCloseTo(3030);
    expect(r.parcels[0]!.adjustments[0]!.status).toBe('estimated');
  });

  it('a sale after an estimated adjustment inherits the Estimated status', () => {
    const r = buildParcels({
      activities: [
        buy('2023-01-10', 100, 10),
        act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2023-06-30', amount: 40 }),
        sell('2024-06-01', 100, 12),
      ],
    });
    expect(r.disposals[0]!.costBase).toBeCloseTo(1040);
    expect(r.disposals[0]!.status).toBe('estimated');
  });
});

describe('post-1 July 2027 sales (design spec Phasing: gated until Phase 2)', () => {
  it('are Needs review with no discount applied', () => {
    const r = buildParcels({ activities: [buy('2020-01-10', 10, 10), sell('2027-07-01', 10, 20)] });
    expect(r.disposals[0]!.discountEligible).toBe(false);
    expect(r.disposals[0]!.status).toBe('needs_review');
    expect(r.issues.map((i) => i.code)).toContain('post_2027_rules_required');
  });
});

describe('transfers: units leave on the transfer-out date (Wealthfolio R2.4; s 104-10 no CGT event)', () => {
  it('a sale in the source account between transfer out and in uses the parcels left behind', () => {
    const r = buildParcels({
      activities: [
        buy('2019-01-10', 100, 10, { accountId: 'A' }),
        buy('2024-01-10', 100, 20, { accountId: 'A' }),
        act({ type: 'TRANSFER_OUT', date: '2025-07-01', accountId: 'A', quantity: 100 }),
        sell('2025-07-03', 100, 30, { accountId: 'A' }),
        act({ type: 'TRANSFER_IN', date: '2025-07-05', accountId: 'B', quantity: 100 }),
      ],
    });
    // FIFO: the 2019 parcel left on 1 July, so the sale uses the 2024 parcel.
    expect(r.disposals[0]!.acquired).toBe('2024-01-10');
    expect(r.parcels.find((p) => p.accountId === 'B')?.acquired).toBe('2019-01-10');
  });
});

describe('parcels: same-day transfers, unknown cost, parcel picks', () => {
  it('units transferred in can be sold the same day in the destination account', () => {
    const r = buildParcels({
      activities: [
        buy('2020-01-10', 10, 10, { accountId: 'A' }),
        act({ type: 'TRANSFER_OUT', date: '2025-03-01', accountId: 'A', quantity: 10 }),
        act({ type: 'TRANSFER_IN', date: '2025-03-01', accountId: 'B', quantity: 10 }),
        sell('2025-03-01', 10, 20, { accountId: 'B' }),
      ],
    });
    expect(r.disposals).toHaveLength(1);
    expect(r.disposals[0]!.costBase).toBeCloseTo(100);
    expect(r.parcels.filter((p) => p.units > 0)).toHaveLength(0);
  });

  it('a buy with no price or amount has an unknown cost base, not a Confirmed zero', () => {
    const r = buildParcels({ activities: [act({ type: 'BUY', date: '2024-01-10', quantity: 10 }), sell('2025-03-01', 10, 20)] });
    expect(r.issues.some((i) => i.code === 'cost_base_unknown')).toBe(true);
    expect(r.disposals[0]!.status).toBe('needs_review');
  });

  it('two picks from one parcel cannot take more than it holds (falls back to FIFO, Needs review)', () => {
    const b1 = buy('2023-01-10', 60, 10, { id: 'b1' });
    const b2 = buy('2024-01-10', 60, 20, { id: 'b2' });
    const s = sell('2025-06-10', 120, 15, { id: 's1' });
    const selection: ParcelSelection = {
      kind: 'parcel_selection',
      activityId: 's1',
      fingerprint: 'x',
      status: 'confirmed',
      updatedAt: '',
      picks: [
        { parcelId: 'p_b1', units: 60 },
        { parcelId: 'p_b1', units: 60 },
      ],
    };
    const r = buildParcels({ activities: [b1, b2, s], parcelSelections: [selection] });
    expect(r.disposals.every((d) => Number.isFinite(d.costBase))).toBe(true);
    expect(r.issues.some((i) => i.code === 'bad_parcel_selection')).toBe(true);
  });
});

describe('sale proceeds', () => {
  it('a sale with no price or amount has unknown proceeds, not a Confirmed loss', () => {
    const r = buildParcels({ activities: [buy('2024-01-10', 10, 10), act({ type: 'SELL', date: '2025-03-01', quantity: 10 })] });
    expect(r.issues.some((i) => i.code === 'proceeds_unknown')).toBe(true);
    expect(r.disposals[0]!.status).toBe('needs_review');
  });
});

describe('status of a saved opening parcel set, as the parcels see it (CLAUDE.md, fingerprints)', () => {
  const tin = act({ type: 'TRANSFER_IN', date: '2025-08-01', quantity: 100, id: 'tin', accountId: 'acc2' });
  const op = (units: number, fingerprint = activityFingerprint(tin)): OpeningParcel => ({
    kind: 'opening_parcel',
    activityId: 'tin',
    fingerprint,
    parcelId: 'op_tin_1',
    acquired: '2020-01-01',
    units,
    costBaseAud: 1000,
    status: 'confirmed',
    updatedAt: '',
  });

  it('matching parcels for an unchanged, unpaired transfer keep their own status', () => {
    expect(openingSetStatus(tin, [op(100)], [tin])).toBe('confirmed');
  });

  it('the transfer changed in Wealthfolio since the save: Needs review', () => {
    expect(openingSetStatus(tin, [op(100, 'old')], [tin])).toBe('needs_review');
  });

  it('parcels that don’t add up to the units transferred: Needs review', () => {
    expect(openingSetStatus(tin, [op(80)], [tin])).toBe('needs_review');
  });

  it('the transfer is now paired with a transfer out, so the set isn’t used: Needs review', () => {
    const out = act({ type: 'TRANSFER_OUT', date: '2025-08-01', quantity: 100, accountId: 'acc1' });
    expect(openingSetStatus(tin, [op(100)], [out, tin])).toBe('needs_review');
  });
});
