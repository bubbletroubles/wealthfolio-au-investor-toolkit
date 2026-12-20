// Why a figure needs review (design spec, "Why a figure needs review"). A Needs review figure
// carries its reasons beside its status, and combining figures combines their reasons, so a
// figure is never Needs review without saying why.
import { worstStatus } from './status';
import type { Issue, ReviewReason, Status } from './types';

/** Anything with a status that can say why it needs review. */
export interface Reviewed {
  status: Status;
  reasons?: ReviewReason[];
}

/** The key Needs data lists an item by: two items with one key are the same item. */
export const issueKey = (i: Issue): string =>
  [i.code, i.activityId, i.annotationKey, i.assetId, i.accountId, i.fy, i.taxpayerId]
    .map((x) => x ?? '')
    .join('|');

/** The key a reason is listed once by: per holding, for a reason that names one. */
export const reasonKey = (r: ReviewReason): string => {
  switch (r.kind) {
    case 'issue':
      return `issue:${issueKey(r.issue)}`;
    case 'no_price':
      return `price:${r.assetId}:${r.date}`;
    case 'no_rate':
      return `rate:${r.assetId ?? ''}:${r.currency}:${r.date}`;
    case 'no_fix':
      return `note:${r.assetId ?? ''}:${r.message}`;
  }
};

/** Reasons in order, each once. */
export function uniqueReasons(...lists: (ReviewReason[] | undefined)[]): ReviewReason[] {
  const seen = new Set<string>();
  const out: ReviewReason[] = [];
  for (const list of lists)
    for (const r of list ?? []) {
      const k = reasonKey(r);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(r);
    }
  return out;
}

export const becauseOf = (...issues: Issue[]): ReviewReason[] =>
  issues.map((issue) => ({ kind: 'issue', issue }));

/**
 * A reason with nothing for the user to fix: the add-on can't work it out, or doesn't yet.
 * `assetId`: the holding it is about, when it is about one.
 */
export const noFix = (message: string, assetId?: string): ReviewReason[] => [
  { kind: 'no_fix', message, ...(assetId && { assetId }) },
];

/** The reasons of the figures that need review; the others have nothing to explain. */
export const reasonsOf = (...figures: (Reviewed | undefined)[]): ReviewReason[] =>
  uniqueReasons(...figures.map((f) => (f?.status === 'needs_review' ? f.reasons : undefined)));

/**
 * worstStatus for figures: the least certain status, with the reasons of every input that
 * needs review. `extra` is set when this step itself makes the figure Needs review.
 */
export function combine(
  figures: (Reviewed | undefined)[],
  extra?: ReviewReason[] | false | null,
): Reviewed {
  const status = worstStatus(...figures.map((f) => f?.status), extra ? 'needs_review' : undefined);
  if (status !== 'needs_review') return { status };
  return { status, reasons: uniqueReasons(reasonsOf(...figures), extra || undefined) };
}

/**
 * Reasons that name a Needs data item by its code and activity only (made where the full item
 * isn't at hand, as in the 45-day test) swapped for the item Needs data lists, so the panel
 * links to it.
 */
export function linkIssues(reasons: ReviewReason[], issues: Issue[]): ReviewReason[] {
  return reasons.map((r) => {
    if (r.kind !== 'issue') return r;
    const listed = issues.find(
      (i) => i.code === r.issue.code && i.activityId === r.issue.activityId,
    );
    return listed ? { kind: 'issue', issue: listed } : r;
  });
}

/** A figure's reasons field: present only while it needs review. */
export const withReasons = (r: Reviewed): { status: Status; reasons?: ReviewReason[] } =>
  r.status === 'needs_review'
    ? { status: r.status, reasons: r.reasons ?? [] }
    : { status: r.status };
