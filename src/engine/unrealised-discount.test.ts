// The Unrealised CGT report by purchase date and report date, across the change on 1 July 2027
// (design spec, "Portfolio reports" and "CGT changes from 1 July 2027"). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import type { PriceQuote } from './prices';
import { buy } from './test-helpers';
import type { EntityType, IsoDate, Taxpayer } from './types';
import { unrealisedReport } from './unrealised';

type Who = Pick<Taxpayer, 'entity' | 'residency'>;
const individual: Who = { entity: 'individual' };
const as = (entity: EntityType): Who => ({ entity });
const foreign = (entity: EntityType): Who => ({ entity, residency: 'foreign_resident' });

const q = (date: IsoDate, close: number): PriceQuote => ({ date, close, currency: 'AUD' });
/**
 * 100 units bought at $10 (cost $1,000): worth $12 before 30 June 2027, $15 that day, $18 after.
 * So the gain is $200, then $500, then $800 ($500 to 30 June 2027 and $300 after it).
 */
const priceOn = (date: IsoDate) => (date < '2027-06-30' ? 12 : date === '2027-06-30' ? 15 : 18);
/** Synthetic index numbers: 1.02 by the December 2027 quarter, 1.04 by September 2028. */
const cpi = { '2027-Q3': 100, '2027-Q4': 102, '2028-Q1': 103, '2028-Q2': 103.5, '2028-Q3': 104 };

const reportOn = (
  bought: IsoDate,
  asOf: IsoDate,
  taxpayer: Who = individual,
  quotes = [q('2027-06-30', 15), q(asOf, priceOn(asOf))],
) => {
  const parcels = computeTax({
    activities: [buy(bought, 100, 10, { id: 'b1' })],
    annotations: [],
    assetDefaults: [],
  }).parcels;
  const prices = { VAS: quotes.sort((a, b) => a.date.localeCompare(b.date)) };
  return unrealisedReport(parcels, prices, asOf, { taxpayer, cpi }).rows;
};
const rowOn = (...args: Parameters<typeof reportOn>) => reportOn(...args)[0]!;

const TO_JUNE = 'Gain to 30 June 2027';
const INDEXED = 'Indexed instead';

/** Bought, report date, what the discount covers, gain to 30 June 2027, gain after, taxable. */
type Case = [IsoDate, IsoDate, string, number | null, number | null, number];

describe('an individual, before 1 July 2027: half of any gain held 12 months (s 115-25(1), s 115-100)', () => {
  it.each<Case>([
    // Long held.
    ['2025-01-10', '2026-12-26', 'Eligible', null, null, 100],
    ['2025-01-10', '2027-06-30', 'Eligible', null, null, 250],
    // The last purchase to reach 12 months under the current rules: one day, 30 June 2027.
    ['2026-06-29', '2026-12-26', 'From 2027-06-30', null, null, 200],
    ['2026-06-29', '2027-06-29', 'From 2027-06-30', null, null, 200],
    ['2026-06-29', '2027-06-30', 'Eligible', null, null, 250],
    // Every later one reaches 12 months from 1 July 2027, so its date covers only part.
    ['2026-06-30', '2026-12-26', `${TO_JUNE}, from 2027-07-01`, null, null, 200],
    ['2026-06-30', '2027-06-30', `${TO_JUNE}, from 2027-07-01`, null, null, 500],
    ['2026-07-01', '2026-12-26', `${TO_JUNE}, from 2027-07-02`, null, null, 200],
    ['2026-07-01', '2027-06-30', `${TO_JUNE}, from 2027-07-02`, null, null, 500],
    ['2026-07-02', '2026-12-26', `${TO_JUNE}, from 2027-07-03`, null, null, 200],
    ['2026-07-02', '2027-06-30', `${TO_JUNE}, from 2027-07-03`, null, null, 500],
    ['2026-07-30', '2026-12-26', `${TO_JUNE}, from 2027-07-31`, null, null, 200],
    ['2026-07-30', '2027-06-30', `${TO_JUNE}, from 2027-07-31`, null, null, 500],
    ['2026-12-26', '2026-12-26', `${TO_JUNE}, from 2027-12-27`, null, null, 200],
    ['2026-12-26', '2027-06-30', `${TO_JUNE}, from 2027-12-27`, null, null, 500],
    ['2027-06-30', '2027-06-30', `${TO_JUNE}, from 2028-07-01`, null, null, 500],
  ])('bought %s, reported %s: %s', (bought, asOf, discount, deferred, after, taxable) => {
    const r = rowOn(bought, asOf);
    expect(r).toMatchObject({
      rule: 'current',
      discount,
      discountEligibleNow: discount === 'Eligible',
      deferredGain: deferred,
      post2027Gain: after,
      estimatedTaxableGain: taxable,
      status: 'estimated',
    });
  });
});

