// Round, uncrowded axis labels for the Performance chart (design spec, "Performance report").

/** Round values inside low to high, about `count` of them: 1, 2, 2.5 or 5 times a power of ten apart. */
export function valueTicks(low: number, high: number, count = 6): number[] {
  const span = high - low;
  if (!(span > 0)) return [];
  const rough = span / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough)!;
  const ticks: number[] = [];
  for (let n = Math.ceil(low / step); n * step <= high; n += 1) ticks.push(n * step + 0); // -0 + 0 is 0, so zero is never labelled "-$0"
  return ticks;
}

/** The lowest and highest values, with room left above and below the line. */
export function valueDomain(values: number[]): [number, number] {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const room = (high - low || Math.abs(high) || 1) * 0.08;
  return [low - room, high + room];
}

/**
 * At most `count` of the plotted dates to label: evenly spaced for a range labelled in days,
 * else the first date plotted in each month (or every few months), so no month shows twice.
 * The first and last dates are left out, as their labels would be cut off at the edges.
 */
export function dateTicks(dates: string[], by: 'day' | 'month', count: number): string[] {
  const inside = dates.slice(1, -1);
  const candidates =
    by === 'day'
      ? inside
      : inside.filter((d, i) => d.slice(0, 7) !== (inside[i - 1] ?? dates[0]!).slice(0, 7));
  const every = Math.max(1, Math.ceil(candidates.length / count));
  return candidates.filter((_, i) => i % every === Math.floor(every / 2));
}

/**
 * Labels for the value ticks: short ($1.2M, $20K) with just enough decimals that ticks a step
 * apart read differently, or the amount in full when that would take more than two.
 */
export function valueLabels(ticks: number[]): (value: number) => string {
  const step = ticks.length > 1 ? ticks[1]! - ticks[0]! : 0;
  const largest = Math.max(0, ...ticks.map(Math.abs));
  const unit = largest >= 1e9 ? 1e9 : largest >= 1e6 ? 1e6 : largest >= 1e3 ? 1e3 : 1;
  const exact = (decimals: number) => {
    const n = (step / unit) * 10 ** decimals;
    return Math.abs(n - Math.round(n)) < 1e-6;
  };
  const decimals = [0, 1, 2].find(exact);
  const format = new Intl.NumberFormat('en-AU', {
    style: 'currency',
    currency: 'AUD',
    minimumFractionDigits: 0,
    ...(decimals == null
      ? { maximumFractionDigits: step > 0 ? Math.max(0, 1 - Math.floor(Math.log10(step))) : 2 }
      : { notation: 'compact', maximumFractionDigits: decimals }),
  });
  return (value) => format.format(value);
}
