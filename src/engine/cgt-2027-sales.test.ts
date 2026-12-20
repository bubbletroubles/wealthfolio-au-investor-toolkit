// CGT events from 1 July 2027 (ITAA 1997 Subdiv 112-E, s 102-5, s 102-6, s 110-36(1A),
// s 960-275(1B)). Golden figures from the Treasury Laws Amendment (Tax Reform No. 1) Bill 2026
// Explanatory Memorandum; other fixtures are synthetic.
import { describe, expect, it } from 'vitest';
import { cgtRulesFor } from './cgt-2027';
import { applyPost2027Rules, type Post2027Context } from './cgt-2027-sales';
import { computeTax } from './compute';
import { buildParcels } from './parcels';
import { act, buy, label, sell, settings } from './test-helpers';
import type { Disposal, EntityType, TaxActivity, TransitionSnapshot } from './types';

/** The sale lines for these activities, with the 2027 rules applied for `entity`. */
function lines(
  activities: TaxActivity[],
  valuePerUnit: number | null,
  extra: Partial<Post2027Context> & { entity?: EntityType; residency?: 'foreign_resident' } = {},
): Disposal[] {
  const rules = cgtRulesFor({ entity: extra.entity ?? 'individual', residency: extra.residency });
  return applyPost2027Rules(buildParcels({ activities }).disposals, {
    rulesFor: () => rules,
    transitionValues: new Map(
      valuePerUnit == null ? [] : [['VAS', { valuePerUnitAud: valuePerUnit, status: 'confirmed' }]],
    ),
    issues: [],
    cpi: {},
    ...extra,
  });
}

