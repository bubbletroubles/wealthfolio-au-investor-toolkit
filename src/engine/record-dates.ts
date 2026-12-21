// When a distribution's record date is needed, and what is waiting on it (design spec, "AMIT
// apportionment across parcels"). A year's AMIT cost base change (ITAA 1997 s 104-107B) is shared
// between parcels by the units held at each record date of that year's distributions. Units that
// never changed make every record date the same, so no dates are needed; otherwise all of them are.
import { effectiveDate } from './activity-order';
import { stepOf } from './activity-steps';
import { addDays, daysBetween, fyLabel, fyRange } from './dates';
import { EX_DATE_WINDOW_DAYS } from './ex-dates';
import { activityFingerprint, fingerprintMatches } from './fingerprint';
import { becauseOf, combine, type Reviewed } from './review';
import { pairTransfers, type TransferPair } from './transfers';
import type { ComputeResult } from './compute';
import type {
  DistributionAnnotation,
  DividendAnnotation,
  IsoDate,
  Issue,
  ReviewReason,
  TaxActivity,
} from './types';

/** Days after a year end a June-quarter record date can fall (design spec, "Missing period end"). */
const EARLY_JULY_RECORD_DAYS = 15;

/**
 * Whether one year's cost base change needs the record dates of the holding's distributions: one
 * from a statement, or in Wealthfolio, in a year units changed. By year, so a payment whose year is
 * being corrected can be asked for what its new year needs.
 */
export function yearNeedsRecordDates(
  { statements, parcelInput }: Pick<ComputeResult, 'statements' | 'parcelInput'>,
  { accountId, assetId }: HoldingRef,
  fy: number,
): boolean {
  return (
    statements.some(
      ({ statement: s, costBase }) =>
        costBase != null && s.accountId === accountId && s.assetId === assetId && s.fy === fy,
    ) ||
    parcelInput.activities.some((a) => {
      const w = parcelInput.amitWeighting?.get(a.id);
      return w?.fy === fy && !w.unitsSteady && a.accountId === accountId && a.assetId === assetId;
    })
  );
}

/** A date being typed can be anything, such as one half entered. */
const isIsoDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);

/** One holding in one account: parcels, and so record dates, are per account. */
export interface HoldingRef {
  accountId: string;
  assetId: string;
}

/**
 * A year's cost base change with no distributions to share it by, though units changed (ITAA 1997
 * s 104-107B). `from`: the adjustment, or the statement while its change isn't in Wealthfolio.
 */
export const noDistributionsIssue = (
  { accountId, assetId }: HoldingRef,
  fy: number,
  from: Pick<Issue, 'activityId' | 'annotationKey'>,
): Issue => ({
  code: 'amit_apportionment_estimated',
  ...from,
  assetId,
  accountId,
  fy,
  message: `AMIT cost base change for ${fyLabel(fy)}, but no distributions from this holding in this account that year, and your units changed during it: it can't be shared by record dates. Check the year and the payments in Wealthfolio.`,
});

/** The activities to look in, with their transfers paired (worked out when not given). */
export interface UnitMoves {
  activities: TaxActivity[];
  pairs?: Map<string, TransferPair>;
}

/** Activities that change the holding, by the day they take effect on its parcels. */
function moves({ activities, pairs = pairTransfers(activities) }: UnitMoves, h: HoldingRef) {
  return activities
    .filter((a) => a.accountId === h.accountId && a.assetId === h.assetId)
    .map((a) => ({ type: a.type, step: stepOf(a), date: effectiveDate(a, pairs) }))
    .filter((m) => m.step !== 'ignore' && m.step !== 'cost');
}

/**
 * Whether units were bought, sold, reinvested or moved from the start of the fund year to just past
 * its end (a June-quarter record date can be in early July). If not, every record date saw the same
 * units, so units held at 30 June give exactly the record-date split. Splits scale every parcel
 * alike, so they don't change it.
 */
export function unitsChangedInYear(
  from: UnitMoves,
  holding: HoldingRef,
  fy: number,
  fyStart = '07-01',
): boolean {
  const { start, end } = fyRange(fy, fyStart);
  const until = addDays(end, EARLY_JULY_RECORD_DAYS);
  return moves(from, holding).some((m) => m.step !== 'split' && m.date >= start && m.date <= until);
}

/**
 * Whether a holding is known to have started after a day: the first thing recorded for it is a
 * purchase later than that. One that starts with a transfer in, a reinvestment or a sale, or has
 * nothing recorded, was held before its records begin.
 */
export function startedAfter(from: UnitMoves, holding: HoldingRef, date: IsoDate): boolean {
  const all = moves(from, holding);
  const first = all.map((m) => m.date).sort()[0];
  return (
    first !== undefined && first > date && all.every((m) => m.date > first || m.type === 'BUY')
  );
}

