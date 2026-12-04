import { describe, expect, it } from 'vitest';
import { discountPercentage, netCapitalGain } from './cgt';
import type { Disposal } from './types';

function d(
  gainOrLoss: number,
  discountEligible: boolean,
  status: Disposal['status'] = 'confirmed',
): Disposal {
  return {
    activityId: `s${gainOrLoss}`,
    kind: 'sale',
    accountId: 'acc1',
    assetId: 'X',
    symbol: 'X',
    parcelId: 'p',
    acquired: '2020-01-01',
    disposed: '2025-01-01',
    units: 1,
    proceeds: 0,
    costBase: 0,
    reducedCostBase: 0,
    gainOrLoss,
    heldDays: 0,
    discountEligible,
    matching: 'FIFO',
    status,
    notes: [],
  };
}

describe('net capital gain method statement (ITAA 1997 s 102-5(1))', () => {
  it('discount of 50% applies to discountable gains with no losses (s 115-100)', () => {
    const r = netCapitalGain({
      disposals: [d(1000, true)],
      priorYearLosses: 0,
      entity: 'individual',
    });
    expect(r.totalCurrentYearGains).toBe(1000);
    expect(r.netCapitalGain).toBe(500);
  });

  it('current year losses reduce non-discountable gains first, then discountable (step 1)', () => {
    const r = netCapitalGain({
      disposals: [d(1000, true), d(400, false), d(-600, false)],
      priorYearLosses: 0,
      entity: 'individual',
    });
    // 600 loss: 400 against the non-discount gain, 200 against the discount gain → 800 × 50%.
    expect(r.currentYearLossesApplied).toBe(600);
    expect(r.nonDiscountableAfterLosses).toBe(0);
    expect(r.discountableAfterLosses).toBe(800);
    expect(r.netCapitalGain).toBe(400);
    expect(r.totalCurrentYearGains).toBe(1400);
  });

  it('prior year net capital losses apply after current year losses and before the discount (step 2, s 102-15)', () => {
    const r = netCapitalGain({
      disposals: [d(1000, true)],
      priorYearLosses: 300,
      entity: 'individual',
    });
    expect(r.priorYearLossesApplied).toBe(300);
    expect(r.netCapitalGain).toBe(350);
    expect(r.lossesCarriedForward).toBe(0);
  });

  it('unused losses carry forward to later years (s 102-10, s 102-15)', () => {
    const r = netCapitalGain({
      disposals: [d(200, true), d(-500, false)],
      priorYearLosses: 100,
      entity: 'individual',
    });
    expect(r.netCapitalGain).toBe(0);
    expect(r.lossesCarriedForward).toBe(400);
  });

  it('complying super funds get a one-third discount, companies none (s 115-100(b), s 115-10)', () => {
    expect(discountPercentage('smsf')).toBeCloseTo(1 / 3);
    expect(discountPercentage('company')).toBe(0);
    const r = netCapitalGain({
      disposals: [d(900, true)],
      priorYearLosses: 0,
      entity: 'super_member_direct',
    });
    expect(r.netCapitalGain).toBe(600);
  });

  it('grossed-up trust gains enter the calculation and are discounted again (s 115-215(3))', () => {
    const r = netCapitalGain({
      disposals: [],
      trustGains: [{ amount: 200, discountable: true, status: 'confirmed', ref: 'amma' }],
      priorYearLosses: 0,
      entity: 'individual',
    });
    expect(r.totalCurrentYearGains).toBe(200);
    expect(r.netCapitalGain).toBe(100);
  });

  it('carries the least certain status of its inputs', () => {
    const r = netCapitalGain({
      disposals: [d(100, true), d(50, true, 'estimated')],
      priorYearLosses: 0,
      entity: 'individual',
    });
    expect(r.status).toBe('estimated');
  });
});
