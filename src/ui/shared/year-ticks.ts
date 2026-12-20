// The years ticked on Tax statements and Needs data (design spec, "Taxpayers and filters").
import { fyLabel } from '../../engine';

/** `all` rather than every year listed, so a year that appears later is included. */
export type YearTicks = 'all' | number[];

export const isTicked = (ticks: YearTicks, fy: number) => ticks === 'all' || ticks.includes(fy);

export const allTicked = (ticks: YearTicks, years: number[]) =>
  ticks === 'all' || (years.length > 0 && years.every((y) => ticks.includes(y)));

/** Tick or untick one of the years on offer. */
export function toggleYear(ticks: YearTicks, years: number[], fy: number): YearTicks {
  const next = years.filter((y) => isTicked(ticks, y) !== (y === fy));
  return next.length === years.length ? 'all' : next;
}

/** What the closed control reads: "All years", "FY 2025/26", "3 years" or "No years". */
export function ticksLabel(ticks: YearTicks, years: number[]): string {
  if (ticks === 'all') return 'All years';
  const ticked = years.filter((y) => ticks.includes(y));
  if (ticked.length === 0) return 'No years';
  return ticked.length === 1 ? fyLabel(ticked[0]!) : `${ticked.length} years`;
}

/** Said in place of a list when every year is unticked. */
export const NO_YEARS_TICKED = 'No years are chosen. Tick a year in the toolbar.';
