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
export function activityFingerprint(a: TaxActivity): string {
  const text = [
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
  ].join('|');
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Whether saved details still match the activity they were saved for. */
export function fingerprintMatches(
  a: TaxActivity,
  saved: string,
  fingerprint: (a: TaxActivity) => string = activityFingerprint,
): boolean {
  return saved === fingerprint(a);
}
