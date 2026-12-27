// Accounts added since the first setup, whose owner the user hasn't said yet (design spec,
// "Taxpayers and filters").
import { isNewAccount } from './accounts';
import {
  type IncomeLine,
  SMALL_SHAREHOLDER_THRESHOLD_AUD,
  smallShareholderTotal,
} from './franking';
import type { IncomeItem } from './income';
import { salesReached } from './matching-locks';
import { becauseOf, combine, type Reviewed, uniqueReasons } from './review';
import type { StatementResult } from './statements';
import type { Disposal, IsoDate, Issue, Parcel, Settings, TaxActivity, Taxpayer } from './types';

/** The unanswered new accounts a holding in an account depends on, on a day (null: now). */
export type UnknownOwners = (accountId: string, assetId: string, on: IsoDate | null) => Issue[];

/**
 * Which of these items (`account_owner_unknown`) a holding in an account depends on, on a day
 * (null: now): the new account's own, and those its units were transferred to, from that day.
 */
export function unknownOwners(items: Issue[], activities: TaxActivity[]): UnknownOwners {
  const owners = items
    .filter((i) => i.code === 'account_owner_unknown')
    .map((issue) => ({
      issue,
      from: salesReached(activities, (a) => a.accountId === issue.accountId).holdings,
    }));
  return (accountId, assetId, on) =>
    owners
      .filter(({ issue, from }) => {
        const since = from.get(`${accountId}|${assetId}`);
        return issue.accountId === accountId || (since != null && (on == null || since <= on));
      })
      .map((o) => o.issue);
}

const mark = <T extends Reviewed>(figure: T, found: Issue[]): T =>
  found.length ? { ...figure, ...combine([figure], becauseOf(...found)) } : figure;

/** A sale, Needs review while it waits on a new account's owner: as saved, or a preview of one. */
export const ownerReviewed = (d: Disposal, ownersOf: UnknownOwners): Disposal =>
  mark(d, ownersOf(d.accountId, d.assetId, d.disposed));

/**
 * New accounts with transactions. They count under the first taxpayer until the user says whose
 * they are: with one taxpayer that is only a reminder; with several the figures could be in the
 * wrong person's return, so every figure that reads the account's transactions is Needs review.
 */
export function newAccounts(settings: Settings | undefined, activities: TaxActivity[]) {
  const several = (settings?.taxpayers.length ?? 0) > 1;
  const issues = new Map<string, Issue>();
  // Before the first setup, the setup screen asks about every account at once.
  for (const { accountId } of activities)
    if (!issues.has(accountId) && isNewAccount(settings, accountId))
      issues.set(accountId, {
        code: several ? 'account_owner_unknown' : 'account_new',
        accountId,
        message: `Say whose tax return this account belongs to, or that it isn’t included in any. Until then it counts under ${settings!.taxpayers[0]!.name}.`,
      });
  const marking = several ? [...issues.values()] : [];
  const ofHolding = unknownOwners(marking, activities);
  /** Holdings the new accounts have traded: the 45-day test counts units across accounts. */
  const traded = (assetId: string | null) =>
    marking.filter((issue) =>
      activities.some((a) => a.accountId === issue.accountId && a.assetId === assetId),
    );
  return {
    issues: [...issues.values()],
    ofHolding,
    /** A figure of the account's own: a statement, or interest. */
    reviewed: <T extends Reviewed>(accountId: string, figure: T): T =>
      mark(
        figure,
        marking.filter((i) => i.accountId === accountId),
      ),
    reviewedSale: (d: Disposal): Disposal => ownerReviewed(d, ofHolding),
    reviewedParcel: (p: Parcel): Parcel => mark(p, ofHolding(p.accountId, p.assetId, null)),
    /** A payment, whose amounts have a status of their own (its labels read it). */
    reviewedPayment: (i: IncomeItem): IncomeItem => {
      const found = marking.filter((x) => x.accountId === i.accountId);
      if (!found.length) return i;
      const amounts = i.amountsStatus === 'needs_review' ? (i.amountsReasons ?? i.reasons) : [];
      return {
        ...i,
        amountsStatus: 'needs_review',
        amountsReasons: uniqueReasons(amounts, becauseOf(...found)),
        reasons: uniqueReasons(i.reasons, becauseOf(...found)),
      };
    },
    /**
     * The new accounts whose franking credits decide whether a taxpayer's year is within the
     * $5,000 small shareholder exemption (former ITAA 1936 s 160APHT(1)(b)): the total is over it
     * with them and not without, whoever they belong to. `income` and `statements` are everyone's.
     */
    exemptionDoubt: (
      taxpayer: Taxpayer,
      year: { income: IncomeItem[]; statements: StatementResult[] },
      fy: number,
      income: IncomeItem[],
      statements: StatementResult[],
    ): Issue[] => {
      if (!marking.length || taxpayer.entity !== 'individual') return [];
      const isNew = (id: string) => marking.some((i) => i.accountId === id);
      const total = (xs: IncomeItem[], sts: StatementResult[]) =>
        smallShareholderTotal(xs, sts).totalCredits;
      const known = total(
        year.income.filter((i) => !isNew(i.accountId)),
        year.statements.filter((st) => !isNew(st.statement.accountId)),
      );
      const theirs = marking.map((issue) => ({
        issue,
        credits: total(
          income.filter((i) => i.fy === fy && i.accountId === issue.accountId),
          statements.filter(
            (st) => st.statement.fy === fy && st.statement.accountId === issue.accountId,
          ),
        ),
      }));
      const most = theirs.reduce((t, x) => t + x.credits, known);
      return known <= SMALL_SHAREHOLDER_THRESHOLD_AUD && most > SMALL_SHAREHOLDER_THRESHOLD_AUD
        ? theirs.filter((x) => x.credits > 0).map((x) => x.issue)
        : [];
    },
    /** The year's trust franking credits (13Q, 20F), when the exemption is in doubt. */
    reviewedTrust: (
      credit: Reviewed | undefined,
      doubt: Issue[],
      statements: StatementResult[],
    ): Reviewed | undefined =>
      doubt.length && smallShareholderTotal([], statements).totalCredits > 0
        ? combine([credit], becauseOf(...doubt))
        : credit,
    /**
     * A franking credit the 45-day test decided (former ITAA 1936 s 160APHO): the test counts
     * the holding's units in all of the taxpayer's accounts, and the new one may be theirs or not.
     * Or any credit, when whether the test applies at all is in doubt (`exemptionDoubt`).
     */
    reviewedCredit: (l: IncomeLine, doubt: Issue[]): IncomeLine => {
      const found = [
        ...new Set([
          ...(l.holdingPeriod ? traded(l.assetId) : []),
          ...(l.frankingCreditAud > 0 ? doubt : []),
        ]),
      ];
      if (!found.length) return l;
      const credit = l.creditStatus === 'needs_review' ? (l.creditReasons ?? l.reasons) : [];
      return {
        ...l,
        creditStatus: 'needs_review',
        creditReasons: uniqueReasons(credit, becauseOf(...found)),
        reasons: uniqueReasons(l.reasons, becauseOf(...found)),
      };
    },
  };
}