describe('an individual, from 1 July 2027, bought before it: deemed sale at 30 June 2027 (s 112-155), discounted (s 112-160(3)(c)) and indexed (s 114-10(9)) once held 12 months', () => {
  it.each<Case>([
    // Held 12 months already, or on the day: 500 / 2 + 300, the same quarter so not indexed.
    ['2025-01-10', '2027-07-01', TO_JUNE, 500, 300, 550],
    ['2026-06-29', '2027-07-01', TO_JUNE, 500, 300, 550],
    ['2026-06-30', '2027-07-01', TO_JUNE, 500, 300, 550],
    // The first anniversary, and the day after it.
    ['2026-07-01', '2027-07-01', `${TO_JUNE}, from 2027-07-02`, 500, 300, 800],
    ['2026-07-01', '2027-07-02', TO_JUNE, 500, 300, 550],
    ['2026-07-02', '2027-07-01', `${TO_JUNE}, from 2027-07-03`, 500, 300, 800],
    ['2026-07-02', '2027-07-02', `${TO_JUNE}, from 2027-07-03`, 500, 300, 800],
    ['2026-07-02', '2027-07-03', TO_JUNE, 500, 300, 550],
    ['2026-07-30', '2027-07-01', `${TO_JUNE}, from 2027-07-31`, 500, 300, 800],
    ['2026-07-30', '2027-07-30', `${TO_JUNE}, from 2027-07-31`, 500, 300, 800],
    ['2026-07-30', '2027-07-31', TO_JUNE, 500, 300, 550],
    // From the December 2027 quarter: 1,800 - 1,500 x 1.02 = 270 after.
    ['2026-12-26', '2027-12-26', `${TO_JUNE}, from 2027-12-27`, 500, 300, 800],
    ['2026-12-26', '2027-12-27', TO_JUNE, 500, 270, 520],
    // Bought on the last day: the same rules, 12 months later. 1,800 - 1,500 x 1.04 = 240 after.
    ['2027-06-30', '2027-07-01', `${TO_JUNE}, from 2028-07-01`, 500, 300, 800],
    ['2027-06-30', '2028-06-30', `${TO_JUNE}, from 2028-07-01`, 500, 300, 800],
    ['2027-06-30', '2028-07-01', TO_JUNE, 500, 240, 490],
    // Every earlier purchase, a year on.
    ['2026-06-30', '2028-07-01', TO_JUNE, 500, 240, 490],
    ['2026-07-01', '2028-07-01', TO_JUNE, 500, 240, 490],
    ['2026-07-02', '2028-07-01', TO_JUNE, 500, 240, 490],
    ['2026-07-30', '2028-07-01', TO_JUNE, 500, 240, 490],
  ])('bought %s, reported %s: %s', (bought, asOf, discount, deferred, after, taxable) => {
    const r = rowOn(bought, asOf);
    expect(r).toMatchObject({
      rule: 'deemed_sale',
      discount,
      discountEligibleNow: discount === TO_JUNE,
      deferredGain: deferred,
      post2027Gain: after,
      estimatedTaxableGain: taxable,
      status: 'estimated',
    });
  });
});

