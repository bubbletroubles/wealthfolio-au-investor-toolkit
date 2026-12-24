// The years ticked on Income and Needs data (design spec, "Taxpayers and filters").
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

/**
 * The ticks without years no longer on offer (a year whose last item was fixed, say), or
 * undefined, for the tab's default, when that leaves none. Every year unticked stays so.
 */
export function ticksOnOffer(ticks: YearTicks | undefined, years: number[]) {
  if (ticks == null || ticks === 'all' || ticks.length === 0) return ticks;
  const left = ticks.filter((y) => years.includes(y));
  return left.length > 0 ? left : undefined;
}

/** The years ticked on Income (Payments and Tax statements) and Needs data, and the taxpayer they were ticked for. */
export interface TickedYears {
  taxpayerId: string;
  income?: YearTicks;
  inbox?: YearTicks;
}

/**
 * What still applies: nothing for another taxpayer, nor for a tab whose ticked years are all gone.
 * The same object when nothing has changed. Kept in place of the old ticks, so none come back.
 */
export function ticksKept(
  ticked: TickedYears | null,
  taxpayerId: string,
  years: { income: number[]; inbox: number[] },
): TickedYears | null {
  if (ticked?.taxpayerId !== taxpayerId) return null;
  const gone = (['income', 'inbox'] as const).filter(
    (tab) => ticked[tab] != null && ticksOnOffer(ticked[tab], years[tab]) == null,
  );
  return gone.length === 0
    ? ticked
    : { ...ticked, ...Object.fromEntries(gone.map((tab) => [tab, undefined])) };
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
