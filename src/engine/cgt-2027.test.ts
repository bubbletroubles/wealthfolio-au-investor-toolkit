// The CGT changes from 1 July 2027 (design spec, "CGT changes from 1 July 2027"). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import {
  cgtRulesFor,
  quarterOf,
  resetCostBase,
  splitPost2027Gain,
  unitsAtTransition,
} from './cgt-2027';
import { computeTax } from './compute';
import { act, amma, buy, etf, sell } from './test-helpers';
import type { Parcel } from './types';

const parcel = (extra: Partial<Parcel> = {}): Parcel => ({
  id: 'p1',
  accountId: 'acc1',
  assetId: 'VAS',
  symbol: 'VAS',
  acquired: '2025-01-10',
  units: 100,
  originalUnits: 100,
  costBase: 1010,
  reducedCostBase: 1010,
  adjustments: [],
  sourceActivityId: 'a1',
  via: [],
  status: 'confirmed',
  ...extra,
});

describe('cgtRulesFor: who the 2027 changes reach', () => {
  it('individuals and trusts get the new rules and indexation (s 112-155, s 112-165, s 110-36(1A))', () => {
    expect(cgtRulesFor({ entity: 'individual' })).toEqual({
      discountRate: 0.5,
      post2027Regime: true,
      indexation: true,
    });
    expect(cgtRulesFor({ entity: 'trust' }).post2027Regime).toBe(true);
  });

  it('foreign residents get no indexation (s 110-36(1A); Bills Digest No. 67, 2025-26) and an individual no discount (s 115-105)', () => {
    const rules = cgtRulesFor({ entity: 'individual', residency: 'foreign_resident' });
    expect(rules.indexation).toBe(false);
    expect(rules.discountRate).toBe(0);
  });

  it('super funds keep 33 1/3% and companies stay at none, both outside the new rules (s 115-100(b))', () => {
    expect(cgtRulesFor({ entity: 'smsf' })).toEqual({
      discountRate: 1 / 3,
      post2027Regime: false,
      indexation: false,
    });
    expect(cgtRulesFor({ entity: 'company' })).toEqual({
      discountRate: 0,
      post2027Regime: false,
      indexation: false,
    });
  });
});

describe('quarterOf (s 960-275(1B))', () => {
  it('numbers calendar quarters in order', () => {
    expect(quarterOf('2027-07-01')).toBe(quarterOf('2027-09-30'));
    expect(quarterOf('2027-10-01')).toBe(quarterOf('2027-09-30') + 1);
    expect(quarterOf('2028-01-01')).toBe(quarterOf('2027-12-31') + 1);
  });
});

describe('splitPost2027Gain (Subdiv 112-E; design spec, "Calculating the two gains")', () => {
  it('puts cost base adjustments after 30 June 2027 in the reset cost base, not the deferred gain', () => {
    // An AMIT shortfall of 10 on 1 December 2027 is part of the cost base of 1020.
    const p = parcel({
      costBase: 1020,
      adjustments: [{ activityId: 'x', date: '2027-12-01', amountAud: 10, status: 'confirmed' }],
    });
    const s = splitPost2027Gain(p, 15, 1600, 0.5);
    expect(s.deferredGain).toBe(490); // 1500 - 1010
    expect(s.post2027Gain).toBe(90); // 1600 - (1500 + 10)
    expect(s.taxable).toBe(335);
  });

  it('keeps adjustments up to 30 June 2027 in the deferred gain', () => {
    const p = parcel({
      costBase: 990,
      adjustments: [{ activityId: 'x', date: '2027-06-30', amountAud: -20, status: 'confirmed' }],
    });
    expect(splitPost2027Gain(p, 15, 1600, 0.5).deferredGain).toBe(510);
  });

  it('applies a deferred loss to the post-2027 gain, which gets no discount (s 102-5 step 1 as amended, s 112-160)', () => {
    const s = splitPost2027Gain(parcel(), 9, 1200, 0.5);
    expect(s.deferredGain).toBe(-110);
    expect(s.post2027Gain).toBe(300);
    expect(s.taxable).toBe(190);
  });

  it('leaves a net loss when both parts are losses (s 102-10, s 100-40(2))', () => {
    const s = splitPost2027Gain(parcel(), 9, 800, 0.5);
    expect(s.taxable).toBe(-210);
  });

  it('needs indexation only for a sale after the quarter starting 1 July 2027 (s 960-270(2))', () => {
    const s = splitPost2027Gain(parcel(), 15, 1600, 0.5);
    expect(s.indexationNeeded('2027-09-30')).toBe(false);
    expect(s.indexationNeeded('2027-10-01')).toBe(true);
  });

  it('counts an AMIT adjustment for the year ending 30 June 2027 in the deferred gain, though posted in August (s 104-107B(4))', () => {
    const p = parcel({
      costBase: 1110,
      adjustments: [
        {
          activityId: 'x',
          date: '2027-08-20',
          effective: '2027-06-30',
          amountAud: 100,
          status: 'confirmed',
        },
      ],
    });
    const s = splitPost2027Gain(p, 15, 1600, 0.5);
    expect(s.deferredGain).toBe(390); // 1500 - 1110
    expect(s.post2027Gain).toBe(100); // 1600 - 1500
    expect(s.taxable).toBe(295);
  });

  it('values the units held at 30 June 2027, undoing a later split, since a split changes units not cost base (s 112-25)', () => {
    // 100 units at 30 June 2027 ($15 each), split 2 for 1 in 2028: 200 units now.
    const p = parcel({ units: 200, splits: [{ date: '2028-03-01', ratio: 2 }] });
    expect(unitsAtTransition(p)).toBe(100);
    const s = splitPost2027Gain(p, 15, 1600, 0.5);
    expect(s.deferredGain).toBe(490); // 100 x 15 - 1010
    expect(s.post2027Gain).toBe(100);
  });

  it('lowers the reset cost base by all of a later return of capital the historical cost base stopped at nil (s 112-155(2))', () => {
    // Cost base 100 at 30 June 2027 (value 1500); 200 returned in 2028, of which 100 applied.
    const p = parcel({
      costBase: 0,
      adjustments: [
        {
          activityId: 'x',
          date: '2028-01-10',
          amountAud: -100,
          requestedAud: -200,
          status: 'confirmed',
        },
      ],
    });
    const s = splitPost2027Gain(p, 15, 1600, 0.5);
    expect(s.deferredGain).toBe(1400); // 1500 - 100
    expect(s.post2027Gain).toBe(300); // 1600 - (1500 - 200)
  });

  it('starts a later increase from nil after a return of capital used up the reset cost base, as the parcels do (s 104-107A(3), s 104-107B(3))', () => {
    // 30 June 2027 value 1000; 1200 returned in 2028 (200 of it a gain then); a 100 shortfall in 2029.
    const p = parcel({
      costBase: 100,
      adjustments: [
        { activityId: 'y', date: '2029-06-30', amountAud: 100, status: 'confirmed' },
        {
          activityId: 'x',
          date: '2028-01-10',
          amountAud: -1010,
          requestedAud: -1200,
          status: 'confirmed',
        },
      ],
    });
    expect(resetCostBase(p, 1000)).toBe(100);
  });

  it('keeps a split up to 30 June 2027 in the units the 30 June price applies to', () => {
    const p = parcel({ units: 200, splits: [{ date: '2027-06-30', ratio: 2 }] });
    expect(unitsAtTransition(p)).toBe(200);
  });
});

