import type { Annotation } from './types';

/**
 * Storage key of an annotation within its FY shard: `<kind>:<id>`, where id is the
 * parcelId for opening parcels, else the activityId (design spec, "Storage keys").
 */
export function annotationKeyOf(a: Annotation): string {
  if (a.kind === 'distribution') return statementKey(a.accountId, a.assetId, a.fy);
  if (a.kind === 'transition_snapshot') return `transition_snapshot:${a.assetId}`;
  return a.kind === 'opening_parcel' ? `${a.kind}:${a.parcelId}` : `${a.kind}:${a.activityId}`;
}

/** One AMMA per account (HIN), holding and income year. */
export const statementKey = (accountId: string, assetId: string, fy: number) =>
  `distribution:${accountId}:${assetId}:${fy}`;
