// Cost base entries in Wealthfolio that no annual tax statement matches: left over when a
// statement is corrected, deleted or moved after its AMIT change was added. The add-on never
// edits them, so it says which they are (design spec, "Entries no statement matches"; ITAA 1997
// s 104-107B: one AMIT cost base net amount a year).
import { SUBTYPE_NOTIONAL_DISTRIBUTION, SUBTYPE_RETURN_OF_CAPITAL } from './activity-steps';
import { AMIT_MATCH_MONTHS_AFTER } from './amit-adjustments';
import { fyLabel, fyRange, monthsAfter } from './dates';
import { fingerprintMatches } from './fingerprint';
import { becauseOf, combine } from './review';
import type { StatementResult } from './statements';
import type { AdjustmentRecords, Issue, TaxActivity } from './types';

/** The reference in the comment of an entry the add-on added from 1.8.1. */
export const ADJUSTMENT_REF = /AUIT-[0-9A-Z]{6}/;
/** What its comment said up to 1.8.0. */
const OLD_COMMENT = 'Created by Australian Investor Toolkit';

export const isAmitEntry = (a: TaxActivity) =>
  a.type === 'ADJUSTMENT' &&
  (a.subtype === SUBTYPE_RETURN_OF_CAPITAL || a.subtype === SUBTYPE_NOTIONAL_DISTRIBUTION);

/** Whether the add-on added it: by its saved ID, else by its comment. */
export const addedByToolkit = (a: TaxActivity, records: AdjustmentRecords = {}) =>
  records[a.id]?.made === true ||
  ADJUSTMENT_REF.test(a.notes ?? '') ||
  (a.notes ?? '').includes(OLD_COMMENT);

/** The statement year in the add-on's own comment, this version's or 1.8.0's. */
const COMMENT_YEAR =
  /(FY \d{4}\/\d{2}) AMIT (?:excess|shortfall)\. Added by AU|from the (FY \d{4}\/\d{2}) annual tax statement\. Created by/;

/** The statement year an entry the add-on added is for: from its comment, else as saved. */
export function addedForYear(a: TaxActivity, records: AdjustmentRecords = {}): number | undefined {
  const match = COMMENT_YEAR.exec(a.notes ?? '');
  const label = match?.[1] ?? match?.[2];
  return label ? Number(label.slice(3, 7)) + 1 : records[a.id]?.fy;
}

const money = (n: number) => `$${Math.abs(n).toFixed(2)}`;

/** What a statement says its cost base change is. */
function statementSays({ amit }: StatementResult['statement']): string {
  if (amit.excess && amit.shortfall)
    return `${money(amit.excess)} excess and ${money(amit.shortfall)} shortfall`;
  if (amit.excess) return `${money(amit.excess)} excess (a return of capital)`;
  if (amit.shortfall) return `${money(amit.shortfall)} shortfall (a notional distribution)`;
  return 'there is no cost base change';
}

function describe(a: TaxActivity, draft: boolean): string {
  const kind =
    a.subtype === SUBTYPE_RETURN_OF_CAPITAL ? 'return of capital' : 'notional distribution';
  return `a ${money(a.amount ?? 0)} ${kind} dated ${a.date}${draft ? ' (a draft)' : ''}`;
}

/**
 * Entries the user said are something else, unchanged since: never counted as a statement's
 * change, and nothing asks about them.
 */
export function keptEntries(
  entries: TaxActivity[],
  records: AdjustmentRecords = {},
  fingerprint?: (a: TaxActivity) => string,
): Set<string> {
  return new Set(
    entries
      .filter((a) => {
        const kept = records[a.id]?.kept;
        return kept != null && (!fingerprint || fingerprintMatches(a, kept, fingerprint));
      })
      .map((a) => a.id),
  );
}

export interface LeftOverEntries {
  /** The statements' items, with those about the entries. */
  issues: Issue[];
  /** By activity ID: the item said about it. */
  flagged: Map<string, Issue>;
  /** By statement key: the items about the entries for its year that don't match it. */
  byStatement: Map<string, Issue[]>;
}

/**
 * Entries no statement matches. One for a statement's account, holding and year is left over
 * from it, whoever added it; one the add-on added with no such statement is orphaned. One typed
 * in by hand with no statement is left to "enter that year's statement".
 */
