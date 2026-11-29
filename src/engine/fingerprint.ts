import type { TaxActivity } from '../engine/types';

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

const VERSION = 'v2:';

/**
 * Fingerprint of the activity fields an annotation depends on. A different
 * fingerprint later means the activity was edited in Wealthfolio and the
 * annotation is stale (design spec, "Integrity"). v2 adds tax, fee, unit price
 * and account, which dividend details and statement payment checks depend on.
 * FNV-1a 32-bit: a change detector, not a security hash.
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
  ].join('|');
  return VERSION + fnv1a(text);
}

/** The v1 fingerprint (type, subtype, date, quantity, amount, asset, symbol), for details saved before v2. */
export function legacyFingerprint(a: TaxActivity): string {
  return fnv1a([a.type, a.subtype ?? '', a.date, a.quantity ?? '', a.amount ?? '', a.assetId ?? '', a.symbol ?? ''].join('|'));
}

/**
 * Whether saved details still match the activity. A v1 fingerprint is compared
 * with the v1 fields, so upgrading does not flag every saved detail at once; it
 * becomes v2 the next time the details are saved.
 */
export function fingerprintMatches(
  a: TaxActivity,
  saved: string,
  fingerprint: (a: TaxActivity) => string = activityFingerprint,
): boolean {
  return saved.startsWith(VERSION) ? saved === fingerprint(a) : saved === legacyFingerprint(a);
}
