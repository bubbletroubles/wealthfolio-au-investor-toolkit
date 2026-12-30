// CPI indexation of a cost base for CGT events from 1 July 2027 (ITAA 1997 s 110-36(1A),
// s 960-270, s 960-275(1B) and (5), s 960-280; design spec, "CGT changes from 1 July 2027").
import { isZeroAmount } from './money';
import { parseIsoDate } from './dates';
import type { CostAdjustment, IsoDate } from './types';

/**
 * All Groups CPI index numbers, weighted average of the 8 capital cities, as first published
 * by the ABS (s 960-280(1)), by quarter ("2027-Q3" is the quarter ending 30 September 2027).
 * Only quarters from September 2027 are needed: the reset cost base is incurred on 1 July 2027
 * (s 960-275(1B) note 1). Add each quarter in a release once the ABS publishes it, about four
 * weeks after the quarter ends. Empty until the September 2027 quarter is published.
 */
export const CPI_INDEX: Readonly<Record<string, number>> = {};

/** The quarter a date falls in, as CPI_INDEX keys it. */
export function cpiQuarter(date: IsoDate): string {
  const { y, m } = parseIsoDate(date);
  return `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
}

export interface IndexationFactor {
  /** The factor to 3 decimal places (s 960-275(5)); 1 when nothing is indexed (s 960-270(2)). */
  factor: number;
  /** False when a quarter's index number isn't in CPI_INDEX yet, so the factor is taken as 1. */
  known: boolean;
  /** The quarter whose index number is missing (the later one, when both are). */
  missing?: string;
}

/**
 * The indexation factor for expenditure incurred on `incurred` and a CGT event on `event`
 * (s 960-275(1B)): the index number for the event's quarter over the one for the quarter the
 * expenditure was incurred, to 3 decimal places rounding half up (s 960-275(5)). Nothing is
 * indexed when the factor is 1 or less (s 960-270(2)), as in the same quarter.
 */
export function indexationFactor(
  incurred: IsoDate,
  event: IsoDate,
  index: Readonly<Record<string, number>> = CPI_INDEX,
): IndexationFactor {
  const from = cpiQuarter(incurred);
  const to = cpiQuarter(event);
  if (to <= from) return { factor: 1, known: true };
  const a = index[from];
  const b = index[to];
  if (a == null || b == null || !(a > 0))
    return { factor: 1, known: false, missing: b == null ? to : from };
  // Rounded on the ratio itself, in thousandths, with a tiny allowance for binary fractions.
  const factor = Math.floor((b / a) * 1000 + 0.5 + 1e-9) / 1000;
  return { factor: factor > 1 ? factor : 1, known: true };
}

/**
 * The cost base indexed to the quarter of the CGT event (s 110-36(1A), s 960-275(1B)): the
 * first amount from the quarter of `from`, and each later increase from the quarter it was
 * incurred. A reduction (a return of capital) is not expenditure, so it lowers the indexed
 * cost base without being indexed itself, stopping at nil (design spec, "Calculating the two
 * gains").
 */
export function indexedCostBase(
  first: number,
  from: IsoDate,
  adjustments: readonly CostAdjustment[],
  /** The date of the CGT event (or of the valuation). */
  event: IsoDate,
  /** Whether a reduction counts in full (the reset cost base) or as applied to the parcel. */
  full: boolean,
  cpi: Readonly<Record<string, number>> = CPI_INDEX,
): { costBase: number; factor: number | null; known: boolean; missing?: string } {
  const start = indexationFactor(from, event, cpi);
  // Indexing nil changes nothing, so no figure is waited on for it.
  const missing = start.missing && !isZeroAmount(first) ? [start.missing] : [];
  let base = first * start.factor;
  const dated = adjustments
    .map((a, i) => ({ a, i, on: a.effective ?? a.date }))
    .sort((x, y) => (x.on < y.on ? -1 : x.on > y.on ? 1 : x.i - y.i));
  for (const { a, on } of dated) {
    const amount = full ? (a.requestedAud ?? a.amountAud) : a.amountAud;
    if (amount > 0) {
      const f = indexationFactor(on, event, cpi);
      if (f.missing) missing.push(f.missing);
      base += amount * f.factor;
    } else base = Math.max(0, base + amount);
  }
  const factor = start.factor > 1 ? start.factor : null;
  // The latest: the line can't be indexed until that one is published.
  const latest = missing.sort().at(-1);
  return { costBase: base, factor, known: !latest, ...(latest && { missing: latest }) };
}
