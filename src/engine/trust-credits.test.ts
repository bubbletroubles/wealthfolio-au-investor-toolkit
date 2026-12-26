// The trust franking credits claimed where the 45-day rule applies to them (ITAA 1997 s 207-150;
// design spec, "45-day holding period rule"). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { removeTaxpayer } from './settings';
import { taxableIncomeReport } from './taxable-income';
import { act, amma, etf, label, settings } from './test-helpers';
import {
  setTrustCreditClaim,
  trustCreditClaimFor,
  trustCreditsOf,
  validTrustCreditClaims,
} from './trust-credits';
import type { Settings } from './types';

const pay = act({ type: 'DIVIDEND', date: '2026-01-16', amount: 14000 });
const declared = { relatedPaymentsDeclaration: [{ taxpayerId: 'me', fy: 2026, noneMade: true }] };
// It adds up: 13C 20,000 - 13Q 6,000 = 14,000 cash.
const run = (s: Settings, credit = 6000) =>
  computeTax({
    activities: [pay],
    assetDefaults: [etf],
    annotations: [
      amma([pay], {
        labels: { '13C': 14000 + credit, '13Q': credit },
        cash: { gross: 14000, net: 14000 },
      }),
    ],
    settings: s,
  });
const claim = (s: Settings, claimAud: number, credit = 6000) =>
  setTrustCreditClaim(
    s,
    'me',
    2026,
    trustCreditsOf(run(s, credit).statements).map((c) => ({
      id: c.id,
      creditAud: c.creditAud,
      claimAud,
    })),
  );
const asked = (r: ReturnType<typeof run>) =>
  r.issues.find((i) => i.code === 'trust_credits_over_threshold');

describe('what is claimed of trust credits over $5,000 (s 207-150; You and your shares 2026)', () => {
  it('all of them: 13Q is unchanged and Confirmed, and nothing is asked', () => {
    const r = run(claim(settings(declared), 6000));
    expect(asked(r)).toBeUndefined();
    expect(label(r, 2026, '13Q')).toMatchObject({ amountAud: 6000, status: 'confirmed' });
  });

  it('some of them: 13Q drops, 13C stays as printed, and the report says what can be deducted (s 207-150(1)(g), (3))', () => {
    const r = run(claim(settings(declared), 1500));
    expect(label(r, 2026, '13Q')).toMatchObject({ amountAud: 1500, status: 'confirmed' });
    expect(label(r, 2026, '13C').amountAud).toBe(20000);
    const row = taxableIncomeReport(r.years[0]!).rows[0]!;
    expect(row.frankingCredits).toBe(1500);
    expect(row.notes.join()).toContain('4500.00 (13Q) are not claimed');
  });

  it('20F not claimed is in no income shown, so nothing is said to be deductible for it', () => {
    const s = amma([pay], { labels: { '13C': 20000, '13Q': 6000, '20E': 300, '20F': 300 } });
    const input = { activities: [pay], assetDefaults: [etf], annotations: [s] };
    const { statements } = computeTax({ ...input, settings: settings(declared) });
    const credits = trustCreditsOf(statements).map((c) => ({
      id: c.id,
      creditAud: c.creditAud,
      claimAud: c.label === '20F' ? 0 : c.creditAud,
    }));
    const r = computeTax({
      ...input,
      settings: setTrustCreditClaim(settings(declared), 'me', 2026, credits),
    });
    const row = taxableIncomeReport(r.years[0]!).rows[0]!;
    expect(row.frankingCredits).toBe(6000);
    expect(row.notes.join()).toContain('300.00 (20F) are not claimed');
    expect(row.notes.join()).toContain('nothing to deduct');
    expect(row.notes.join()).not.toContain('can be deducted');
  });

  it('is still Needs review until related payments are answered (s 207-145)', () => {
    const r = run(claim(settings(), 6000));
    expect(asked(r)).toBeUndefined();
    expect(label(r, 2026, '13Q').status).toBe('needs_review');
  });

  it('asks again when a statement’s credits change', () => {
    const r = run(claim(settings(declared), 6000), 7000);
    expect(asked(r)!.message).toContain('answer again');
    expect(label(r, 2026, '13Q')).toMatchObject({ amountAud: 7000, status: 'needs_review' });
  });

  it('an answer doesn’t reduce credits the small shareholder exemption allows (former s 160APHT)', () => {
    const r = run(claim(settings(declared), 0, 4000), 4000);
    expect(label(r, 2026, '13Q')).toMatchObject({ amountAud: 4000, status: 'confirmed' });
  });
});

describe('saving it', () => {
  it('can be cleared, and goes with its taxpayer', () => {
    const s = claim(settings(declared), 6000);
    expect(setTrustCreditClaim(s, 'me', 2026, null).trustCreditClaims).toEqual([]);
    const two = { ...s, taxpayers: [...s.taxpayers, { ...s.taxpayers[0]!, id: 'other' }] };
    expect(removeTaxpayer(two, 'me', '2026-07-01').trustCreditClaims).toEqual([]);
    expect(trustCreditClaimFor(undefined, 'me', 2026, [])).toEqual({});
  });

  it('a backup is refused with a claim over its credit, or two for one year', () => {
    const good = { taxpayerId: 'me', fy: 2026, credits: [{ id: 'x', creditAud: 5, claimAud: 5 }] };
    expect(validTrustCreditClaims(undefined)).toBe(true);
    expect(validTrustCreditClaims([good])).toBe(true);
    expect(validTrustCreditClaims([good, good])).toBe(false);
    expect(
      validTrustCreditClaims([{ ...good, credits: [{ id: 'x', creditAud: 5, claimAud: 6 }] }]),
    ).toBe(false);
  });
});
