// Why a parcel's figures need review (design spec, "Why a figure needs review"): helpers for
// buildParcels, kept out of parcels.ts (CLAUDE.md, "File size and layout").
import type { AmitWeighting } from './parcels';
import { becauseOf, combine, noFix, type Reviewed } from './review';
import { isAudCode } from './foreign-currency';
import type { ReviewReason, TaxActivity } from './types';

/**
 * Why a CGT event's date makes it Needs review: from 1 July 2027 the new CGT rules apply, which
 * aren't built yet; acquired on 29 February and sold the day after the 28 February anniversary,
 * whether it was held 12 months (s 115-25(1)) is unclear. Each names the holding it is about.
 */
export function datingReasons(
  post2027: boolean,
  dt: { leapDayAmbiguous?: boolean },
  assetId: string,
): ReviewReason[] | undefined {
  const out = [
    ...(post2027
      ? noFix(
          'From 1 July 2027 the new CGT rules apply, which the add-on does not apply yet.',
          assetId,
        )
      : []),
    ...(dt.leapDayAmbiguous
      ? noFix(
          'Acquired on 29 February and sold the day after the 28 February anniversary: whether it was held for 12 months, for the discount, needs checking with your tax agent.',
          assetId,
        )
      : []),
  ];
  return out.length ? out : undefined;
}

/**
 * How sure an AMIT cost base change spread by record dates is, and why it needs review. Its
 * notes name the holding, so a total lists them once per holding.
 */
export function weightedReview(a: TaxActivity, w: AmitWeighting, datesCertain: boolean): Reviewed {
  // A change in a foreign currency is Needs review for that too, beside whatever its dates say.
  const currency =
    !isAudCode(a.currency) &&
    noFix(
      `Cost base change in ${a.currency}: foreign currency conversion is not supported yet for it, so the amount is used as entered.`,
      a.assetId ?? undefined,
    );
  return combine([datesReview(w, datesCertain, a.assetId ?? undefined)], currency);
}

/** How sure the record dates make the spread. */
function datesReview(w: AmitWeighting, datesCertain: boolean, assetId?: string): Reviewed {
  const saved: Reviewed = { status: w.datesStatus ?? 'confirmed', reasons: w.datesReasons };
  if (w.recordDates)
    return combine([
      saved,
      { status: datesCertain && !w.yearEstimated ? 'confirmed' : 'estimated' },
    ]);
  // No record dates: exact when units were steady all year; otherwise not known.
  if (w.unitsSteady)
    return combine([saved, { status: w.yearEstimated ? 'estimated' : 'confirmed' }]);
  return combine(
    [saved],
    w.datesMissing?.length
      ? becauseOf(...w.datesMissing)
      : noFix(
          "Units changed during the fund's year and the record dates of its distributions aren't entered, so this AMIT cost base change can't be shared between parcels exactly.",
          assetId,
        ),
  );
}
