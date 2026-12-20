// The Performance report over time, for its chart (design spec, "Performance report", Chart):
// the report's totals worked out at a run of dates, so every point agrees with the table.
import { addDays, addYears, daysBetween, fyOf, fyRange, parseIsoDate } from './dates';
import {
  preparePerformance,
  type PerformanceInput,
  type PerformanceReport,
  type PerformanceRow,
} from './performance';
import { isZeroUnits, roundCents } from './money';
import { performanceChanges, type PerformanceChange } from './performance-changes';
import { combine, withReasons } from './review';
import type { IsoDate, ReviewReason, Status } from './types';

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
  /** Total return as a share of start value + purchases, as in the report; null when that is zero. */
  returnPercent: number | null;
  status: Status;
  reasons?: ReviewReason[];
  /** Holdings with no price for the date: valued at $0, so the chart leaves the date out. */
  unpriced: string[];
  /** Their asset ids, in the same order: two holdings can share a symbol. */
  unpricedIds: string[];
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

export interface PerformanceSeries {
  points: PerformancePoint[];
  /** The change in each month or financial year; they add up to the last point. */
  changes: PerformanceChange[];
  /** Holdings left out of every point, since they have too few prices to draw. */
  leftOut: string[];
  /** Their asset ids, in the same order: two holdings can share a symbol. */
  leftOutIds: string[];
  /**
   * The latest missing price or exchange rate of each holding left out or with gaps, by asset
   * id (design spec, "Why a figure needs review").
   */
  priceReasons: Record<string, ReviewReason>;
}

/** A holding with no price on more than this share of the dates it is held is left out. */
const MAX_UNPRICED_SHARE = 0.2;

/**
 * The Performance report's totals at each date from the start to the end: capital gain,
 * dividends and tax credits to date, market value, and the money put in. A point is
 * worked out by the report itself, so it matches the table for the same period.
 *
 * A dated range starts from the day before its first day, the date of its start value, so the
 * return starts at zero. Since first purchase starts on the first day the report counts (not
 * an earlier cash deposit), or the day before when that is the last day too, so there are
 * always two points to draw between. Empty when the report has no holdings for the range.
 *
 * A holding without enough prices is left out whole, its purchases and income too, so one
 * such holding neither hides the rest of the portfolio nor shows as a false gain or loss.
 * Nor does it set where a range since first purchase starts.
 */
export function performanceSeries(
  input: PerformanceInput,
  max = MAX_CHART_POINTS,
  fyStart = '07-01',
): PerformanceSeries {
  const { start, end } = input;
  const { first, reportTo } = preparePerformance(input);
  const holdings = reportTo(end).rows;
  if (holdings.length === 0)
    return { points: [], changes: [], leftOut: [], leftOutIds: [], priceReasons: {} };
  const from = start != null ? addDays(start, -1) : first === end ? addDays(end, -1) : null;
  const reports = chartDates(from, end, first, max).map(reportTo);
  const leftOut = holdingsToLeaveOut(reports, start != null);
  // Since first purchase means the first of the holdings drawn: a holding left out would
  // otherwise start the chart with years of nothing.
  const drawn =
    start == null && leftOut.size > 0 && holdings.some((r) => !leftOut.has(r.assetId))
      ? performanceSeries(
          {
            ...input,
            activities: input.activities.filter((a) => !a.assetId || !leftOut.has(a.assetId)),
            income: input.income.filter((i) => !i.assetId || !leftOut.has(i.assetId)),
          },
          max,
          fyStart,
        )
      : null;
  for (const id of drawn?.leftOutIds ?? []) leftOut.add(id);
  const name = (r: PerformanceRow) => r.symbol ?? r.assetId;
  const toPoint = (report: PerformanceReport) =>
    pointOf(
      report.end,
      report.rows.filter((r) => !leftOut.has(r.assetId)),
    );
  const points =
    drawn?.points ?? (holdings.every((r) => leftOut.has(r.assetId)) ? [] : reports.map(toPoint));
  const firstDay = start ?? first;
  const changes =
    drawn?.changes ??
    (points.length > 0 && firstDay
      ? performanceChanges(firstDay, end, fyStart, (date) => toPoint(reportTo(date)))
      : []);
  // Reports run in date order, so each holding keeps its latest.
  const priceReasons: Record<string, ReviewReason> = {};
  for (const { rows } of reports)
    for (const r of rows)
      if (!r.endPriced) {
        const missing = (r.reasons ?? [])
          .filter((x) => x.kind === 'no_price' || x.kind === 'no_rate')
          .at(-1);
        if (missing) priceReasons[r.assetId] = missing;
      }
  Object.assign(priceReasons, drawn?.priceReasons);
  return {
    points,
    changes,
    leftOut: holdings.filter((r) => leftOut.has(r.assetId)).map(name),
    leftOutIds: holdings.filter((r) => leftOut.has(r.assetId)).map((r) => r.assetId),
    priceReasons,
  };
}

