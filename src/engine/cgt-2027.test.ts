// The CGT changes from 1 July 2027 (design spec, "CGT changes from 1 July 2027"). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { cgtRulesFor, quarterOf, splitPost2027Gain } from './cgt-2027';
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
});
