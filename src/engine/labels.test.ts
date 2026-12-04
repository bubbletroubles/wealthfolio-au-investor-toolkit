// myTax labels for a year (design spec, "Tax return label summary (individual)"). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { act, etf, label } from './test-helpers';

describe('CGT labels with a trust statement missing', () => {
  it('18H, 18A and 18V need review, since the trust gains are not in yet', () => {
    const r = computeTax({
      activities: [act({ type: 'DIVIDEND', date: '2026-01-16', amount: 50 })],
      annotations: [],
      assetDefaults: [etf],
    });
    for (const code of ['18H', '18A', '18V'])
      expect(label(r, 2026, code).status).toBe('needs_review');
  });
});
