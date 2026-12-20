// Where the Performance report's return came from, period by period (design spec, "Performance
// report", Chart): the change in capital gain, dividends and tax credits in each month or year.
import { addDays, addYears, fyOf, fyRange, parseIsoDate } from './dates';
import { roundCents } from './money';
import type { PerformancePoint } from './performance-series';
import { combine, withReasons } from './review';
import type { IsoDate, ReviewReason, Status } from './types';

export interface PerformanceChange {
  /** First and last day covered. */
  start: IsoDate;
  end: IsoDate;
  by: 'month' | 'fy';
  /** The financial years it covers (the same one twice, for most), when `by` is fy. */
  fys: [number, number];
  /** False when it covers only part of its first or last month or year. */
  whole: boolean;
  capitalGain: number;
  dividends: number;
  taxCredits: number;
  totalReturn: number;
  status: Status;
  reasons?: ReviewReason[];
}

/** The first and last day of the month or financial year a date falls in. */
function periodOf(date: IsoDate, by: PerformanceChange['by'], fyStart: string) {
  if (by === 'fy') return fyRange(fyOf(date, fyStart), fyStart);
  const { y, m } = parseIsoDate(date);
  return {
    start: `${date.slice(0, 7)}-01`,
    end: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10),
  };
}

/**
 * The change in each month (a range of up to a year) or financial year (a longer one) from
 * the first day to the end. Each is the difference between the report's figures to date, so
 * together they add up to the figures on the last date exactly.
 *
 * A period ending on a date with no price for a holding is joined to the next one: the
 * holding would be valued at $0 there, a false loss followed by a false gain.
 */
export function performanceChanges(
  first: IsoDate,
  end: IsoDate,
  fyStart: string,
  pointAt: (date: IsoDate) => PerformancePoint,
): PerformanceChange[] {
  const by = first >= addYears(end, -1) ? 'month' : 'fy';
  const changes: PerformanceChange[] = [];
  // Nothing has been gained or lost before the first day.
  let before: PerformancePoint | undefined;
  let start = first;
  for (let day = first; day <= end;) {
    const period = periodOf(day, by, fyStart);
    const last = period.end < end ? period.end : end;
    const point = pointAt(last);
    day = addDays(last, 1);
    if (point.unpriced.length > 0 && last < end) continue;
    const change = (key: 'capitalGain' | 'dividends' | 'taxCredits' | 'totalReturn') =>
      roundCents(point[key] - (before?.[key] ?? 0));
    changes.push({
      start,
      end: last,
      by,
      fys: [fyOf(start, fyStart), fyOf(last, fyStart)],
      whole: start === periodOf(start, by, fyStart).start && last === period.end,
      capitalGain: change('capitalGain'),
      dividends: change('dividends'),
      taxCredits: change('taxCredits'),
      totalReturn: change('totalReturn'),
      // It is worked out from both ends, so it is no surer than either.
      ...withReasons(combine([before, point])),
    });
    before = point;
    start = day;
  }
  return changes;
}