describe('the deemed sale at 30 June 2027 (s 112-155, s 112-160)', () => {
  it('EM example 1.11 (Otis): a deferred gain of $20,000 and a gain from 1 July 2027 of $40,000', () => {
    const [d] = lines([buy('2020-01-15', 1000, 100), sell('2029-03-01', 1000, 160)], 120);
    expect(d!.post2027).toMatchObject({
      deferred: 20000,
      deferredDiscountable: true,
      transitionValue: 120000,
      gain: 40000,
    });
    expect(d!.gainOrLoss).toBe(60000);
    // The 50% discount on the line itself is gone (s 115-100(aa)); the deferred gain keeps it.
    expect(d!.discountEligible).toBe(false);
  });

  it('EM example 1.12 (XYZ trust): an $80,000 deferred gain, and the reset cost base of $180,000 indexed (s 960-275(5): 3 decimal places)', () => {
    // An index rising by a ninth: 1.1111 rounds to 1.111, so $180,000 indexes to $199,980,
    // where the EM, assuming $200,000, gets $100,000.
    const [d] = lines([buy('2022-05-01', 1000, 100), sell('2032-05-03', 1000, 300)], 180, {
      entity: 'trust',
      cpi: { '2027-Q3': 135, '2032-Q2': 150 },
    });
    expect(d!.post2027).toMatchObject({
      deferred: 80000,
      deferredDiscountable: true,
      indexationFactor: 1.111,
    });
    expect(d!.post2027!.costBase).toBeCloseTo(199980);
    expect(d!.post2027!.gain).toBeCloseTo(100020);
    expect(d!.status).toBe('confirmed');
  });

  it('EM example 1.1 (Eva): indexed although held under 12 months from 1 July 2027, as ownership counts from purchase (s 114-10(9))', () => {
    const [d] = lines([buy('2025-08-11', 100, 10), sell('2028-01-02', 100, 15)], 12, {
      cpi: { '2027-Q3': 100, '2028-Q1': 102 },
    });
    expect(d!.post2027!.indexationFactor).toBe(1.02);
    expect(d!.post2027!.gain).toBeCloseTo(1500 - 1224);
  });

  it('held under 12 months at the sale: still a deemed sale, but the deferred gain is not discounted and nothing is indexed (s 112-160(3)(c), s 114-10)', () => {
    const [d] = lines([buy('2027-03-01', 100, 10), sell('2027-09-01', 100, 15)], 12, {
      cpi: { '2027-Q1': 90, '2027-Q3': 100 },
    });
    expect(d!.post2027).toMatchObject({
      deferred: 200,
      deferredDiscountable: false,
      gain: 300,
      indexationFactor: null,
    });
  });

  it('a deferred loss and a later gain are separate (s 112-160(4))', () => {
    const [d] = lines([buy('2020-01-15', 100, 10), sell('2028-01-10', 100, 12)], 8);
    expect(d!.post2027).toMatchObject({ deferred: -200, gain: 400 });
  });

  it('a split since 30 June 2027 is undone to value the units held that day', () => {
    const [d] = lines(
      [
        buy('2020-01-15', 100, 10),
        act({ type: 'SPLIT', date: '2027-10-01', amount: 2 }),
        sell('2028-01-10', 200, 7),
      ],
      12,
    );
    expect(d!.post2027).toMatchObject({ transitionValue: 1200, deferred: 200, gain: 200 });
  });

  it('a return of capital after 30 June 2027 lowers the reset cost base, not the deferred gain', () => {
    const [d] = lines(
      [
        buy('2020-01-15', 100, 10),
        act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2027-09-01', amount: 50 }),
        sell('2028-01-10', 100, 13),
      ],
      12,
    );
    expect(d!.post2027).toMatchObject({ deferred: 200, gain: 150 });
  });

  it('with no 30 June 2027 value: Needs review, the gain from the purchase cost with no deferred part', () => {
    const [d] = lines([buy('2020-01-15', 100, 10), sell('2028-01-10', 100, 13)], null);
    expect(d!.status).toBe('needs_review');
    expect(d!.post2027).toMatchObject({ deferred: null, gain: 300 });
    expect(d!.notes.join(' ')).toMatch(/No 30 June 2027 value/);
  });

  it('a sale in a quarter whose CPI the add-on lacks is Estimated, not indexed (s 960-280)', () => {
    const [d] = lines([buy('2020-01-15', 100, 10), sell('2028-01-10', 100, 13)], 12);
    expect(d!.status).toBe('estimated');
    expect(d!.post2027).toMatchObject({ gain: 100, indexationFactor: null });
    expect(d!.notes.join(' ')).toMatch(/CPI/);
  });

  it('a sale in the September 2027 quarter needs no CPI: the factor is 1 (s 960-270(2))', () => {
    const [d] = lines([buy('2020-01-15', 100, 10), sell('2027-08-10', 100, 13)], 12);
    expect(d!.status).toBe('confirmed');
  });
});

describe('who the deemed sale reaches', () => {
  it('a super fund: no deemed sale, and the 33 1/3% discount stays (s 115-100(b))', () => {
    const [d] = lines([buy('2020-01-15', 100, 10), sell('2028-01-10', 100, 13)], 12, {
      entity: 'smsf',
    });
    expect(d!.post2027).toMatchObject({ deferred: null, gain: 300 });
    expect(d!.discountEligible).toBe(true);
    expect(d!.status).toBe('confirmed');
  });

  it('a foreign resident: no deemed sale (s 112-155(1)(d)) and no discount', () => {
    const [d] = lines([buy('2020-01-15', 100, 10), sell('2028-01-10', 100, 13)], 12, {
      residency: 'foreign_resident',
    });
    expect(d!.post2027).toMatchObject({ deferred: null, gain: 300 });
    expect(d!.discountEligible).toBe(false);
  });

  it('a pre-CGT parcel: the gain to 30 June 2027 is disregarded, the cost base reset to that value (s 112-175)', () => {
    const [d] = lines([buy('1980-03-01', 100, 2), sell('2027-09-01', 100, 50)], 40);
    expect(d!.post2027).toMatchObject({ deferred: null, transitionValue: 4000, gain: 1000 });
    expect(d!.gainOrLoss).toBe(1000);
    expect(d!.notes.join(' ')).toMatch(/s 112-175/);
  });

  it('bought from 1 July 2027: indexed after 12 months from the quarter of purchase (s 110-36(1A))', () => {
    const [d] = lines([buy('2027-08-01', 100, 10), sell('2028-09-01', 100, 13)], null, {
      cpi: { '2027-Q3': 100, '2028-Q3': 104 },
    });
    expect(d!.post2027).toMatchObject({ deferred: null, indexationFactor: 1.04 });
    expect(d!.post2027!.gain).toBeCloseTo(1300 - 1040);
  });

  it('a return of capital over the cost base after 1 July 2027 is Needs review: the reset cost base is higher (s 977-5: no deemed sale yet)', () => {
    const out = lines(
      [
        buy('2020-01-15', 100, 1),
        act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2027-09-01', amount: 150 }),
      ],
      12,
    );
    const excess = out.find((x) => x.kind === 'capital_return_excess')!;
    expect(excess.status).toBe('needs_review');
    expect(excess.post2027!.deferred).toBeNull();
  });
});

