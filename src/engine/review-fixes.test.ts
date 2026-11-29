// Regression tests for the code review of 29 Nov 2026. Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint, fingerprintMatches, legacyFingerprint } from './fingerprint';
import { buildParcels } from './parcels';
import { amitDraftsNeeded, amitPosted, checkStatement } from './statements';
import { act, buy, sell } from './test-helpers';
import type { DistributionAnnotation, ParcelSelection } from './types';

const statement = (fy: number, amit: DistributionAnnotation['amit']): DistributionAnnotation => ({
  kind: 'distribution',
  accountId: 'acc1',
  assetId: 'VAS',
  fy,
  status: 'confirmed',
  updatedAt: '',
  labels: {},
  capitalGains: { discountedShownAs: 'grossed_up' },
  cash: {},
  amit,
  payments: [],
});

describe('AMIT cost base net amount is one figure (ITAA 1997 s 104-107B)', () => {
  it('an excess and a shortfall together fail a check and draft nothing', () => {
    const s = statement(2026, { excess: 5, shortfall: 10 });
    expect(checkStatement(s, []).find((c) => c.id === 'amit_one_side')?.ok).toBe(false);
    expect(amitDraftsNeeded(s, { excess: false, shortfall: false }, { excess: false, shortfall: false }, '2026-06-30', 'AUD', 'FY 2025/26')).toEqual([]);
  });
});

describe('a Wealthfolio adjustment counts for one statement only (s 104-107B; design spec, "AMMA statements")', () => {
  const adj = (date: string, amount: number, extra = {}) =>
    act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date, amount, ...extra });

  it('the FY2026 adjustment does not also satisfy an FY2025 statement with the same amount', () => {
    const activities = [adj('2026-06-30', 41.2)];
    const claimed = new Set<string>();
    const fy25 = amitPosted(statement(2025, { shortfall: 41.2 }), activities, { start: '2024-07-01', end: '2025-06-30' }, claimed);
    const fy26 = amitPosted(statement(2026, { shortfall: 41.2 }), activities, { start: '2025-07-01', end: '2026-06-30' }, claimed);
    expect(fy25.shortfall).toBe(false);
    expect(fy26.shortfall).toBe(true);
  });

  it('one adjustment dated in both windows is claimed by the earlier statement only', () => {
    const activities = [adj('2025-09-01', 41.2)];
    const claimed = new Set<string>();
    expect(amitPosted(statement(2025, { shortfall: 41.2 }), activities, { start: '2024-07-01', end: '2025-06-30' }, claimed).shortfall).toBe(true);
    expect(amitPosted(statement(2026, { shortfall: 41.2 }), activities, { start: '2025-07-01', end: '2026-06-30' }, claimed).shortfall).toBe(false);
  });

  it('a cash return-of-capital DIVIDEND is not an AMIT adjustment', () => {
    const roc = act({ type: 'DIVIDEND', subtype: 'RETURN_OF_CAPITAL', date: '2026-06-30', amount: 7 });
    expect(amitPosted(statement(2026, { excess: 7 }), [roc], { start: '2025-07-01', end: '2026-06-30' }).excess).toBe(false);
  });
});

describe('stale parcel selections need review (design spec, "Integrity")', () => {
  it('a Confirmed selection for a sale edited in Wealthfolio becomes Needs review', () => {
    const b = buy('2023-01-10', 100, 10, { id: 'b1' });
    const s = sell('2024-06-10', 100, 15, { id: 's1' });
    const selection: ParcelSelection = {
      kind: 'parcel_selection',
      activityId: 's1',
      fingerprint: activityFingerprint({ ...s, date: '2024-06-01' }), // saved before the date was edited
      status: 'confirmed',
      updatedAt: '',
      picks: [{ parcelId: 'p_b1', units: 100 }],
    };
    const r = computeTax({ activities: [b, s], annotations: [selection], assetDefaults: [], fingerprint: activityFingerprint });
    expect(r.years[0]!.disposals[0]!.status).toBe('needs_review');
  });
});

describe('fingerprint covers the fields details depend on (design spec, "Integrity")', () => {
  const div = act({ type: 'DIVIDEND', date: '2026-01-31', amount: 70, tax: 0 });

  it('a change to the tax withheld is detected', () => {
    expect(fingerprintMatches({ ...div, tax: 30 }, activityFingerprint(div))).toBe(false);
  });

  it('details saved with the old fingerprint still match until they are saved again', () => {
    expect(fingerprintMatches(div, legacyFingerprint(div))).toBe(true);
    expect(fingerprintMatches({ ...div, amount: 71 }, legacyFingerprint(div))).toBe(false);
  });
});

describe('transfers: units leave on the transfer-out date (Wealthfolio R2.4; s 104-10 no CGT event)', () => {
  it('a sale in the source account between transfer out and in uses the parcels left behind', () => {
    const r = buildParcels({
      activities: [
        buy('2019-01-10', 100, 10, { accountId: 'A' }),
        buy('2024-01-10', 100, 20, { accountId: 'A' }),
        act({ type: 'TRANSFER_OUT', date: '2025-07-01', accountId: 'A', quantity: 100 }),
        sell('2025-07-03', 100, 30, { accountId: 'A' }),
        act({ type: 'TRANSFER_IN', date: '2025-07-05', accountId: 'B', quantity: 100 }),
      ],
    });
    // FIFO: the 2019 parcel left on 1 July, so the sale uses the 2024 parcel.
    expect(r.disposals[0]!.acquired).toBe('2024-01-10');
    expect(r.parcels.find((p) => p.accountId === 'B')?.acquired).toBe('2019-01-10');
  });
});
