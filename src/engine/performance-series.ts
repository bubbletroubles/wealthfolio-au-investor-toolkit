// The Performance report over time, for its chart (design spec, "Performance report", Chart):
// the report's totals worked out at a run of dates, so every point agrees with the table.
import { addDays, addYears, daysBetween, fyOf, fyRange, parseIsoDate } from './dates';
import { preparePerformance, type PerformanceInput } from './performance';
import { roundCents } from './money';
import type { IsoDate, Status } from './types';

export type ChartRange = '1M' | '3M' | '6M' | 'FY' | '1Y' | '5Y' | 'ALL';

export const CHART_RANGES: ChartRange[] = ['1M', '3M', '6M', 'FY', '1Y', '5Y', 'ALL'];

/** Most points on the chart: enough for a smooth line, few enough to work out quickly. */
export const MAX_CHART_POINTS = 120;

export interface PerformancePoint {
  date: IsoDate;
  /** Market value of the holdings on the date. */
  marketValue: number;
  /**
   * Money put in since the start: start value + purchases - sale proceeds - capital returns.
   * Reinvested dividends (DRP shares) are left out: they are income, not money put in.
   */
  invested: number;
  /**
   * Market value plus the dividends and tax credits received, less the dividends reinvested,
   * which the market value already holds. Less the money put in, it is the total return.
   */
  valueWithIncome: number;
  /** The report's figures from the start to the date. */
  capitalGain: number;
  dividends: number;
  /** Franking credits and foreign tax credits: the tax paid for you that comes back. */
  taxCredits: number;
  totalReturn: number;
  status: Status;
  /** Holdings with no price for the date: valued at $0, so the chart leaves the date out. */
  unpriced: string[];
}

/** The same calendar day a number of months earlier, or the month's last day if it is shorter. */
export function addMonths(date: IsoDate, months: number): IsoDate {
  const { y, m, d } = parseIsoDate(date);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${ny}-${pad(nm)}-${pad(Math.min(d, last))}`;
}

/**
 * First day of a chart range ending today: FY is the financial year to date; ALL is since the
 * first purchase (null).
 */
export function chartRangeStart(
  range: ChartRange,
  today: IsoDate,
  fyStart = '07-01',
): IsoDate | null {
  switch (range) {
    case '1M':
      return addMonths(today, -1);
    case '3M':
      return addMonths(today, -3);
    case '6M':
      return addMonths(today, -6);
    case 'FY':
      return fyRange(fyOf(today, fyStart), fyStart).start;
    case '1Y':
      return addYears(today, -1);
    case '5Y':
      return addYears(today, -5);
    case 'ALL':
      return null;
  }
}

/**
 * The dates to plot from start to end: evenly spaced, at most `max`, always including both
 * ends. With no start, the series starts at the first activity given.
 */
export function chartDates(
  start: IsoDate | null,
  end: IsoDate,
  firstActivity: IsoDate | undefined,
  max = MAX_CHART_POINTS,
): IsoDate[] {
  const from = start ?? firstActivity;
  if (!from || from > end) return [];
  const days = daysBetween(from, end);
  const step = Math.max(1, Math.ceil(days / (max - 1)));
  const dates: IsoDate[] = [];
  for (let i = 0; i < days; i += step) dates.push(addDays(from, i));
  dates.push(end);
  return dates;
}

/**
 * The Performance report's totals at each date from the start to the end: capital gain,
 * dividends and tax credits to date, market value, and the money put in. A point is
 * worked out by the report itself, so it matches the table for the same period.
 *
 * A dated range starts from the day before its first day, the date of its start value, so the
 * return starts at zero. Since first purchase starts on the first day the report counts (not
 * an earlier cash deposit), or the day before when that is the last day too, so there are
 * always two points to draw between. Empty when the report has no holdings for the range.
 */
export function performanceSeries(
  input: PerformanceInput,
  max = MAX_CHART_POINTS,
): PerformancePoint[] {
  const { start, end } = input;
  const { first, reportTo } = preparePerformance(input);
  if (reportTo(end).rows.length === 0) return [];
  const from = start != null ? addDays(start, -1) : first === end ? addDays(end, -1) : null;
  return chartDates(from, end, first, max).map((date) => {
    const { rows, totals: t } = reportTo(date);
    const taxCredits = roundCents(t.frankingCredits + t.foreignTaxCredits);
    return {
      date,
      marketValue: t.endValue,
      invested: roundCents(
        t.startValue + t.purchases - t.reinvested - t.proceeds - t.capitalReturns,
      ),
      valueWithIncome: roundCents(t.endValue + t.dividends + taxCredits - t.reinvested),
      capitalGain: t.capitalGain,
      dividends: t.dividends,
      taxCredits,
      totalReturn: t.totalReturn,
      status: t.status,
      unpriced: rows.filter((r) => !r.endPriced).map((r) => r.symbol ?? r.assetId),
    };
  });
}