describe('an individual, bought from 1 July 2027: no discount (s 115-100), indexed once held 12 months (s 110-36(1A), s 114-10)', () => {
  it.each<Case>([
    ['2027-07-01', '2027-07-01', INDEXED, null, null, 800],
    ['2027-07-01', '2028-07-01', INDEXED, null, null, 800],
    // 1,800 - 1,000 x 1.04.
    ['2027-07-01', '2028-07-02', INDEXED, null, null, 760],
    ['2027-07-02', '2027-07-02', INDEXED, null, null, 800],
    ['2027-07-02', '2028-07-02', INDEXED, null, null, 800],
    ['2027-07-02', '2028-07-03', INDEXED, null, null, 760],
  ])('bought %s, reported %s: %s', (bought, asOf, discount, deferred, after, taxable) => {
    expect(rowOn(bought, asOf)).toMatchObject({
      rule: 'post_2027_purchase',
      discount,
      discountEligibleNow: false,
      deferredGain: deferred,
      post2027Gain: after,
      estimatedTaxableGain: taxable,
    });
  });
});

describe('a parcel bought after the report date', () => {
  it.each([
    ['2026-07-01', '2026-06-30'],
    ['2026-07-02', '2026-07-01'],
    ['2027-07-01', '2027-06-30'],
    ['2027-07-02', '2027-07-01'],
  ])('bought %s, reported %s: not listed', (bought, asOf) => {
    expect(reportOn(bought, asOf)).toEqual([]);
  });
});

describe('a super fund keeps its third off, on the whole gain, with no end date (s 115-100(b))', () => {
  it.each<[IsoDate, IsoDate, string, number]>([
    ['2026-06-30', '2026-12-26', 'From 2027-07-01', 200],
    ['2026-06-30', '2027-07-01', 'Eligible', 533.33],
    ['2026-07-01', '2027-07-01', 'From 2027-07-02', 800],
    ['2026-07-01', '2027-07-02', 'Eligible', 533.33],
    ['2026-07-02', '2027-07-02', 'From 2027-07-03', 800],
    ['2026-07-02', '2027-07-03', 'Eligible', 533.33],
    ['2026-07-30', '2027-07-30', 'From 2027-07-31', 800],
    ['2026-07-30', '2027-07-31', 'Eligible', 533.33],
    ['2027-06-30', '2028-06-30', 'From 2028-07-01', 800],
    ['2027-06-30', '2028-07-01', 'Eligible', 533.33],
    ['2027-07-01', '2028-07-01', 'From 2028-07-02', 800],
    ['2027-07-01', '2028-07-02', 'Eligible', 533.33],
    ['2027-07-02', '2028-07-02', 'From 2028-07-03', 800],
    ['2027-07-02', '2028-07-03', 'Eligible', 533.33],
  ])('bought %s, reported %s: %s', (bought, asOf, discount, taxable) => {
    expect(rowOn(bought, asOf, as('smsf'))).toMatchObject({
      rule: 'current',
      discount,
      discountEligibleNow: discount === 'Eligible',
      deferredGain: null,
      estimatedTaxableGain: taxable,
    });
  });
});

describe('taxpayers with no discount are never given a date for one', () => {
  const dates: [IsoDate, IsoDate, number][] = [
    ['2025-01-10', '2026-12-26', 200],
    ['2026-06-30', '2026-12-26', 200],
    ['2026-07-01', '2027-07-02', 800],
    ['2026-07-02', '2027-07-03', 800],
    ['2026-07-30', '2027-07-31', 800],
    ['2027-06-30', '2028-07-01', 800],
    ['2027-07-01', '2028-07-02', 800],
    ['2027-07-02', '2028-07-03', 800],
  ];

  it.each(dates)('a company, bought %s, reported %s (s 115-10)', (bought, asOf, taxable) => {
    expect(rowOn(bought, asOf, as('company'))).toMatchObject({
      discount: 'None',
      discountEligibleNow: false,
      estimatedTaxableGain: taxable,
    });
  });

  it.each(dates)(
    'a foreign-resident individual, bought %s, reported %s: no deemed sale or indexation either (s 115-105, s 112-155(1)(d))',
    (bought, asOf, taxable) => {
      expect(rowOn(bought, asOf, foreign('individual'))).toMatchObject({
        discount: 'None',
        discountEligibleNow: false,
        deferredGain: null,
        estimatedTaxableGain: taxable,
      });
    },
  );
});

