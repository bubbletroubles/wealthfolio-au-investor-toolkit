// Year-level items in Needs data. Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { act, amma, etf, label, settings } from './test-helpers';
import type { DistributionAnnotation } from './types';

describe('Needs data says why a year’s franking credits are Needs review (s 207-145)', () => {
  const pay = act({ type: 'DIVIDEND', date: '2026-01-16', amount: 100 });
  const year = { activities: [pay], assetDefaults: [etf] };
  // A statement that adds up: 13U 10 + 13C 70 − 13Q 21 + 20E 41 = 100 cash.
  const st = (labels: DistributionAnnotation['labels']) =>
    amma([pay], { labels, cash: { gross: 100, net: 100 } });

  it('no related payments answer for a year with trust franking credits: one item for that taxpayer and year', () => {
    const r = computeTax({
      ...year,
      annotations: [st({ '13U': 10, '13C': 70, '13Q': 21, '20E': 41 })],
      settings: settings(),
    });
    const item = r.issues.find((i) => i.code === 'related_payments_undeclared')!;
    expect(item).toMatchObject({ taxpayerId: 'me', fy: 2026 });
    expect(label(r, 2026, '13Q').status).toBe('needs_review');
  });

  it('answered: no item, and 13Q follows the statement', () => {
    const r = computeTax({
      ...year,
      annotations: [st({ '13U': 10, '13C': 70, '13Q': 21, '20E': 41 })],
      settings: settings({
        relatedPaymentsDeclaration: [{ taxpayerId: 'me', fy: 2026, noneMade: true }],
      }),
    });
    expect(r.issues.some((i) => i.code === 'related_payments_undeclared')).toBe(false);
    expect(r.issues.some((i) => i.code === 'trust_credits_over_threshold')).toBe(false);
  });

  it('trust credits over $5,000 (former ITAA 1936 s 160APHT; You and your shares 2026): an item explaining the 45-day rule isn’t checked for trust units', () => {
    const r = computeTax({
      ...year,
      annotations: [st({ '13U': 10, '13C': 70, '13Q': 6000, '20E': 41 })],
      settings: settings({
        relatedPaymentsDeclaration: [{ taxpayerId: 'me', fy: 2026, noneMade: true }],
      }),
    });
    expect(r.issues.find((i) => i.code === 'trust_credits_over_threshold')).toMatchObject({
      taxpayerId: 'me',
      fy: 2026,
    });
    expect(label(r, 2026, '13Q').status).toBe('needs_review');
  });

  it('a 20F that no check confirms: an item on that statement', () => {
    // No attribution total, gross cash or AMIT figures: nothing can confirm 20F.
    const s = amma([pay], { labels: { '13U': 10, '20E': 5, '20F': 1 } });
    const r = computeTax({
      ...year,
      annotations: [s],
      settings: settings({
        relatedPaymentsDeclaration: [{ taxpayerId: 'me', fy: 2026, noneMade: true }],
      }),
    });
    expect(r.issues.find((i) => i.code === 'statement_20f_unconfirmed')).toMatchObject({
      accountId: 'acc1',
      assetId: 'VAS',
      fy: 2026,
    });
    expect(label(r, 2026, '20F').status).toBe('needs_review');
  });
});
