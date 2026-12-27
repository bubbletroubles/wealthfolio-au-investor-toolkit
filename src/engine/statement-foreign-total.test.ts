// The total foreign income an iShares or Betashares statement prints, left blank (design spec, "AMMA
// statements"). Synthetic only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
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

  it('left blank with only 20F entered is missing too', () => {
    expect(run({ labels: { '20F': 2 } }, { issuer: 'ishares' }).missing).toBe(true);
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
    for (const labels of [{ '13U': 10 }, { '13U': 10, '20E': 0, '20F': 0 }])
      expect(run({ labels }, { issuer: 'ishares' }).status).toBe('confirmed');
  });

  it('isn’t asked for where the fund isn’t known to print it, until that fund is chosen', () => {
    for (const issuer of [undefined, 'vanguard', 'vaneck', 'other'])
      expect(run(foreign, { issuer }).status).toBe('confirmed');
    expect(run(foreign, { issuer: 'betashares' }).status).toBe('needs_review');
  });
});
