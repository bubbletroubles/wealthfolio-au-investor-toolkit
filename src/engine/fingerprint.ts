import type { TaxActivity } from './types';

/**
 * Fingerprint of every activity field a calculation reads. A different
 * fingerprint later means the activity was edited in Wealthfolio and the details
 * saved for it are stale (design spec, "Integrity"). FNV-1a 32-bit: a change
 * detector, not a security hash.
 *
 * Released versions have saved these, so never change the fields in place: every saved
 * detail would turn Needs review. Add a new prefixed version and compare saved
 * fingerprints by the version they were made with (CLAUDE.md, "Core rules").
 */
function fieldsV1(a: TaxActivity): (string | number)[] {
  return [
    a.type,
    a.subtype ?? '',
    a.date,
    a.quantity ?? '',
    a.amount ?? '',
    a.assetId ?? '',
    a.symbol ?? '',
    a.tax ?? '',
    a.fee ?? '',
    a.unitPrice ?? '',
    a.accountId,
    a.currency ?? '',
    a.sourceGroupId ?? '',
    a.createdAt ?? '',
  ];
}

/** FNV-1a 32-bit of the fields joined: a change detector, not a security hash. */
export function fnv1a(fields: (string | number)[]): string {
  const text = fields.join('|');
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Version 2 adds the exchange rate, read since foreign currency trades are converted. */
const V2 = 'v2:';

/** The fingerprint to save with details: always the latest version. */
export function activityFingerprint(a: TaxActivity): string {
  return V2 + fnv1a([...fieldsV1(a), a.fxRate ?? '']);
}

/** The fingerprint versions up to 0.5.0 saved, with no prefix. Only to compare with those. */
export const fingerprintV1 = (a: TaxActivity): string => fnv1a(fieldsV1(a));

/**
 * Whether saved details still match the activity, by the version they were saved with. Details
 * with no fingerprint (an edited or damaged backup) don't match, so they are Needs review.
 */
export function fingerprintMatches(
  a: TaxActivity | undefined,
  saved: string | undefined,
  fingerprint: (a: TaxActivity) => string = activityFingerprint,
): boolean {
  if (!a || typeof saved !== 'string') return false;
  return saved === (saved.startsWith(V2) ? fingerprint(a) : fingerprintV1(a));
}
