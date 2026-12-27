// Ex-dates for distribution record dates, under ASX T+2 settlement (design spec, "AMIT
// apportionment across parcels").
import { addDays, daysBetween, parseIsoDate } from './dates';
import { combine, type Reviewed } from './review';
import type { DividendAnnotation, IsoDate } from './types';

/**
 * The ex-date for a record date: one business day before it under ASX T+2 settlement
 * (ASX Settlement Operating Rules), so units held at the start of the ex-date are on the
 * register. Weekends and ASX trading holidays are skipped. `certain` is false when a day
 * in between might be a substitute holiday (a fixed-date holiday falling on a weekend),
 * which the ASX calendar decides year by year: the result is then an estimate.
 */
export function exDateForRecordDate(recordDate: IsoDate): { date: IsoDate; certain: boolean } {
  let d = addDays(recordDate, -1);
  let certain = true;
  for (;;) {
    const { y, m, d: day } = parseIsoDate(d);
    const dow = new Date(Date.UTC(y, m - 1, day)).getUTCDay();
    const kind = asxHoliday(d);
    if (dow === 0 || dow === 6 || kind === 'holiday') {
      d = addDays(d, -1);
      continue;
    }
    if (kind === 'maybe') {
      certain = false;
      d = addDays(d, -1);
      continue;
    }
    return { date: d, certain };
  }
}

/**
 * ASX trading holidays: New Year's Day, Australia Day, Good Friday, Easter Monday, Anzac
 * Day, the King's Birthday (second Monday in June), Christmas Day and Boxing Day. When a
 * fixed-date one falls on a weekend, the following Monday or Tuesday may be a substitute
 * holiday: 'maybe'.
 */
export function asxHoliday(date: IsoDate): 'holiday' | 'maybe' | null {
  const { y, m, d } = parseIsoDate(date);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const md = date.slice(5);
  if (['01-01', '01-26', '04-25', '12-25', '12-26'].includes(md)) return 'holiday';
  const easter = easterSunday(y);
  if (date === addDays(easter, -2) || date === addDays(easter, 1)) return 'holiday';
  if (m === 6 && dow === 1 && d >= 8 && d <= 14) return 'holiday';
  // A Monday or Tuesday within two days after a fixed-date holiday on a weekend.
  if (dow === 1 || dow === 2) {
    for (const fixed of ['01-01', '01-26', '04-25', '12-25', '12-26']) {
      const h = `${y}-${fixed}`;
      const hd = new Date(
        Date.UTC(y, Number(fixed.slice(0, 2)) - 1, Number(fixed.slice(3))),
      ).getUTCDay();
      const gap = daysBetween(h, date);
      if ((hd === 0 || hd === 6) && gap >= 1 && gap <= 3) return 'maybe';
    }
  }
  return null;
}

/** Easter Sunday (Gregorian), by the anonymous Gregorian algorithm. */
function easterSunday(y: number): IsoDate {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Calendar days before a record date in which a trade makes the exact ex-date matter.
 * A judgement, not a rule: the ex-date is one business day before the record date (ASX
 * T+2 settlement), and the worst calendar cases put it 5 calendar days earlier (a record
 * date on the Tuesday after Easter has its ex-date on the Thursday before Good Friday;
 * Christmas and Boxing Day near a weekend, with a substitute holiday, are similar). Seven
 * covers those with a margin for one unforeseen closure (such as the National Day of
 * Mourning, 22 September 2022). A trade earlier than this is before any possible
 * ex-date, so it can't change who was on the register.
 */
export const EX_DATE_WINDOW_DAYS = 7;

/** A payment's ex-date, Needs review while the details it was saved in are. */
export type PaymentExDate = Reviewed & { date: IsoDate };

/** Each payment's ex-date by activity: as saved, or worked out from its saved record date. */
export function paymentExDates(details: Iterable<DividendAnnotation>): Map<string, PaymentExDate> {
  const out = new Map<string, PaymentExDate>();
  for (const d of details) {
    const date = d.exDate || (d.recordDate && exDateForRecordDate(d.recordDate).date);
    if (date)
      out.set(d.activityId, {
        date,
        ...(d.status === 'needs_review' ? combine([d]) : { status: 'confirmed' as const }),
      });
  }
  return out;
}
