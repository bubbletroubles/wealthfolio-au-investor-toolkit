import { describe, expect, it } from 'vitest';
import { addYears, daysBetween, fyLabel, fyOf, fyRange } from './dates';
import { discountTest, requiresPost2027Rules } from './discount';

describe('financial year (Income Tax Assessment Act 1936 s 6: year of income ends 30 June)', () => {
  it('30 June belongs to the year ending that day, 1 July to the next', () => {
    expect(fyOf('2026-06-30')).toBe(2026);
    expect(fyOf('2026-07-01')).toBe(2027);
  });
  it('honours a calendar tax year start (Wealthfolio taxYearStart 01-01)', () => {
    expect(fyOf('2026-12-31', '01-01')).toBe(2026);
  });
  it('gives the first and last day of the year', () => {
    expect(fyRange(2026)).toEqual({ start: '2025-07-01', end: '2026-06-30' });
    expect(fyLabel(2026)).toBe('FY 2025/26');
  });
  it('counts days across a leap year', () => {
    expect(daysBetween('2024-01-01', '2025-01-01')).toBe(366);
    expect(addYears('2024-02-29', 1)).toBe('2025-02-28');
  });
});

describe('12-month discount test (ITAA 1997 s 115-25(1); ATO excludes acquisition and disposal days)', () => {
  it('sale on the first anniversary (day 365) is not eligible', () => {
    const t = discountTest('2023-01-03', '2024-01-03');
    expect(t.eligible).toBe(false);
    expect(t.heldDays).toBe(365);
  });
  it('sale the day after the anniversary (day 366) is eligible (ATO: acquired 3 Jan, dispose on or after 4 Jan next year)', () => {
    expect(discountTest('2023-01-03', '2024-01-04').eligible).toBe(true);
  });
  it('29 February acquisition: 28 February is not eligible, 1 March is eligible but flagged', () => {
    expect(discountTest('2024-02-29', '2025-02-28').eligible).toBe(false);
    const t = discountTest('2024-02-29', '2025-03-01');
    expect(t.eligible).toBe(true);
    expect(t.leapDayAmbiguous).toBe(true);
  });
});

describe('post-2027 gate (Tax Reform No. 1 Act 2026; design spec Phasing)', () => {
  it('30 June 2027 uses current rules; 1 July 2027 needs the new rules', () => {
    expect(requiresPost2027Rules('2027-06-30')).toBe(false);
    expect(requiresPost2027Rules('2027-07-01')).toBe(true);
  });
});
