// Foreign currency: no conversion yet, so non-AUD amounts are never Confirmed AUD.
// Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { incomeItem } from './income';
import { buildParcels } from './parcels';
import { act, buy, divAnn } from './test-helpers';
import type { AssetDefaults } from './types';

const share: AssetDefaults = { assetId: 'CBA', structure: 'ordinary_share' };
const label = (r: ReturnType<typeof computeTax>, fy: number, code: string) =>
  r.years.find((y) => y.fy === fy)!.labels.find((l) => l.label === code)!;

describe('foreign currency is never Confirmed AUD (no conversion yet)', () => {
  it('USD interest makes 10L Needs review and raises an item', () => {
    const r = computeTax({
      activities: [act({ type: 'INTEREST', date: '2026-01-31', amount: 50, currency: 'USD' })],
      annotations: [],
      assetDefaults: [],
    });
    expect(label(r, 2026, '10L').status).toBe('needs_review');
    expect(r.issues.some((i) => i.code === 'non_aud_currency')).toBe(true);
  });
  it('AUD interest stays Confirmed', () => {
    const r = computeTax({
      activities: [act({ type: 'INTEREST', date: '2026-01-31', amount: 50 })],
      annotations: [],
      assetDefaults: [],
    });
    expect(label(r, 2026, '10L').status).toBe('confirmed');
  });
  it('a USD dividend reconciled against its details still needs review', () => {
    const a = act({
      type: 'DIVIDEND',
      date: '2026-01-31',
      assetId: 'CBA',
      amount: 100,
      currency: 'USD',
    });
    const item = incomeItem(a, divAnn(a.id, { frankedAud: 0, unfrankedAud: 100 }), share);
    expect(item.amountsStatus).toBe('needs_review');
    expect(item.issues.some((i) => i.code === 'non_aud_currency')).toBe(true);
  });

  it('a problem on the transfer-out leg travels with the units', () => {
    const r = buildParcels({
      activities: [
        buy('2020-01-10', 10, 10, { accountId: 'A' }),
        act({
          type: 'TRANSFER_OUT',
          date: '2025-03-01',
          accountId: 'A',
          quantity: 10,
          currency: 'USD',
        }),
        act({ type: 'TRANSFER_IN', date: '2025-03-02', accountId: 'B', quantity: 10 }),
      ],
    });
    expect(r.parcels.find((p) => p.accountId === 'B')?.status).toBe('needs_review');
  });
});