describe('trusts', () => {
  it('a resident trust is worded and taxed as an individual (s 112-165)', () => {
    for (const [bought, asOf] of [
      ['2026-07-01', '2026-12-26'],
      ['2026-07-01', '2027-07-02'],
      ['2027-07-02', '2028-07-03'],
    ] as const)
      expect(rowOn(bought, asOf, as('trust'))).toEqual(rowOn(bought, asOf));
  });

  it('a foreign-resident trust loses the discount from 1 July 2027 (s 115-100(ab))', () => {
    const trust = foreign('trust');
    expect(rowOn('2026-06-29', '2027-06-30', trust).discount).toBe('Eligible');
    expect(rowOn('2026-06-30', '2027-06-30', trust).discount).toBe('None from 1 July 2027');
    expect(rowOn('2026-06-29', '2027-07-01', trust)).toMatchObject({
      discount: 'None from 1 July 2027',
      estimatedTaxableGain: 800,
    });
  });
});

describe('when the 30 June 2027 value decides whether there is a gain to discount (s 112-160)', () => {
  it('no gain to 30 June 2027: no discount to come, before or after 12 months', () => {
    // $8 on 30 June 2027: a $200 loss to then, and 1,800 - 800 = $1,000 after.
    const at = (asOf: IsoDate) =>
      rowOn('2026-07-30', asOf, individual, [q('2027-06-30', 8), q(asOf, 18)]);
    for (const asOf of ['2027-07-30', '2027-07-31'])
      expect(at(asOf)).toMatchObject({
        discount: 'None (no gain to 30 June 2027)',
        discountEligibleNow: false,
        deferredGain: -200,
        post2027Gain: 1000,
        estimatedTaxableGain: 800,
      });
  });

  it.each(['2026-07-30', '1980-03-01'])(
    'bought %s with no 30 June 2027 value: says it needs one, and is Needs review',
    (bought) => {
      const r = rowOn(bought, '2027-08-15', individual, [q('2027-08-15', 18)]);
      expect(r.discount).toBe('Needs the 30 June 2027 value');
      expect(r.status).toBe('needs_review');
    },
  );
});

describe('a pre-CGT parcel (bought before 20 September 1985)', () => {
  it('needs no discount before 1 July 2027, since its gain is disregarded (s 104-10(5))', () => {
    expect(rowOn('1980-03-01', '2026-12-26')).toMatchObject({
      discount: 'Not needed (pre-CGT)',
      estimatedTaxableGain: 0,
    });
  });

  it('from 1 July 2027 an individual counts only the gain from the reset, with no discount (s 112-175)', () => {
    expect(rowOn('1980-03-01', '2027-07-01')).toMatchObject({
      discount: 'Reset at 30 June 2027',
      estimatedTaxableGain: 300,
    });
  });

  it('a super fund gets the discount 12 months after the reset (s 112-175, s 115-100(b))', () => {
    expect(rowOn('1980-03-01', '2028-07-01', as('smsf'))).toMatchObject({
      discount: 'From 2028-07-02',
      estimatedTaxableGain: 300,
    });
    expect(rowOn('1980-03-01', '2028-07-02', as('smsf'))).toMatchObject({
      discount: 'Eligible',
      estimatedTaxableGain: 200,
    });
  });
});
