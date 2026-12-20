// The parcel detail sheet and Parcels page wording (design spec, "Parcel management"). Synthetic dates only.
import { describe, expect, it } from 'vitest';
import { discountToday } from './ParcelDetailSheet';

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
