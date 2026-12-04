// Transfers between accounts and the opening parcels saved against them. Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { activityFingerprint } from './fingerprint';
import { act } from './test-helpers';
import { openingSetStatus } from './transfers';
import type { OpeningParcel } from './types';

describe('status of a saved opening parcel set, as the parcels see it (CLAUDE.md, fingerprints)', () => {
  const tin = act({
    type: 'TRANSFER_IN',
    date: '2025-08-01',
    quantity: 100,
    id: 'tin',
    accountId: 'acc2',
  });
  const op = (units: number, fingerprint = activityFingerprint(tin)): OpeningParcel => ({
    kind: 'opening_parcel',
    activityId: 'tin',
    fingerprint,
    parcelId: 'op_tin_1',
    acquired: '2020-01-01',
    units,
    costBaseAud: 1000,
    status: 'confirmed',
    updatedAt: '',
  });

  it('matching parcels for an unchanged, unpaired transfer keep their own status', () => {
    expect(openingSetStatus(tin, [op(100)], [tin])).toBe('confirmed');
  });

  it('the transfer changed in Wealthfolio since the save: Needs review', () => {
    expect(openingSetStatus(tin, [op(100, 'old')], [tin])).toBe('needs_review');
  });

  it('parcels that don’t add up to the units transferred: Needs review', () => {
    expect(openingSetStatus(tin, [op(80)], [tin])).toBe('needs_review');
  });

  it('the transfer is now paired with a transfer out, so the set isn’t used: Needs review', () => {
    const out = act({ type: 'TRANSFER_OUT', date: '2025-08-01', quantity: 100, accountId: 'acc1' });
    expect(openingSetStatus(tin, [op(100)], [out, tin])).toBe('needs_review');
  });
});
