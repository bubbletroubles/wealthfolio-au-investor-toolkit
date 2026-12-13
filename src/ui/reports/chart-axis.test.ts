// The Performance chart's axis labels (design spec, "Performance report", Chart).
import { describe, expect, it } from 'vitest';
import { chartDates } from '../../engine';
import { dateTicks, valueDomain, valueTicks } from './chart-axis';

describe('chart axis labels', () => {
  it('labels round amounts inside the range, zero included when it is crossed', () => {
    expect(valueTicks(-26000, 14000)).toEqual([-20000, -10000, 0, 10000]);
    expect(valueTicks(226000, 278000)).toEqual([230000, 240000, 250000, 260000, 270000]);
    expect(valueTicks(5, 5)).toEqual([]);
  });

  it('leaves room around the line, and around a flat one', () => {
    expect(valueDomain([0, 100])).toEqual([-8, 108]);
    const [low, high] = valueDomain([50, 50]);
    expect(low).toBeLessThan(50);
    expect(high).toBeGreaterThan(50);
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
