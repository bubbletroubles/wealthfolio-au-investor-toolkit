// Unrealised CGT report (design spec, "Portfolio reports" and "CGT changes from 1 July 2027").
// Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import type { PriceQuote } from './prices';
import { act, buy } from './test-helpers';
import type { EntityType, TaxActivity, Taxpayer } from './types';
import { unrealisedReport, type UnrealisedOptions } from './unrealised';

const q = (date: string, close: number): PriceQuote => ({ date, close, currency: 'AUD' });
const parcelsOf = (activities: TaxActivity[]) =>
  computeTax({ activities, annotations: [], assetDefaults: [] }).parcels;
const as = (entity: EntityType, extra: Partial<Taxpayer> = {}): UnrealisedOptions => ({
  taxpayer: { entity, ...extra },
});
const individual = as('individual');

describe('unrealisedReport: before 1 July 2027 (s 115-25, s 115-100)', () => {
  const parcels = parcelsOf([buy('2025-01-10', 100, 10, { fee: 10 }), buy('2026-06-01', 10, 12)]);

  it('applies the 50% discount only to parcels held more than 12 months (s 115-25(1), s 115-100)', () => {
    const r = unrealisedReport(parcels, { VAS: [q('2026-12-01', 13)] }, '2026-12-01', individual);
    const [old, recent] = r.rows;
    expect(old!.rule).toBe('current');
    expect(old!.costBase).toBe(1010);
    expect(old!.marketValue).toBe(1300);
    expect(old!.gain).toBe(290);
    expect(old!.discountEligibleFrom).toBe('2026-01-11');
    expect(old!.discountEligibleNow).toBe(true);
    expect(old!.estimatedTaxableGain).toBe(145);
    expect(recent!.discountEligibleNow).toBe(false);
    expect(recent!.discountEligibleFrom).toBe('2027-06-02');
    expect(recent!.estimatedTaxableGain).toBe(10);
    expect(r.totals.gain).toBe(300);
    expect(r.totals.estimatedTaxableGain).toBe(155);
    expect(r.totals.status).toBe('estimated');
  });

  it('applies 33 1/3% for a super fund and nothing for a company (s 115-100, s 115-10)', () => {
    const prices = { VAS: [q('2026-12-01', 13)] };
    expect(
      unrealisedReport(parcels, prices, '2026-12-01', as('smsf')).rows[0]!.estimatedTaxableGain,
    ).toBe(193.33);
    const company = unrealisedReport(parcels, prices, '2026-12-01', as('company')).rows[0]!;
    expect(company.estimatedTaxableGain).toBe(290);
    expect(company.discountEligibleNow).toBe(false);
  });

  it('leaves a loss undiscounted (s 102-5 step 3: the discount applies to gains only)', () => {
    const r = unrealisedReport(parcels, { VAS: [q('2026-12-01', 9)] }, '2026-12-01', individual);
    expect(r.rows[0]!.gain).toBe(-110);
    expect(r.rows[0]!.estimatedTaxableGain).toBe(-110);
  });

  it('marks a parcel Needs review when there is no price', () => {
    const r = unrealisedReport(parcels, {}, '2026-12-01', individual);
    expect(r.rows[0]!.status).toBe('needs_review');
    expect(r.rows[0]!.notes.join(' ')).toMatch(/No price/);
    expect(r.totals.status).toBe('needs_review');
  });

  it('gives a foreign-resident individual no discount (s 115-105, s 115-115)', () => {
    const r = unrealisedReport(
      parcels,
      { VAS: [q('2026-12-01', 13)] },
      '2026-12-01',
      as('individual', { residency: 'foreign_resident' }),
    );
    expect(r.rows[0]!.estimatedTaxableGain).toBe(290);
    expect(r.rows[0]!.status).toBe('estimated');
  });

  it('marks a parcel a foreign resident bought by 8 May 2012 Needs review, since part of its discount survives (s 115-115)', () => {
    const r = unrealisedReport(
      parcelsOf([buy('2010-01-10', 100, 10)]),
      { VAS: [q('2026-12-01', 13)] },
      '2026-12-01',
      as('individual', { residency: 'foreign_resident' }),
    );
    expect(r.rows[0]!.status).toBe('needs_review');
    expect(r.rows[0]!.notes.join(' ')).toMatch(/8 May 2012/);
    // The Discount column agrees with the note.
    expect(r.rows[0]!.discount).toBe('May be partial (bought by 8 May 2012)');
  });

  it('leaves out a parcel sold down to a floating-point remainder', () => {
    const [p] = parcels;
    const r = unrealisedReport(
      [{ ...p!, units: 5.5e-17 }],
      { VAS: [q('2026-12-01', 13)] },
      '2026-12-01',
      individual,
    );
    expect(r.rows).toHaveLength(0);
  });

  it('leaves out parcels bought after the date', () => {
    const r = unrealisedReport(parcels, { VAS: [q('2026-03-01', 11)] }, '2026-03-01', individual);
    expect(r.rows).toHaveLength(1);
  });
});