export function leftOverEntries(input: {
  statements: StatementResult[];
  activities: TaxActivity[];
  drafts: TaxActivity[];
  records: AdjustmentRecords;
  kept: Set<string>;
  /** The statements' own items: "not posted" gives way where an entry is left over. */
  statementIssues: Issue[];
  fyStart: string;
  fingerprint?: (a: TaxActivity) => string;
}): LeftOverEntries {
  const { statements, records, fyStart, fingerprint } = input;
  const matched = new Set(
    statements.flatMap((s) => [...(s.amitPosted.ids ?? []), ...(s.amitDrafted.ids ?? [])]),
  );
  const found: LeftOverEntries = {
    issues: [],
    flagged: new Map(),
    byStatement: new Map(),
  };
  const drafts = new Set(input.drafts.map((a) => a.id));
  for (const a of [...input.activities, ...input.drafts]) {
    if (!isAmitEntry(a) || !a.assetId || matched.has(a.id)) continue;
    if (input.kept.has(a.id)) continue;
    const theirs = statements.filter(
      ({ statement: s }) => s.accountId === a.accountId && s.assetId === a.assetId,
    );
    // One the add-on added is its own year's, wherever it has been re-dated to. Otherwise the
    // statement whose year it is dated in, else one it is dated in the months after.
    const year = addedForYear(a, records);
    const near = theirs.filter(({ statement: s }) => {
      const { start, end } = fyRange(s.fy, fyStart);
      return a.date >= start && a.date <= monthsAfter(end, AMIT_MATCH_MONTHS_AFTER);
    });
    // One typed in July to December could be that year's or the year before's. As when an
    // unmatched entry is applied, it is the earlier one's: here, while that one waits for a change.
    const waiting = near.find(
      (s) =>
        (s.statement.amit.excess && !s.amitPosted.excess && !s.amitDrafted.excess) ||
        (s.statement.amit.shortfall && !s.amitPosted.shortfall && !s.amitDrafted.shortfall),
    );
    const dated = near.find(({ statement: s }) => a.date <= fyRange(s.fy, fyStart).end);
    const st =
      year != null
        ? theirs.find(({ statement: s }) => s.fy === year)
        : (waiting ?? dated ?? near.at(0));
    if (!st && !addedByToolkit(a, records)) continue;
    const what = describe(a, drafts.has(a.id));
    const issue: Issue = {
      code: 'amit_adjustment_no_statement',
      activityId: a.id,
      entry: what,
      ...(fingerprint && { entryFingerprint: fingerprint(a) }),
      assetId: a.assetId,
      accountId: a.accountId,
      ...(st && { fy: st.statement.fy, annotationKey: st.key }),
      message: st
        ? a.date < fyRange(st.statement.fy, fyStart).start ||
          a.date > monthsAfter(fyRange(st.statement.fy, fyStart).end, AMIT_MATCH_MONTHS_AFTER)
          ? `Wealthfolio has ${what}, added for the ${fyLabel(st.statement.fy)} annual tax statement but dated outside that year. Correct its date or delete it in Wealthfolio.`
          : `Wealthfolio has ${what}, but the ${fyLabel(st.statement.fy)} annual tax statement says ${statementSays(st.statement)}. Edit or delete it in Wealthfolio, or keep it if it is something else.`
        : `Wealthfolio has ${what} that this add-on added, and no annual tax statement matches it. Delete it in Wealthfolio, enter its statement, or keep it if it is something else.`,
    };
    found.issues.push(issue);
    found.flagged.set(a.id, issue);
    if (st) found.byStatement.set(st.key, [...(found.byStatement.get(st.key) ?? []), issue]);
  }
  // Adding the change the statement says isn't there would double the one that is.
  // One with both sides filled in is still told to correct them.
  const bothSides = new Set(
    statements.filter(({ statement: s }) => s.amit.excess && s.amit.shortfall).map((s) => s.key),
  );
  found.issues.unshift(
    ...input.statementIssues.filter(
      (i) =>
        i.code !== 'amit_adjustment_not_posted' ||
        !found.byStatement.has(i.annotationKey ?? '') ||
        bothSides.has(i.annotationKey ?? ''),
    ),
  );
  return found;
}

/** A statement with entries left over: nothing more is offered, and its cost base needs review. */
export function withLeftOver(st: StatementResult, found: LeftOverEntries): StatementResult {
  // Noted before the entries left over add their own reasons to the cost base.
  const noted: StatementResult =
    st.costBase?.status === 'needs_review' ? { ...st, datesInDoubt: true } : st;
  const others = found.byStatement.get(st.key);
  if (!others) return noted;
  return {
    ...noted,
    others,
    amitDrafts: [],
    costBase: combine([st.costBase], becauseOf(...others)),
  };
}
