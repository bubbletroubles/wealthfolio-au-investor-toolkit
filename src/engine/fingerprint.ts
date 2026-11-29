import type { TaxActivity } from '../engine/types';

/**
 * Fingerprint of the activity fields an annotation depends on (type, date,
 * quantity, amount, symbol). A different fingerprint later means the activity was
 * edited in Wealthfolio and the annotation is stale (design spec, "Integrity").
 * FNV-1a 32-bit: a change detector, not a security hash.
 */
export function activityFingerprint(a: TaxActivity): string {
  const text = [a.type, a.subtype ?? '', a.date, a.quantity ?? '', a.amount ?? '', a.assetId ?? '', a.symbol ?? ''].join('|');
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}
