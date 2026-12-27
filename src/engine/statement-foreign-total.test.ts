// The total foreign income an iShares or Betashares statement prints, left blank (design spec, "AMMA
// statements"). Synthetic only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { nzCreditInE } from './nz-credit';
import { act, amma, buy, etf } from './test-helpers';
import type { AssetDefaults, DistributionAnnotation } from './types';

const paid = act({ id: 'paid', type: 'DIVIDEND', date: '2025-10-15', amount: 10 });

const run = (statement: Partial<DistributionAnnotation>, defaults: Partial<AssetDefaults>) => {
  const r = computeTax({
    activities: [buy('2024-01-10', 100, 10), paid],
    annotations: [amma([paid], statement)],
    assetDefaults: [{ ...etf, ...defaults }],
    asOf: '2026-12-21',
  });
  return {
    status: r.statements[0]!.status,
    reasons: r.statements[0]!.reasons,
    missing: r.issues.some((i) => i.code === 'statement_foreign_total_missing'),
  };
};
const foreign = { labels: { '13U': 10, '20E': 40, '20M': 40 } };

describe('the total foreign income (ATO question 20)', () => {
  it.each(['ishares', 'betashares'])(
    'left blank with an amount at 20E, an %s statement is Needs review and says why',
    (issuer) => {
      const r = run(foreign, { issuer });
      expect([r.status, r.missing]).toEqual(['needs_review', true]);
      expect(JSON.stringify(r.reasons)).toContain('enter its total foreign income');
    },
  );

  it.each(
    (['19K', '20E', '20M', '20O', '20F'] as const).flatMap((label) =>
      ['ishares', 'betashares'].map((issuer) => [label, issuer] as const),
    ),
  )('is missing with an amount at %s alone (%s), and not once entered', (label, issuer) => {
    const labels = { [label]: 2 };
    expect(run({ labels }, { issuer })).toMatchObject({ status: 'needs_review', missing: true });
    expect(run({ labels, foreignTotal: 2 }, { issuer }).missing).toBe(false);
  });

  it('is Part B’s lines added up where 20E in Part A already includes the NZ credit', () => {
    // Part B: 90 of foreign income and a credit of 10, which Part A prints as 20E 100 and 20F 10.
    const labels = { '20E': 100, '20M': 100, '20F': 10 };
    const s = { labels, foreignTotal: 90 + 10 };
    expect(nzCreditInE(amma([paid], s))).toBe('included');
    expect(run(s, { issuer: 'ishares' }).status).toBe('confirmed');
  });

  it('is the foreign income lines added up on a statement with no total line', () => {
    // 20F and CFC income on lines of their own, apart from 20E.
    const labels = { '20E': 100, '20M': 100, '20F': 10, '19K': 5 };
    expect(run({ labels, foreignTotal: 115 }, { issuer: 'betashares' }).status).toBe('confirmed');
    expect(run({ labels, foreignTotal: 100 }, { issuer: 'betashares' }).status).toBe(
      'needs_review',
    );
  });

  it('shows that 20E was missed, with 20M entered', () => {
    const r = run({ labels: { '20M': 40 }, foreignTotal: 40 }, { issuer: 'ishares' });
    expect([r.status, r.missing]).toEqual(['needs_review', false]);
  });

  it('is 0 with foreign tax on a capital gain and no foreign income (s 770-10)', () => {
    const r = run({ labels: { '20O': 2 }, foreignTotal: 0 }, { issuer: 'ishares' });
    expect([r.status, r.missing]).toEqual(['confirmed', false]);
  });

  it('entered and right, the statement is Confirmed', () => {
    const r = run({ ...foreign, foreignTotal: 40 }, { issuer: 'ishares' });
    expect([r.status, r.missing]).toEqual(['confirmed', false]);
  });

  it('entered as 0, it is wrong rather than missing', () => {
    const r = run({ ...foreign, foreignTotal: 0 }, { issuer: 'ishares' });
    expect([r.status, r.missing]).toEqual(['needs_review', false]);
  });

  it('isn’t needed with no foreign income, blank or 0', () => {
    for (const labels of [{ '13U': 10 }, { '13U': 10, '20E': 0, '20M': 0, '20O': 0, '20F': 0 }])
      expect(run({ labels }, { issuer: 'ishares' }).status).toBe('confirmed');
  });

  it('isn’t asked for where the fund isn’t known to print it, until that fund is chosen', () => {
    for (const issuer of [undefined, 'vanguard', 'vaneck', 'other'])
      expect(run(foreign, { issuer }).status).toBe('confirmed');
    expect(run(foreign, { issuer: 'betashares' }).status).toBe('needs_review');
  });
});
