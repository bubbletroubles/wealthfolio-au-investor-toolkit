// Annotation integrity (design spec, "Integrity"): an annotation whose activity
// changed in Wealthfolio since it was saved is stale; one whose activity no longer
// exists (or is no longer POSTED) is orphaned.
import { annotationKeyOf } from './keys';
import { fingerprintMatches } from './fingerprint';
import type { Annotation, Issue, TaxActivity } from './types';

export interface IntegrityResult {
  /** Annotation keys (`<kind>:<id>`) whose activity changed since save. */
  stale: Set<string>;
  orphaned: Annotation[];
  issues: Issue[];
}

export function checkAnnotations(
  activities: TaxActivity[],
  annotations: Annotation[],
  fingerprint: (a: TaxActivity) => string,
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
    } else if (!fingerprintMatches(activity, ann.fingerprint, fingerprint)) {
      stale.add(annotationKeyOf(ann));
      issues.push({
        code: 'annotation_stale',
        activityId: ann.activityId,
        assetId: activity.assetId,
        annotationKey: annotationKeyOf(ann),
        message:
          'Activity changed in Wealthfolio since its details were saved: check them and save again.',
      });
    }
  }
  return { stale, orphaned, issues };
}
