// CPI indexation of a cost base for CGT events from 1 July 2027 (ITAA 1997 s 110-36(1A),
// s 960-270, s 960-275(1B) and (5), s 960-280; design spec, "CGT changes from 1 July 2027").
import { parseIsoDate } from './dates';
import type { IsoDate } from './types';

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
  if (a == null || b == null || !(a > 0)) return { factor: 1, known: false };
  // Rounded on the ratio itself, in thousandths, with a tiny allowance for binary fractions.
  const factor = Math.floor((b / a) * 1000 + 0.5 + 1e-9) / 1000;
  return { factor: factor > 1 ? factor : 1, known: true };
}
