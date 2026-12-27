// What the discount covers, as the Parcels page, Unrealised CGT report and CSVs word it (design spec, "Parcel management"). Synthetic dates only.
import { describe, expect, it } from 'vitest';
import { cgtRulesFor } from './cgt-2027';
import { discountToday } from './discount-wording';

describe('whether a sale today gets the CGT discount (s 115-25(1); from 1 July 2027 only on the deferred gain, s 112-160)', () => {
  it('held over 12 months before 1 July 2027: eligible', () => {
    expect(discountToday('2020-01-10', '2026-12-03').short).toBe('Eligible');
  });

  it('not yet 12 months, reaching it before 1 July 2027: eligible from the day after the anniversary', () => {
    expect(discountToday('2026-03-10', '2026-12-03')).toMatchObject({ short: 'From 2027-03-11' });
  });

  it('reaching 12 months only from 1 July 2027: the discount on the gain to 30 June 2027, from then', () => {
    const d = discountToday('2026-09-01', '2026-12-03');
    expect(d.short).toBe('Gain to 30 June 2027, from 2027-09-02');
    expect(d.sentence).toContain('indexed instead');
  });

  it('on or after 1 July 2027, a parcel held for years: the discount on the gain to 30 June 2027 only', () => {
    expect(discountToday('2020-01-10', '2027-07-01').short).toBe('Gain to 30 June 2027');
  });

  it('bought from 1 July 2027: indexed instead of the discount (s 110-36(1A))', () => {
    expect(discountToday('2027-08-01', '2029-01-01').short).toBe('Indexed instead');
  });
});

describe('the discount guidance follows the taxpayer (cgtRulesFor; s 115-100, s 112-155(1)(d), s 112-175)', () => {
  it('a super fund keeps the discount on a parcel bought from 1 July 2027, with no indexation (s 115-100(b))', () => {
    const d = discountToday('2027-08-01', '2029-01-01', cgtRulesFor({ entity: 'smsf' }));
    expect(d.short).toBe('Eligible');
  });

  it('a super fund keeps it on a parcel held at 30 June 2027 too: no deferred gain', () => {
    expect(discountToday('2020-01-10', '2027-07-01', cgtRulesFor({ entity: 'smsf' })).short).toBe(
      'Eligible',
    );
  });

  it('a company has no discount (s 115-10)', () => {
    expect(
      discountToday('2020-01-10', '2028-01-01', cgtRulesFor({ entity: 'company' })).short,
    ).toBe('None');
  });

  it('a foreign-resident trust gets no discount and no indexation from 1 July 2027 (s 115-100, s 112-155(1)(d))', () => {
    const rules = cgtRulesFor({ entity: 'trust', residency: 'foreign_resident' });
    expect(discountToday('2020-01-10', '2026-12-03', rules).short).toBe('Eligible');
    expect(discountToday('2020-01-10', '2028-01-01', rules).short).toBe('None from 1 July 2027');
  });

  it('a foreign-resident individual: none, except that part can survive on a parcel bought by 8 May 2012, before and after 1 July 2027 (s 115-100(c), s 115-115)', () => {
    const rules = cgtRulesFor({ entity: 'individual', residency: 'foreign_resident' });
    for (const today of ['2026-12-26', '2027-07-01']) {
      expect(discountToday('2012-05-08', today, rules).short).toBe(
        'May be partial (bought by 8 May 2012)',
      );
      expect(discountToday('2012-05-09', today, rules).short).toBe('None');
    }
    // A company bought it that early too, but has no discount to keep (s 115-10).
    expect(
      discountToday('2012-05-08', '2026-12-26', cgtRulesFor({ entity: 'company' })).short,
    ).toBe('None');
  });

  it('a pre-CGT parcel: no discount needed before 1 July 2027, then reset, its gain to then disregarded (s 112-175)', () => {
    expect(discountToday('1980-03-01', '2026-12-03').short).toBe('Not needed (pre-CGT)');
    const d = discountToday('1980-03-01', '2027-09-01');
    expect(d.short).toBe('Reset at 30 June 2027');
    expect(d.sentence).toContain('disregarded');
    expect(d.sentence).not.toMatch(/discount/);
  });

  it("a super fund's pre-CGT parcel counts its 12 months from the reset on 1 July 2027 (s 112-175, s 115-25(1))", () => {
    const fund = cgtRulesFor({ entity: 'smsf' });
    expect(discountToday('1980-03-01', '2027-07-01', fund).short).toBe('From 2028-07-02');
    expect(discountToday('1980-03-01', '2028-07-01', fund).short).toBe('From 2028-07-02');
    expect(discountToday('1980-03-01', '2028-07-02', fund).short).toBe('Eligible');
  });
});
