// The Performance chart's axis labels (design spec, "Performance report", Chart).
import { describe, expect, it } from 'vitest';
import { chartDates } from '../../engine';
import { dateTicks, valueDomain, valueLabels, valueTicks } from './chart-axis';

describe('chart axis labels', () => {
  it('labels round amounts inside the range, zero included when it is crossed', () => {
    expect(valueTicks(-26000, 14000)).toEqual([-20000, -10000, 0, 10000]);
    expect(valueTicks(226000, 278000)).toEqual([230000, 240000, 250000, 260000, 270000]);
    expect(valueTicks(5, 5)).toEqual([]);
  });

  it('never labels zero "-$0" when the range starts just under it', () => {
    // Value over 5 years: from nothing to $240,000, with room left under zero.
    const ticks = valueTicks(...valueDomain([0, 240000]));
    expect(Object.is(ticks[0], 0)).toBe(true);
    expect(valueLabels(ticks)(ticks[0]!)).toBe('$0');
  });

  it('leaves room around the line, and around a flat one', () => {
    expect(valueDomain([0, 100])).toEqual([-8, 108]);
    const [low, high] = valueDomain([50, 50]);
    expect(low).toBeLessThan(50);
    expect(high).toBeGreaterThan(50);
  });

  it('never gives two gridlines the same label, however small the steps', () => {
    const labels = (low: number, high: number) => {
      const ticks = valueTicks(low, high);
      return ticks.map(valueLabels(ticks));
    };
    expect(labels(-26000, 14000)).toEqual(['-$20K', '-$10K', '$0', '$10K']);
    expect(labels(1195000, 1235000)).toEqual(['$1.2M', '$1.21M', '$1.22M', '$1.23M']);
    expect(labels(9900, 11300)).toEqual([
      '$10K',
      '$10.25K',
      '$10.5K',
      '$10.75K',
      '$11K',
      '$11.25K',
    ]);
    expect(labels(1200000, 1214000)[1]).toBe('$1,202,500');
    for (const size of [1, 80, 950, 10_000, 999_000, 1_200_000, 45_000_000])
      for (const move of [0.005, 0.03, 0.4, 3]) {
        const got = labels(size, size * (1 + move));
        expect(new Set(got).size, `${size} moving ${move}`).toBe(got.length);
      }
  });

  it('names each month once, and never the dates at the edges', () => {
    const dates = chartDates('2025-12-13', '2026-12-13', undefined);
    const months = dateTicks(dates, 'month', 12).map((d) => d.slice(0, 7));
    expect(new Set(months).size).toBe(months.length);
    expect(months[0]).toBe('2026-01');
    expect(months).toHaveLength(12);
  });

  it('keeps to the number that fits', () => {
    const dates = chartDates('2021-12-13', '2026-12-13', undefined);
    expect(dateTicks(dates, 'month', 5).length).toBeLessThanOrEqual(5);
    expect(dateTicks(dates, 'day', 5).length).toBeLessThanOrEqual(5);
    expect(dateTicks(['2026-06-30', '2026-07-01'], 'day', 5)).toEqual([]);
  });
});