describe('the 30 June 2027 cost base from the parcels (s 104-107B(4), s 112-25)', () => {
  // FY 2026/27 payments; the last, for the June quarter, is paid in July 2027.
  const pays = ['2026-10-15', '2027-01-15', '2027-04-15', '2027-07-15'].map((date) =>
    act({ type: 'DIVIDEND', date, amount: 5 }),
  );

  it('dates an AMIT shortfall posted in August 2027 at the end of the fund year it belongs to', () => {
    const r = computeTax({
      activities: [
        buy('2025-01-10', 100, 10),
        ...pays,
        act({
          type: 'ADJUSTMENT',
          subtype: 'NOTIONAL_DISTRIBUTION',
          date: '2027-08-20',
          amount: 100,
        }),
      ],
      annotations: [amma(pays, { fy: 2027, amit: { shortfall: 100 } })],
      assetDefaults: [etf],
    });
    const p = r.parcels[0]!;
    expect(p.adjustments[0]).toMatchObject({ date: '2027-08-20', effective: '2027-06-30' });
    expect(splitPost2027Gain(p, 15, 1600, 0.5).deferredGain).toBe(400); // 1500 - 1100
  });

  it('records a split on the parcel, so the 30 June 2027 units can be found again', () => {
    const r = computeTax({
      activities: [
        buy('2025-01-10', 100, 10),
        act({ type: 'SPLIT', date: '2028-03-01', amount: 2 }),
      ],
      annotations: [],
      assetDefaults: [],
    });
    expect(r.parcels[0]!.units).toBe(200);
    expect(unitsAtTransition(r.parcels[0]!)).toBe(100);
  });

  // 100 units costing $100; $200 returned in September 2027, of which $100 applied (cost base nil).
  const returned = [
    buy('2025-01-10', 100, 1),
    act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2027-09-01', amount: 200 }),
  ];

  it('keeps the part of a capped return of capital that goes with the units left after a partial sale (s 112-155(2))', () => {
    const r = computeTax({
      activities: [...returned, sell('2027-12-01', 50, 12)],
      annotations: [],
      assetDefaults: [],
    });
    const left = r.parcels[0]!;
    expect(left.units).toBe(50);
    expect(left.adjustments[0]!.requestedAud).toBeCloseTo(-100, 6);
    // 50 units at $10 on 30 June 2027 = 500, less their $100 share of the return.
    expect(resetCostBase(left, 500)).toBeCloseTo(400, 6);
  });

  it('splits a capped return of capital between the units moved and the units left on a partial transfer, so it counts once', () => {
    const r = computeTax({
      activities: [
        ...returned,
        act({
          type: 'TRANSFER_OUT',
          date: '2027-12-01',
          quantity: 30,
          unitPrice: 12,
          sourceGroupId: 'g1',
        }),
        act({
          type: 'TRANSFER_IN',
          date: '2027-12-01',
          quantity: 30,
          unitPrice: 12,
          accountId: 'acc2',
          sourceGroupId: 'g1',
        }),
      ],
      annotations: [],
      assetDefaults: [],
    });
    const requested = r.parcels
      .filter((p) => p.units > 0)
      .map((p) => [p.units, p.adjustments[0]!.requestedAud] as const)
      .sort((x, y) => x[0] - y[0]);
    expect(requested[0]![0]).toBe(30);
    expect(requested[0]![1]).toBeCloseTo(-60, 6);
    expect(requested[1]![0]).toBe(70);
    expect(requested[1]![1]).toBeCloseTo(-140, 6);
  });
});
