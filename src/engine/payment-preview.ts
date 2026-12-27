// What a payment's row would say with the details on screen saved, so its editor never says it is
// surer than the lists do (design spec, "45-day holding period rule").
import { computeTax } from './compute';
import type { ComputeInput } from './compute-types';
import type { IncomeLine } from './franking';
import { annotationKeyOf } from './keys';
import type { AssetDefaults, DividendAnnotation } from './types';

/**
 * The payment's line with these details in place of the ones saved. The whole calculation, as its
 * franking credit depends on every other credit of the year (former ITAA 1936 s 160APHT).
 */
export function previewPayment(
  input: ComputeInput,
  draft: DividendAnnotation,
  /** What saving them changes too: the holding's type, and the other part's details they replace. */
  also: { defaults: AssetDefaults; replaces?: string | undefined },
): IncomeLine | undefined {
  const gone = new Set([annotationKeyOf(draft), also.replaces]);
  const { years } = computeTax({
    ...input,
    annotations: [...input.annotations.filter((a) => !gone.has(annotationKeyOf(a))), draft],
    assetDefaults: [
      ...input.assetDefaults.filter((d) => d.assetId !== also.defaults.assetId),
      also.defaults,
    ],
  });
  return years.flatMap((y) => y.income).find((i) => i.activityId === draft.activityId);
}
