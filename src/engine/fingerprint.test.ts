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
