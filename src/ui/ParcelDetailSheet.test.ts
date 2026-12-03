// The parcel detail sheet and Parcels page wording (design spec, "Parcel management"). Synthetic dates only.
import { describe, expect, it } from 'vitest';
import { discountToday } from './ParcelDetailSheet';

describe('whether a sale today gets the CGT discount (s 115-25(1); none from 1 July 2027)', () => {
  it('held over 12 months before 1 July 2027: eligible', () => {
    expect(discountToday('2020-01-10', '2026-12-03').short).toBe('Eligible');
  });

  it('not yet 12 months, reaching it before 1 July 2027: eligible from the day after the anniversary', () => {
    expect(discountToday('2026-03-10', '2026-12-03')).toMatchObject({ short: 'From 2027-03-11' });
  });

  it('reaching 12 months only from 1 July 2027: never eligible under the current rules', () => {
    const d = discountToday('2026-09-01', '2026-12-03');
    expect(d.short).toBe('New rules from 1 July 2027');
    expect(d.sentence).toContain('2027-09-02');
  });

  it('on or after 1 July 2027, even a parcel held for years is under the new rules, not eligible', () => {
    expect(discountToday('2020-01-10', '2027-07-01').short).toBe('New rules from 1 July 2027');
  });
});
