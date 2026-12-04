// AMIT cost base net amount (ITAA 1997 s 104-107B): checks, matching to Wealthfolio
// adjustments, and sales before the adjustment. Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { amitDraftsNeeded, amitPosted } from './amit-adjustments';
import { checkStatement } from './statements';
import { act, amma, buy, etf, sell } from './test-helpers';

describe('AMIT cost base net amount is one figure (ITAA 1997 s 104-107B)', () => {
  it('an excess and a shortfall together fail a check and draft nothing', () => {
    const s = amma([], { fy: 2026, amit: { excess: 5, shortfall: 10 } });
    expect(checkStatement(s, []).find((c) => c.id === 'amit_one_side')?.ok).toBe(false);
    expect(
      amitDraftsNeeded(
        s,
        { excess: false, shortfall: false },
        { excess: false, shortfall: false },
        '2026-06-30',
        'AUD',
        'FY 2025/26',
      ),
    ).toEqual([]);
  });
});

describe('a Wealthfolio adjustment counts for one statement only (s 104-107B; design spec, "AMMA statements")', () => {
  const adj = (date: string, amount: number, extra = {}) =>
    act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date, amount, ...extra });

  it('the FY2026 adjustment does not also satisfy an FY2025 statement with the same amount', () => {
    const activities = [adj('2026-06-30', 41.2)];
    const claimed = new Set<string>();
    const fy25 = amitPosted(
      amma([], { fy: 2025, amit: { shortfall: 41.2 } }),
      activities,
      { start: '2024-07-01', end: '2025-06-30' },
      claimed,
    );
    const fy26 = amitPosted(
      amma([], { fy: 2026, amit: { shortfall: 41.2 } }),
      activities,
      { start: '2025-07-01', end: '2026-06-30' },
      claimed,
    );
    expect(fy25.shortfall).toBe(false);
    expect(fy26.shortfall).toBe(true);
  });

  it('one adjustment dated in both windows is claimed by the earlier statement only', () => {
    const activities = [adj('2025-09-01', 41.2)];
    const claimed = new Set<string>();
    expect(
      amitPosted(
        amma([], { fy: 2025, amit: { shortfall: 41.2 } }),
        activities,
        { start: '2024-07-01', end: '2025-06-30' },
        claimed,
      ).shortfall,
    ).toBe(true);
    expect(
      amitPosted(
        amma([], { fy: 2026, amit: { shortfall: 41.2 } }),
        activities,
        { start: '2025-07-01', end: '2026-06-30' },
        claimed,
      ).shortfall,
    ).toBe(false);
  });

  it('a cash return-of-capital DIVIDEND is not an AMIT adjustment', () => {
    const roc = act({
      type: 'DIVIDEND',
      subtype: 'RETURN_OF_CAPITAL',
      date: '2026-06-30',
      amount: 7,
    });
    expect(
      amitPosted(amma([], { fy: 2026, amit: { excess: 7 } }), [roc], {
        start: '2025-07-01',
        end: '2026-06-30',
      }).excess,
    ).toBe(false);
  });
});

describe('sale before its AMIT cost base change is dated (s 104-107A(4), s 104-107B)', () => {
  const pay = act({ type: 'DIVIDEND', date: '2026-01-16', amount: 10 });
  const activities = [
    buy('2024-01-10', 100, 10),
    pay,
    sell('2026-07-15', 100, 12),
    act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2026-08-01', amount: 10 }),
  ];

  it('on a trust holding the sold units take their share before the sale, whatever date the change carries', () => {
    const r = computeTax({
      activities,
      annotations: [amma([pay], { amit: { shortfall: 10 } })],
      assetDefaults: [etf],
    });
    const d = r.years.find((y) => y.fy === 2027)!.disposals[0]!;
    expect(d.costBase).toBeCloseTo(1010, 6);
    expect(d.notes.join(' ')).not.toMatch(/Sold before the AMIT cost base change/);
    // No record date on the payment, and units changed (the sale is within the year's
    // record-date window), so the share isn't known for sure: Needs review.
    expect(d.status).toBe('needs_review');
  });

  it('is flagged when the change is not spread by record dates (holding type not set)', () => {
    const r = computeTax({
      activities,
      annotations: [amma([pay], { amit: { shortfall: 10 } })],
      assetDefaults: [],
    });
    const d = r.years.find((y) => y.fy === 2027)!.disposals[0]!;
    expect(d.status).toBe('needs_review');
    expect(d.notes.join(' ')).toMatch(/Sold before the AMIT cost base change/);
  });
});
