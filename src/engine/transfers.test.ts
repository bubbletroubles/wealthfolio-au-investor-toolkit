// Transfers between accounts and the opening parcels saved against them. Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { act, buy, sell } from './test-helpers';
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

describe('a split while units move between accounts (ATO, "Share splits and consolidations")', () => {
  for (const splitIn of ['acc1', 'acc2'])
    it(`all the new units arrive, with the split recorded in ${splitIn}`, () => {
      const r = computeTax({
        activities: [
          buy('2025-07-01', 100, 10),
          act({ type: 'TRANSFER_OUT', date: '2025-08-01', quantity: 100, sourceGroupId: 'g' }),
          act({ type: 'SPLIT', date: '2025-08-03', amount: 2, accountId: splitIn }),
          act({
            type: 'TRANSFER_IN',
            date: '2025-08-05',
            quantity: 200,
            sourceGroupId: 'g',
            accountId: 'acc2',
          }),
          sell('2025-09-01', 200, 6, { accountId: 'acc2' }),
        ],
        annotations: [],
        assetDefaults: [],
      });
      expect(r.issues.some((i) => i.code === 'oversold')).toBe(false);
      const sale = r.years.find((y) => y.fy === 2026)!.disposals[0]!;
      expect(sale.units).toBe(200);
      expect(sale.costBase).toBeCloseTo(1000, 6);
    });
});