describe('the net capital gain from 1 July 2027 (s 102-5 as amended)', () => {
  const snapshot: TransitionSnapshot = {
    kind: 'transition_snapshot',
    assetId: 'VAS',
    valuePerUnitAud: 120,
    valuationSource: 'quote',
    priceDate: '2027-06-30',
    status: 'confirmed',
    updatedAt: '2027-07-01T00:00:00Z',
  };

  it('Otis (EM example 1.11): the deferred gain is discounted, the gain after 1 July 2027 is not', () => {
    const r = computeTax({
      assetDefaults: [],
      activities: [buy('2020-01-15', 1000, 100), sell('2029-03-01', 1000, 160)],
      annotations: [snapshot],
      settings: settings(),
    });
    expect(label(r, 2029, '18H')!.amountAud).toBe(60000);
    expect(label(r, 2029, '18A')!.amountAud).toBe(50000);
  });

  it('carried-forward losses reduce deferred gains first (s 102-5 step 2; EM example 1.9 without the properties)', () => {
    // Asher: rights with a $600,000 deferred gain and a $400,000 gain after 1 July 2027, shares
    // bought and sold within the year for a $12,000 gain, and a $200,000 carried loss.
    const r = computeTax({
      assetDefaults: [],
      activities: [
        buy('2002-05-01', 1000, 200, { assetId: 'RTS' }),
        sell('2030-08-01', 1000, 1200, { assetId: 'RTS' }),
        buy('2030-08-05', 1000, 38),
        sell('2030-11-05', 1000, 50),
      ],
      annotations: [{ ...snapshot, assetId: 'RTS', valuePerUnitAud: 800 }],
      settings: settings({ carriedLosses: [{ taxpayerId: 'me', fy: 2031, amountAud: 200000 }] }),
    });
    const year = r.years.find((y) => y.fy === 2031)!;
    expect(year.cgt.deferredGains).toBe(600000);
    expect(year.cgt.deferredAfterLosses).toBe(400000);
    expect(year.cgt.netCapitalGain).toBe(200000 + 400000 + 12000);
  });

  it('18H and 18A are Estimated for FY 2027/28, whose return the ATO has not published; 18V and earlier years are not', () => {
    const r = computeTax({
      assetDefaults: [],
      activities: [
        buy('2020-01-15', 100, 10),
        sell('2026-03-10', 50, 12),
        sell('2027-08-10', 50, 13),
      ],
      annotations: [{ ...snapshot, valuePerUnitAud: 12 }],
      settings: settings(),
    });
    expect(label(r, 2028, '18H')!.status).toBe('estimated');
    expect(label(r, 2028, '18A')!.status).toBe('estimated');
    expect(label(r, 2028, '18V')!.status).toBe('confirmed');
    expect(label(r, 2026, '18A')!.status).toBe('confirmed');
  });

  it('a super fund keeps its discount on a sale from 1 July 2027', () => {
    const r = computeTax({
      assetDefaults: [],
      activities: [buy('2020-01-15', 100, 10), sell('2028-01-10', 100, 13)],
      annotations: [],
      settings: settings({ taxpayers: [{ id: 'me', name: 'Fund', entity: 'smsf' }] }),
    });
    expect(label(r, 2028, '18A')!.amountAud).toBeCloseTo(200);
  });
});
