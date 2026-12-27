// Annotation integrity (design spec, "Integrity"): an annotation whose activity
// changed in Wealthfolio since it was saved is stale; one whose activity no longer
// exists (or is no longer POSTED) is orphaned.
import { isCapitalReturn } from './capital-returns';
import { pairProblem, partsLeftOver } from './drp-pairs';
import { annotationKeyOf } from './keys';
import { fingerprintMatches } from './fingerprint';
import { becauseOf } from './review';
import type { Annotation, Issue, ReviewReason, TaxActivity } from './types';

export interface IntegrityResult {
  /** Annotation keys (`<kind>:<id>`) whose activity changed since save. */
  stale: Set<string>;
  orphaned: Annotation[];
  /** Payments left without the details they shared, by activity, and why they need review. */
  leftOver: Map<string, Issue>;
  issues: Issue[];
}

export function checkAnnotations(
  activities: TaxActivity[],
  annotations: Annotation[],
  fingerprint: (a: TaxActivity) => string,
  /** A trust's payments are never combined, so a pair saved before its type was set isn't read. */
  isTrust: (assetId: string) => boolean = () => false,
): IntegrityResult {
  const byId = new Map(activities.map((a) => [a.id, a]));
  const stale = new Set<string>();
  const orphaned: Annotation[] = [];
  const issues: Issue[] = [];
  for (const ann of annotations) {
    // Statements cover several payments; compute checks those (statement_payments_changed).
    if (ann.kind === 'distribution' || ann.kind === 'transition_snapshot') continue;
    const activity = byId.get(ann.activityId);
    if (!activity) {
      orphaned.push(ann);
      issues.push({
        code: 'annotation_orphaned',
        activityId: ann.activityId,
        annotationKey: annotationKeyOf(ann),
        message:
          'Saved details for an activity that no longer exists or is no longer posted: delete them or keep them.',
      });
      continue;
    }
    // A dividend saved as one with the activity for its other part depends on both. A return of
    // capital is never part of one: a link from when it was a dividend only marks the other part
    // as left over, until that has details of its own.
    const paired =
      ann.kind === 'dividend' &&
      ann.pairedWith &&
      !isCapitalReturn(activity) &&
      !isTrust(activity.assetId ?? '')
        ? ann
        : null;
    const pair = paired?.pairedWith;
    const problem = paired && pairProblem(paired, byId, annotations);
    const changed =
      !fingerprintMatches(activity, ann.fingerprint, fingerprint) ||
      (pair != null &&
        !fingerprintMatches(byId.get(pair.activityId), pair.fingerprint, fingerprint));
    if (problem != null || changed) {
      stale.add(annotationKeyOf(ann));
      issues.push({
        code: 'annotation_stale',
        activityId: ann.activityId,
        assetId: activity.assetId,
        annotationKey: annotationKeyOf(ann),
        message:
          problem ??
          'Activity changed in Wealthfolio since its details were saved: check them and save again.',
      });
    }
  }
  const leftOver = new Map<string, Issue>();
  for (const a of partsLeftOver(byId, annotations)) {
    if (isTrust(a.assetId ?? '')) continue;
    const issue: Issue = {
      code: 'annotation_stale',
      activityId: a.id,
      assetId: a.assetId,
      message:
        'This was saved as one dividend with another payment, which has since changed or gone from Wealthfolio: check this payment and save its details.',
    };
    leftOver.set(a.id, issue);
    issues.push(issue);
  }
  return { stale, orphaned, leftOver, issues };
}

/** Why details whose activity changed need review: their annotation_stale item. */
export function staleReasons(integrity: IntegrityResult, key: string): ReviewReason[] {
  return becauseOf(
    ...integrity.issues.filter((i) => i.code === 'annotation_stale' && i.annotationKey === key),
  );
}

/** Details as the calculations use them: stale ones are Needs review, saying why. */
export function reviewIfStale<T extends Annotation>(integrity: IntegrityResult, x: T): T {
  const key = annotationKeyOf(x);
  return integrity.stale.has(key)
    ? { ...x, status: 'needs_review' as const, reasons: staleReasons(integrity, key) }
    : x;
}
