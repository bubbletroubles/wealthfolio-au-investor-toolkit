// The indexation factor for CGT events from 1 July 2027 (ITAA 1997 s 960-270, s 960-275(1B)
// and (5), s 960-280). Index numbers are synthetic.
import { describe, expect, it } from 'vitest';
import { cpiQuarter, indexationFactor, indexedCostBase } from './cpi';

describe('the indexation factor (s 960-275(1B))', () => {
  it('names quarters by calendar year: August 2030 is the quarter ending 30 September 2030 (EM example 1.7)', () => {
    expect(cpiQuarter('2030-08-15')).toBe('2030-Q3');
    expect(cpiQuarter('2031-02-01')).toBe('2031-Q1');
  });

  it('is the index for the quarter of the event over the one the expenditure was incurred in', () => {
    expect(
      indexationFactor('2027-07-01', '2028-01-10', { '2027-Q3': 100, '2028-Q1': 104 }),
    ).toEqual({ factor: 1.04, known: true });
  });

  it('is worked to 3 decimal places, rounding up from a 5 in the fourth (s 960-275(5))', () => {
    const cpi = { '2027-Q3': 100, '2027-Q4': 110.25, '2028-Q1': 110.249 };
    expect(indexationFactor('2027-07-01', '2027-11-01', cpi).factor).toBe(1.103);
    expect(indexationFactor('2027-07-01', '2028-02-01', cpi).factor).toBe(1.102);
  });

  it('is 1 in the same quarter, or when prices fell: nothing is indexed (s 960-270(2))', () => {
    expect(indexationFactor('2027-07-01', '2027-09-30', {})).toEqual({ factor: 1, known: true });
    expect(indexationFactor('2027-07-01', '2028-01-10', { '2027-Q3': 100, '2028-Q1': 99 })).toEqual(
      { factor: 1, known: true },
    );
  });

  it('is unknown while the ABS has not published a quarter it needs', () => {
    expect(indexationFactor('2027-07-01', '2028-01-10', { '2027-Q3': 100 })).toEqual({
      factor: 1,
      known: false,
      // Named, for the Needs data item (cpi-missing.ts).
      missing: '2028-Q1',
    });
  });
});

describe('units that cost nothing (s 960-275(1B))', () => {
  it('wait on no figure, even with a rounding residue left of their cost', () => {
    const r = indexedCostBase(1e-15, '2027-07-05', [], '2028-08-10', true, {});
    expect(r.missing).toBeUndefined();
  });
});
