// The other part of a dividend partly reinvested, and whether the payment editor counts the two as
// one (design spec, "Reinvested dividends").
import { useState } from 'react';
import {
  activityFingerprint,
  canPair,
  dividendParts,
  fingerprintMatches,
  otherPartOf,
  pairProblem,
  type Annotation,
  type DividendAnnotation,
  type TaxActivity,
} from '../../engine';

export function useDividendParts({
  activity,
  saved,
  activities,
  annotations,
  trust,
}: {
  activity: TaxActivity;
  saved: DividendAnnotation | undefined;
  activities: TaxActivity[];
  /** Everything saved, as another payment's details can count one of the parts. */
  annotations: Annotation[];
  /** A trust's payments are never combined. */
  trust: boolean;
}) {
  const savedOther = activities.find((a) => a.id === saved?.pairedWith?.activityId);
  const other = trust
    ? undefined
    : savedOther && canPair(activity, savedOther)
      ? savedOther
      : otherPartOf(activity, activities);
  const detailsOf = (id: string | undefined) =>
    annotations.find((a): a is DividendAnnotation => a.kind === 'dividend' && a.activityId === id);
  const otherDetails = other && detailsOf(other.id);
  // The entry agreed to, not only that one was: another in its place has to be agreed to again.
  const [combinedWith, setCombinedWith] = useState(
    saved ? saved.pairedWith?.activityId : otherDetails ? undefined : other?.id,
  );
  const pairedWith = other && combinedWith === other.id ? other : undefined;
  const pair = pairedWith && {
    activityId: pairedWith.id,
    fingerprint: activityFingerprint(pairedWith),
  };
  return {
    other,
    savedOther,
    otherDetails,
    pairedWith,
    pair,
    parts: pairedWith && dividendParts(activity, pairedWith),
    setCombined: (on: boolean) => setCombinedWith(on ? other?.id : undefined),
    /** Why the two would still be counted separately once saved, or null. */
    conflict: pair
      ? pairProblem(
          { activityId: activity.id, pairedWith: pair },
          new Map(activities.map((a) => [a.id, a])),
          annotations.filter((a) => a !== otherDetails),
        )
      : null,
    /** The other part saved with these details has changed, or gone. */
    otherChanged:
      !trust &&
      saved?.pairedWith != null &&
      !fingerprintMatches(savedOther, saved.pairedWith.fingerprint),
  };
}
