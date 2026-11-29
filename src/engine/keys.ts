import type { Annotation } from './types';

/**
 * Storage key of an annotation within its FY shard: `<kind>:<id>`, where id is the
 * parcelId for opening parcels, else the activityId (design spec, "Storage keys").
 */
export function annotationKeyOf(a: Annotation): string {
  return a.kind === 'opening_parcel' ? `${a.kind}:${a.parcelId}` : `${a.kind}:${a.activityId}`;
}