describe('unrealisedReport: from 1 July 2027 (Treasury Laws Amendment (Tax Reform No. 1) Act 2026)', () => {
  // 100 units, cost base 1010; 30 June 2027 close 15 (value 1500).
  const held = parcelsOf([buy('2025-01-10', 100, 10, { fee: 10 })]);
  const prices = (close: number, on: string) => ({ VAS: [q('2027-06-30', 15), q(on, close)] });

  it('splits a parcel held at 30 June 2027 into a deferred gain that keeps the discount and a post-2027 gain that does not (s 112-155, s 112-160)', () => {
    const row = unrealisedReport(held, prices(16, '2027-08-15'), '2027-08-15', individual).rows[0]!;
    expect(row.rule).toBe('deemed_sale');
    expect(row.deferredGain).toBe(490);
    expect(row.post2027Gain).toBe(100);
    expect(row.estimatedTaxableGain).toBe(345); // 490 x 50% + 100
    // In the September 2027 quarter the indexation factor is 1 (s 960-270(2)), so nothing is missing.
    expect(row.status).toBe('estimated');
  });

  it('indexes the 30 June 2027 value, and takes a later return of capital off unindexed (s 960-275(1B))', () => {
    const withReturn = parcelsOf([
      buy('2025-01-10', 100, 10, { fee: 10 }),
      act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2027-08-01', amount: 100 }),
    ]);
    const cpi = { '2027-Q3': 100, '2028-Q1': 110 };
    const row = unrealisedReport(
      withReturn,
      { VAS: [q('2027-06-30', 10), q('2028-03-01', 15)] },
      '2028-03-01',
      { ...individual, cpi },
    ).rows[0]!;
    // 1500 - (1000 x 1.1 - 100), not 1500 - (1000 - 100) x 1.1.
    expect(row.post2027Gain).toBe(500);
    expect(row.notes.join(' ')).not.toMatch(/not indexed/);
  });

  it('notes the post-2027 gain is not indexed while the CPI for the quarter is not in the add-on (s 110-36(1A), s 960-280)', () => {
    const row = unrealisedReport(held, prices(16, '2028-03-01'), '2028-03-01', individual).rows[0]!;
    expect(row.estimatedTaxableGain).toBe(345);
    expect(row.status).toBe('estimated');
    expect(row.notes.join(' ')).toMatch(/not indexed/);
  });

  it('gives a foreign resident no indexation, so nothing is missing (Bills Digest No. 67, 2025-26)', () => {
    const opts = as('individual', { residency: 'foreign_resident' });
    const row = unrealisedReport(held, prices(16, '2028-03-01'), '2028-03-01', opts).rows[0]!;
    expect(row.status).toBe('estimated');
  });

  it('gives a foreign-resident individual no deemed sale and no discount (s 112-155(1)(d), s 115-105)', () => {
    const opts = as('individual', { residency: 'foreign_resident' });
    const row = unrealisedReport(held, prices(16, '2027-08-15'), '2027-08-15', opts).rows[0]!;
    expect(row.deferredGain).toBeNull();
    expect(row.estimatedTaxableGain).toBe(590);
    expect(row.discountEligibleNow).toBe(false);
  });

  it('gives a foreign-resident trust no discount from 1 July 2027 either (s 115-100(ab))', () => {
    const opts = as('trust', { residency: 'foreign_resident' });
    const row = unrealisedReport(held, prices(16, '2027-08-15'), '2027-08-15', opts).rows[0]!;
    expect(row.rule).toBe('foreign_resident');
    expect(row.estimatedTaxableGain).toBe(590);
    expect(row.discountEligibleNow).toBe(false);
  });

  it('uses the 30 June 2027 value saved in the Parcels tab before the price history (s 112-155)', () => {
    const row = unrealisedReport(held, prices(16, '2027-08-15'), '2027-08-15', {
      ...individual,
      transitionValues: { VAS: { valuePerUnitAud: 14, status: 'confirmed' } },
    }).rows[0]!;
    expect(row.deferredGain).toBe(390);
    expect(row.post2027Gain).toBe(200);
    expect(row.estimatedTaxableGain).toBe(395);
  });

  it('applies a post-2027 loss to the deferred gain first, then the discount (s 102-5 steps 1 and 5, s 100-40(2))', () => {
    const row = unrealisedReport(held, prices(13, '2028-03-01'), '2028-03-01', individual).rows[0]!;
    expect(row.deferredGain).toBe(490);
    expect(row.post2027Gain).toBe(-200);
    expect(row.estimatedTaxableGain).toBe(145); // (490 - 200) x 50%
    expect(row.status).toBe('estimated'); // losses are never indexed
  });

  it('gives no discount and marks Needs review when there is no 30 June 2027 value (Subdiv 112-E)', () => {
    const row = unrealisedReport(held, { VAS: [q('2027-08-15', 16)] }, '2027-08-15', individual)
      .rows[0]!;
    expect(row.deferredGain).toBeNull();
    expect(row.estimatedTaxableGain).toBe(590);
    expect(row.status).toBe('needs_review');
    expect(row.notes.join(' ')).toMatch(/30 June 2027 value/);
  });

  it('still has a deemed sale for a parcel held under 12 months, its deferred gain not discounted (s 112-155(1), s 112-160(3)(c))', () => {
    const recent = parcelsOf([buy('2027-03-01', 10, 10)]);
    const quotes = { VAS: [q('2027-06-30', 11), q('2027-09-01', 12)] };
    const row = unrealisedReport(recent, quotes, '2027-09-01', individual).rows[0]!;
    expect(row.rule).toBe('deemed_sale');
    expect(row.deferredGain).toBe(10);
    expect(row.post2027Gain).toBe(10);
    expect(row.estimatedTaxableGain).toBe(20);
    expect(row.discountEligibleNow).toBe(false);
    expect(row.status).toBe('estimated');
  });

  it('gives a parcel bought from 1 July 2027 no discount, indexed only after 12 months (s 115-100, s 114-10)', () => {
    const later = parcelsOf([buy('2027-08-01', 10, 10)]);
    const young = unrealisedReport(later, { VAS: [q('2028-03-01', 12)] }, '2028-03-01', individual)
      .rows[0]!;
    expect(young.rule).toBe('post_2027_purchase');
    expect(young.estimatedTaxableGain).toBe(20);
    expect(young.status).toBe('estimated');
    const old = unrealisedReport(later, { VAS: [q('2028-09-01', 12)] }, '2028-09-01', individual)
      .rows[0]!;
    expect(old.estimatedTaxableGain).toBe(20);
    expect(old.status).toBe('estimated');
    expect(old.notes.join(' ')).toMatch(/not indexed/);
  });

  it('keeps the 33 1/3% discount for a super fund with no end date (s 115-100(b))', () => {
    const row = unrealisedReport(
      held,
      prices(16, '2028-03-01'),
      '2028-03-01',
      as('super_member_direct'),
    ).rows[0]!;
    expect(row.rule).toBe('current');
    expect(row.estimatedTaxableGain).toBe(393.33); // 590 x 2/3
    expect(row.status).toBe('estimated');
  });

  it('leaves a company unchanged: no discount, no deemed sale (s 115-10, Bills Digest No. 67, 2025-26)', () => {
    const row = unrealisedReport(held, prices(16, '2028-03-01'), '2028-03-01', as('company'))
      .rows[0]!;
    expect(row.rule).toBe('current');
    expect(row.estimatedTaxableGain).toBe(590);
  });

  it('applies the deemed sale to a trust as well as an individual (s 112-165)', () => {
    const row = unrealisedReport(held, prices(16, '2027-08-15'), '2027-08-15', as('trust'))
      .rows[0]!;
    expect(row.rule).toBe('deemed_sale');
    expect(row.estimatedTaxableGain).toBe(345);
  });
});

