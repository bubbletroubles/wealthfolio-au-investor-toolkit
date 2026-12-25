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
  tfnForParts,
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
  // What was agreed to: which entry, and replacing its details as they were then. Another entry in
  // its place, or details changed since, have to be agreed to again. Opening this agrees to replace
  // none: a saved pair's other part has details only if they were saved since, or a save was cut off.
  const [agreed, setAgreed] = useState<{ id: string; details?: DividendAnnotation } | undefined>(
    () => {
      const id = saved ? saved.pairedWith?.activityId : otherDetails ? undefined : other?.id;
      return id == null ? undefined : { id };
    },
  );
  const pairedWith = other && agreed?.id === other.id ? other : undefined;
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
    setCombined: (on: boolean) =>
      setAgreed(on && other ? { id: other.id, details: otherDetails } : undefined),
    /** What saving the two as one replaces. */
    replaces: pairedWith && { key: `dividend:${pairedWith.id}`, was: agreed?.details },
    /** The details to be replaced aren't those agreed to. */
    detailsChanged:
      pairedWith != null &&
      otherDetails != null &&
      JSON.stringify(otherDetails) !== JSON.stringify(agreed?.details),
    /** Why the two would still be counted separately once saved, or null. */
    conflict: pair
      ? pairProblem(
          { activityId: activity.id, pairedWith: pair },
          new Map(activities.map((a) => [a.id, a])),
          annotations.filter((a) => a !== otherDetails),
        )
      : null,
    /** TFN withheld entered from a statement, and the details that give the other part its own back. */
    tfnFor: (fieldIsTfn: boolean) => {
      const { givenBack, ...tfn } = tfnForParts({
        activity,
        saved,
        other: pairedWith,
        otherSaved: otherDetails,
        fieldIsTfn,
      });
      const was = saved?.pairedWith;
      const details: DividendAnnotation | undefined =
        givenBack == null || !was || !savedOther
          ? undefined
          : {
              kind: 'dividend',
              activityId: savedOther.id,
              // As it was then, so a change since is Needs review.
              fingerprint: was.fingerprint,
              status: 'confirmed',
              updatedAt: new Date().toISOString(),
              takenAs: savedOther.subtype === 'DRIP' ? 'drp' : 'cash',
              tfnWithheldAud: givenBack,
            };
      return { ...tfn, givenBack: details };
    },
    /** The other part saved with these details has changed, or gone. */
    otherChanged:
      !trust &&
      saved?.pairedWith != null &&
      !fingerprintMatches(savedOther, saved.pairedWith.fingerprint),
  };
}
