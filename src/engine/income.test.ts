import { describe, expect, it } from 'vitest';
import { frankingCreditFor } from './franking';
import { attributeFy, incomeItem } from './income';
import { act, divAnn } from './test-helpers';
import type { AssetDefaults } from './types';

const etf: AssetDefaults = { assetId: 'VAS', structure: 'etf_amit' };
const share: AssetDefaults = { assetId: 'VAS', structure: 'ordinary_share', frankingPct: 1 };

describe('franking credit gross-up (ITAA 1997 s 202-60 maximum franking credit)', () => {
  it('$70 fully franked at 30% carries a $30 credit', () => {
    expect(frankingCreditFor(70, 0.3)).toBe(30);
  });
  it('$75 fully franked at 25% (base rate entity) carries a $25 credit', () => {
    expect(frankingCreditFor(75, 0.25)).toBe(25);
  });
});

describe('financial year attribution (design spec; ITAA 1936 s 97, ITAA 1997 s 276-80)', () => {
  it('company dividend belongs to the year it is paid', () => {
    const r = attributeFy(act({ type: 'DIVIDEND', date: '2026-07-03' }), 'ordinary_share', '2026-06-25');
    expect(r).toMatchObject({ fy: 2027, status: 'confirmed' });
  });
  it('ETF distribution with a 30 June record date paid in July belongs to the earlier year', () => {
    const r = attributeFy(act({ type: 'DIVIDEND', date: '2026-07-16' }), 'etf_amit', '2026-06-30');
    expect(r).toMatchObject({ fy: 2026, status: 'confirmed' });
  });
  it('ETF distribution paid 1–15 July with no record date is assumed prior year, Estimated', () => {
    const r = attributeFy(act({ type: 'DIVIDEND', date: '2026-07-10' }), 'etf_amit', undefined);
    expect(r.fy).toBe(2026);
    expect(r.status).toBe('estimated');
    expect(r.issue?.code).toBe('trust_distribution_without_record_date');
  });
  it('ETF distribution paid after the window with no record date stays on the payment year, Needs review', () => {
    const r = attributeFy(act({ type: 'DIVIDEND', date: '2026-07-16' }), 'etf_amit', undefined);
    expect(r).toMatchObject({ fy: 2027, status: 'needs_review' });
  });
});

describe('dividend amounts', () => {
  it('a statement figure wins over the calculated credit', () => {
    const a = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 70, id: 'd1' });
    const r = incomeItem(a, divAnn('d1', { frankedAud: 70, unfrankedAud: 0, frankingCreditAud: 29.99 }), share);
    expect(r.frankingCreditAud).toBe(29.99);
    expect(r.amountsStatus).toBe('confirmed');
  });
  it('per-asset franking default fills in an unannotated dividend as Estimated', () => {
    const r = incomeItem(act({ type: 'DIVIDEND', date: '2026-03-01', amount: 140 }), undefined, share);
    expect(r).toMatchObject({ frankedAud: 140, frankingCreditAud: 60, amountsStatus: 'estimated' });
  });
  it('a dividend with no franking details is Needs review', () => {
    const r = incomeItem(act({ type: 'DIVIDEND', date: '2026-03-01', amount: 50 }), undefined, {
      assetId: 'VAS',
      structure: 'ordinary_share',
    });
    expect(r.amountsStatus).toBe('needs_review');
    expect(r.issues.map((i) => i.code)).toContain('dividend_without_franking');
  });
  it('franked + unfranked must equal cash plus amounts withheld', () => {
    const a = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 70, id: 'd2' });
    const r = incomeItem(a, divAnn('d2', { frankedAud: 7, unfrankedAud: 0, frankingCreditAud: 3 }), share);
    expect(r.amountsStatus).toBe('needs_review');
  });
  it('trust distributions are taxed on the AMMA, not the cash: no franking from the payment', () => {
    const r = incomeItem(act({ type: 'DIVIDEND', date: '2026-07-16', amount: 88 }), undefined, etf);
    expect(r).toMatchObject({ frankedAud: 0, unfrankedAud: 0, frankingCreditAud: 0, amountsStatus: 'needs_review' });
  });
});
