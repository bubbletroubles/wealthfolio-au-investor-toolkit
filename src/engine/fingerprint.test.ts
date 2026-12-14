import { describe, expect, it } from 'vitest';
import { activityFingerprint, fingerprintMatches } from './fingerprint';
import { act } from './test-helpers';

describe('fingerprint covers the fields details depend on (design spec, "Integrity")', () => {
  const div = act({ type: 'DIVIDEND', date: '2026-01-31', amount: 70, tax: 0 });

  it('a change to the tax withheld is detected', () => {
    expect(fingerprintMatches({ ...div, tax: 30 }, activityFingerprint(div))).toBe(false);
  });
});

describe('fingerprint covers currency and the transfer link', () => {
  const div = act({ type: 'DIVIDEND', date: '2026-01-31', amount: 70 });
  it('a currency change is detected', () => {
    expect(fingerprintMatches({ ...div, currency: 'USD' }, activityFingerprint(div))).toBe(false);
  });
  it('a transfer link change is detected', () => {
    expect(fingerprintMatches({ ...div, sourceGroupId: 'g1' }, activityFingerprint(div))).toBe(
      false,
    );
  });
});

describe('fingerprint versions (CLAUDE.md, "Core rules")', () => {
  const trade = act({
    id: 't',
    type: 'BUY',
    date: '2024-05-01',
    quantity: 10,
    unitPrice: 20,
    amount: 200,
    fee: 5,
    currency: 'USD',
    fxRate: 1.5,
    createdAt: '2024-05-01T00:00:00Z',
  });
  // What version 0.5.0 saved for this trade.
  const saved050 = '082c2af9';

  it('details saved by 0.5.0 still match, and still notice a change', () => {
    expect(fingerprintMatches(trade, saved050)).toBe(true);
    expect(fingerprintMatches({ ...trade, quantity: 11 }, saved050)).toBe(false);
  });
  it('details saved now notice a change to the exchange rate', () => {
    const saved = activityFingerprint(trade);
    expect(saved).toMatch(/^v2:/);
    expect(fingerprintMatches(trade, saved)).toBe(true);
    expect(fingerprintMatches({ ...trade, fxRate: 1.6 }, saved)).toBe(false);
  });
  it('details with no fingerprint (a damaged backup) do not match, rather than failing', () => {
    expect(fingerprintMatches(trade, undefined)).toBe(false);
  });
});