/**
 * The holdings without enough prices to draw: none for the start value (its whole value would
 * show as a gain), none on the last date (it would show as a loss in the figures the chart
 * ends on), or none on more than MAX_UNPRICED_SHARE of the dates held. The rest keep
 * their few missing dates as gaps, unless their gaps together leave nothing to draw: then
 * every holding with a gap is left out.
 */
function holdingsToLeaveOut(reports: PerformanceReport[], hasStartValue: boolean): Set<string> {
  const held = new Map<string, number>();
  const missing = new Map<string, number>();
  const add = (m: Map<string, number>, id: string) => m.set(id, (m.get(id) ?? 0) + 1);
  for (const { rows } of reports)
    for (const r of rows) {
      if (!isZeroUnits(r.endUnits)) add(held, r.assetId);
      if (!r.endPriced) add(missing, r.assetId);
    }
  const unpricedIn = (report: PerformanceReport | undefined) =>
    report?.rows.filter((r) => !r.endPriced).map((r) => r.assetId) ?? [];
  const noStartOrEnd = new Set([
    ...(hasStartValue ? unpricedIn(reports[0]) : []),
    ...unpricedIn(reports.at(-1)),
  ]);
  const sparse = new Set(
    [...missing]
      .filter(([id, n]) => noStartOrEnd.has(id) || n > (held.get(id) ?? 0) * MAX_UNPRICED_SHARE)
      .map(([id]) => id),
  );
  // A line needs two dates in a row with every holding priced.
  const whole = reports.map((r) => r.rows.every((x) => x.endPriced || sparse.has(x.assetId)));
  return whole.some((w, i) => w && whole[i + 1]) ? sparse : new Set(missing.keys());
}

function pointOf(date: IsoDate, rows: PerformanceRow[]): PerformancePoint {
  const sum = (value: (r: PerformanceRow) => number) =>
    roundCents(rows.reduce((s, r) => s + value(r), 0));
  const base = sum((r) => r.startValue + r.purchases);
  const totalReturn = sum((r) => r.totalReturn);
  return {
    date,
    marketValue: sum((r) => r.endValue),
    invested: sum((r) => r.startValue + r.purchases - r.reinvested - r.proceeds - r.capitalReturns),
    valueWithIncome: sum(
      (r) => r.endValue + r.dividends + r.frankingCredits + r.foreignTaxCredits - r.reinvested,
    ),
    capitalGain: sum((r) => r.capitalGain),
    dividends: sum((r) => r.dividends),
    taxCredits: sum((r) => r.frankingCredits + r.foreignTaxCredits),
    totalReturn,
    returnPercent: base > 0 ? totalReturn / base : null,
    ...withReasons(combine(rows)),
    unpriced: rows.filter((r) => !r.endPriced).map((r) => r.symbol ?? r.assetId),
    unpricedIds: rows.filter((r) => !r.endPriced).map((r) => r.assetId),
  };
}