/**
 * Whether units changed in the days before a record date, so the exact ex-date decides who was on
 * the register and one worked out from the record date is only an estimate. A split counts: units at
 * each record date are counted as they stood then.
 */
export function unitsChangedNear(
  from: UnitMoves,
  holding: HoldingRef,
  recordDate: IsoDate,
): boolean {
  if (!isIsoDate(recordDate)) return false;
  return moves(from, holding).some(
    (m) => m.date >= addDays(recordDate, -EX_DATE_WINDOW_DAYS) && m.date <= recordDate,
  );
}

/** Whether a statement has a cost base change to share between parcels: an excess or a shortfall. */
export const hasAmitChange = (amit: DistributionAnnotation['amit']): boolean =>
  (amit.excess ?? 0) > 0 !== (amit.shortfall ?? 0) > 0;

/** A distribution whose record date is needed, with the dates entered for it. */
export interface DatedPayment extends HoldingRef {
  activityId: string;
  fy: number;
  recordDate?: IsoDate | null;
  exDate?: IsoDate | null;
  /** Why its saved details need checking again, when its activity changed since they were saved. */
  stale?: ReviewReason[];
}

const ref = (p: DatedPayment) => ({
  activityId: p.activityId,
  assetId: p.assetId,
  accountId: p.accountId,
  fy: p.fy,
});

/**
 * How sure the dates of a payment that needs them are, and its Needs data item while there is
 * something to enter. It says nothing about the payment's income, which comes from the statement.
 */
export function recordDateReview(
  p: DatedPayment,
  from: UnitMoves,
): { review: Reviewed; issue?: Issue } {
  const saved: Reviewed | undefined = p.stale?.length
    ? { status: 'needs_review', reasons: p.stale }
    : undefined;
  if (!p.recordDate) {
    const issue: Issue = {
      code: 'record_date_missing',
      ...ref(p),
      message: `Enter the record date from the payment advice. Your units changed during ${fyLabel(p.fy)}, so the year's AMIT cost base change is shared by the units held at each record date.`,
    };
    return { review: combine([saved], becauseOf(issue)), issue };
  }
  if (!p.exDate && unitsChangedNear(from, p, p.recordDate))
    return {
      review: combine([saved, { status: 'estimated' }]),
      issue: {
        code: 'amit_ex_date_estimated',
        ...ref(p),
        message:
          'Units changed in the days before this record date, so the exact ex-date decides which units share the AMIT cost base change: enter the ex-date to confirm it. It is usually one business day before the record date.',
      },
    };
  return { review: combine([saved, { status: 'confirmed' }]) };
}

/** Days before a payment its record date can be: a year's difference is a mistyped year. */
const MAX_DAYS_BEFORE_PAYMENT = 364;

/**
 * Why a distribution's dates can't be right, or null: the record date decides who is paid, so it
 * is on or before the payment, and units go ex-distribution on or before the record date.
 */
export function distributionDatesProblem(
  paid: IsoDate,
  { recordDate, exDate }: { recordDate?: IsoDate; exDate?: IsoDate },
): string | null {
  if ([recordDate, exDate].some((d) => d && !isIsoDate(d))) return 'Dates must be YYYY-MM-DD.';
  if (recordDate && recordDate > paid) return 'The record date can’t be after the payment date.';
  if (exDate && exDate > (recordDate || paid))
    return `The ex-date can’t be after the ${recordDate ? 'record' : 'payment'} date.`;
  for (const [name, date] of [
    ['record date', recordDate],
    ['ex-date', exDate],
  ] as const)
    if (date && daysBetween(date, paid) > MAX_DAYS_BEFORE_PAYMENT)
      return `The ${name} is a year or more before the payment: check its year.`;
  return null;
}

/**
 * A payment's saved details with the dates changed beside its statement (blank clears one); a date
 * not given, and everything else saved, is kept. Details whose activity changed keep their old fingerprint, so they stay Needs review until
 * they are checked on the payment itself (CLAUDE.md, "Core rules").
 */
export function withDistributionDates(
  saved: DividendAnnotation | undefined,
  activity: TaxActivity,
  dates: { recordDate?: IsoDate; exDate?: IsoDate },
  now = new Date(),
): DividendAnnotation {
  const next: DividendAnnotation = {
    ...(saved ?? {
      kind: 'dividend',
      activityId: activity.id,
      fingerprint: activityFingerprint(activity),
      status: 'confirmed',
      takenAs: activity.subtype === 'DRIP' ? 'drp' : 'cash',
    }),
    updatedAt: now.toISOString(),
  };
  if (fingerprintMatches(activity, next.fingerprint))
    next.fingerprint = activityFingerprint(activity);
  for (const key of ['recordDate', 'exDate'] as const) {
    const date = dates[key];
    if (date === undefined) continue;
    if (date) next[key] = date;
    else delete next[key];
  }
  return next;
}
