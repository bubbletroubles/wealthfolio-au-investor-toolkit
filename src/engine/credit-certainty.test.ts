// How sure a company's franking credit is under the small shareholder exemption, which depends on
// the year's other credits (former ITAA 1936 s 160APHT(1)). Synthetic only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { act, amma, divAnn, etf, label, settings } from './test-helpers';
import type { DistributionAnnotation } from './types';

const co = act({
  id: 'co',
  type: 'DIVIDEND',
  date: '2025-10-14',
  assetId: 'CO',
  symbol: 'CO',
  amount: 70,
});
const fund = act({ id: 'fund', type: 'DIVIDEND', date: '2025-10-22', amount: 10 });
const labels = { '13U': 10, '13Q': 3, '20E': 40, '20M': 40 };

const run = (
  statement: Partial<DistributionAnnotation>,
  also: DistributionAnnotation[] = [],
  paid: (typeof co)[] = [],
) => {
  const r = computeTax({
    activities: [co, fund, ...paid],
    annotations: [
      divAnn('co', { frankedAud: 70, unfrankedAud: 0, frankingCreditAud: 30 }),
      amma([fund], { labels, ...statement }),
      ...also,
    ],
    assetDefaults: [
      { ...etf, issuer: 'ishares' },
      { assetId: 'CO', structure: 'ordinary_share' },
      ...['B2', 'B3', 'B4'].map((assetId) => ({ assetId, structure: 'etf_amit' as const })),
    ],
    settings: settings({
      relatedPaymentsDeclaration: [{ taxpayerId: 'me', fy: 2026, noneMade: true }],
    }),
    asOf: '2026-12-21',
  });
  const line = r.years.flatMap((y) => y.income).find((i) => i.activityId === 'co')!;
  return {
    statement: r.statements[0]!.status,
    credit: line.creditStatus,
    note: line.creditNote,
    label: label(r, 2026, '11U').status,
  };
};

describe('a franking credit under the small shareholder exemption (former ITAA 1936 s 160APHT)', () => {
  it.each([
    ['missing', {}],
    ['wrong', { foreignTotal: 99 }],
  ])('is Confirmed with a fund’s total foreign income %s, which is no part of 13Q', (_, extra) => {
    expect(run(extra)).toMatchObject({
      statement: 'needs_review',
      credit: 'confirmed',
      label: 'confirmed',
    });
  });

  it('is Estimated when that fund has a 20F, which the total can show the place of (s 220-25)', () => {
    const r = run({ labels: { ...labels, '20F': 2 } });
    expect(r).toMatchObject({ credit: 'estimated', label: 'estimated' });
    expect(r.note).toContain('as VAS needs checking');
  });

  it('is Estimated when the total is too high by what a 20F left out could explain (s 220-25)', () => {
    // 60 against 20E 40: a New Zealand credit of 20 would count toward the $5,000.
    expect(run({ foreignTotal: 60 })).toMatchObject({ credit: 'estimated', label: 'estimated' });
    // Too low, or by more than the 20E it would come with: no 20F explains it.
    expect(run({ foreignTotal: 30 }).credit).toBe('confirmed');
  });

  it.each([
    ['another check fails', { cash: { net: 99 } }],
    ['its net cash is missing', { cash: {} }],
    ['it was saved as Needs review', { status: 'needs_review' as const }],
  ])('is Estimated when %s too', (_, extra) => {
    expect(run(extra).credit).toBe('estimated');
  });

  it('names every holding that needs checking', () => {
    const others = ['B2', 'B3', 'B4'].map((assetId) =>
      act({
        id: assetId,
        type: 'DIVIDEND',
        date: '2025-11-03',
        amount: 10,
        assetId,
        symbol: assetId,
      }),
    );
    const statements = others.map((o) =>
      amma([o], { assetId: o.assetId!, labels, cash: { net: 99 } }),
    );
    const r = run({ cash: { net: 99 } }, statements, others);
    const named = /as (.+) need checking/.exec(r.note!)![1]!.split(', ');
    expect(named.sort()).toEqual(['B2', 'B3', 'B4', 'VAS']);
  });

  it('is Estimated when a payment is on two statements, whatever else is wrong', () => {
    const twice = amma([fund], { fy: 2025, labels: { '13U': 10 } });
    expect(run({}, [twice]).credit).toBe('estimated');
  });
});