describe('unrealisedReport: pre-CGT parcels, bought before 20 September 1985 (s 149-10)', () => {
  // 100 units bought in 1980 for 1000; 30 June 2027 close 15 (value 1500).
  const old = parcelsOf([buy('1980-03-01', 100, 10)]);
  const prices = (close: number, on: string) => ({ VAS: [q('2027-06-30', 15), q(on, close)] });

  it('disregards the gain before 1 July 2027 (s 104-10(5)), noting CGT event K6 (s 104-230(9))', () => {
    const row = unrealisedReport(old, { VAS: [q('2026-12-01', 16)] }, '2026-12-01', individual)
      .rows[0]!;
    expect(row.rule).toBe('pre_cgt');
    expect(row.gain).toBe(600);
    expect(row.estimatedTaxableGain).toBe(0);
    expect(row.discountEligibleNow).toBe(false);
    expect(row.status).toBe('estimated');
    expect(row.notes.join(' ')).toMatch(/K6/);
  });

  it('from 1 July 2027 counts only the gain after the reset to the 30 June 2027 value (s 112-175(2), (3)(a))', () => {
    const row = unrealisedReport(old, prices(16, '2027-08-15'), '2027-08-15', individual).rows[0]!;
    expect(row.rule).toBe('pre_cgt');
    expect(row.deferredGain).toBeNull();
    expect(row.post2027Gain).toBe(100); // 1600 - 1500, not 1600 - 1000
    expect(row.estimatedTaxableGain).toBe(100);
    expect(row.discountEligibleNow).toBe(false);
    expect(row.status).toBe('estimated');
  });

  it('counts 12 months from the 1 July 2027 reacquisition: a super fund gets 33 1/3% after then (s 112-175 note 4, s 115-100(b))', () => {
    const early = unrealisedReport(old, prices(16, '2028-03-01'), '2028-03-01', as('smsf'))
      .rows[0]!;
    expect(early.estimatedTaxableGain).toBe(100);
    expect(early.discountEligibleFrom).toBe('2028-07-02');
    const later = unrealisedReport(old, prices(16, '2028-08-01'), '2028-08-01', as('smsf'))
      .rows[0]!;
    expect(later.discountEligibleNow).toBe(true);
    expect(later.estimatedTaxableGain).toBe(66.67);
  });

  it('gives an individual no discount from 1 July 2027 and notes the CPI it lacks for indexation (s 115-100 as amended, s 110-36(1A))', () => {
    const row = unrealisedReport(old, prices(16, '2028-08-01'), '2028-08-01', individual).rows[0]!;
    expect(row.estimatedTaxableGain).toBe(100);
    expect(row.status).toBe('estimated');
    expect(row.notes.join(' ')).toMatch(/not indexed/);
  });

  it('is Needs review without a 30 June 2027 value, since the reset cost base is unknown (s 112-175(3))', () => {
    const row = unrealisedReport(old, { VAS: [q('2027-08-15', 16)] }, '2027-08-15', individual)
      .rows[0]!;
    expect(row.post2027Gain).toBeNull();
    expect(row.status).toBe('needs_review');
    expect(row.notes.join(' ')).toMatch(/s 112-175/);
  });

  it('values the units held at 30 June 2027 when a split came later (s 112-25)', () => {
    const split = parcelsOf([
      buy('1980-03-01', 100, 10),
      act({ type: 'SPLIT', date: '2028-03-01', amount: 2 }),
    ]);
    const row = unrealisedReport(split, prices(8, '2028-08-01'), '2028-08-01', as('company'))
      .rows[0]!;
    expect(row.units).toBe(200);
    expect(row.post2027Gain).toBe(100); // 200 x 8 - 100 x 15
  });

  it('lowers the reset cost base by the whole of a later return of capital, though the 1980 cost stopped it at nil: cost $100, 30 June 2027 value $1,000, $200 returned, value $1,100 gives $300 (s 112-175)', () => {
    const returned = parcelsOf([
      buy('1980-03-01', 100, 1),
      act({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2027-09-01', amount: 200 }),
    ]);
    const row = unrealisedReport(
      returned,
      { VAS: [q('2027-06-30', 10), q('2027-10-15', 11)] },
      '2027-10-15',
      individual,
    ).rows[0]!;
    expect(row.post2027Gain).toBe(300); // 1100 - (1000 - 200)
    expect(row.estimatedTaxableGain).toBe(300);
  });

  it('adds no foreign resident note about 8 May 2012, since the gain to 30 June 2027 is disregarded anyway', () => {
    const opts = as('individual', { residency: 'foreign_resident' });
    const row = unrealisedReport(old, { VAS: [q('2026-12-01', 16)] }, '2026-12-01', opts).rows[0]!;
    expect(row.status).toBe('estimated');
    expect(row.notes.join(' ')).not.toMatch(/8 May 2012/);
  });
});

describe('unrealisedReport: status', () => {
  it('is no more certain than the cost base adjustments in the parcel', () => {
    const [p] = parcelsOf([buy('2025-01-10', 100, 10)]);
    const adjusted = {
      ...p!,
      adjustments: [
        // As the engine makes one: a Needs review figure always says why.
        {
          activityId: 'x',
          date: '2026-06-30',
          amountAud: 10,
          status: 'needs_review' as const,
          reasons: [{ kind: 'no_fix' as const, message: 'Checked by hand.' }],
        },
      ],
    };
    const row = unrealisedReport(
      [adjusted],
      { VAS: [q('2026-12-01', 13)] },
      '2026-12-01',
      individual,
    ).rows[0]!;
    expect(row.status).toBe('needs_review');
  });
});
