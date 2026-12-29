// Synthetic AMMA figures only (CLAUDE.md, "Data privacy"). They are built to satisfy
// the same arithmetic a real statement does.
import { describe, expect, it } from 'vitest';
import { nzCreditInE } from './nz-credit';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import {
  checkStatement,
  discountStyleFrom,
  grossedUpDiscounted,
  statementStatus,
} from './statements';
import { suggestPayments } from './statement-moves';
import { nzCreditConfirmed, suspectFields } from './statement-fields';
import {
  act,
  ammaStatement as statement,
  buy,
  etf,
  sell,
  statementPaymentA as paymentA,
  statementPaymentB as paymentB,
} from './test-helpers';
import type { DistributionAnnotation } from './types';
import { trustGainItems } from './statements';

describe('AMMA statement checks (design spec, "AMMA statements")', () => {
  it('a consistent statement passes every check', () => {
    const checks = checkStatement(statement(), [paymentA, paymentB]);
    expect(checks.map((c) => c.id)).toEqual([
      'net_cash',
      'net_capital_gain',
      'total_capital_gains',
      'amit_balance',
      'payments',
    ]);
    expect(checks.every((c) => c.ok)).toBe(true);
  });
  it('a typo breaks the AMIT balance (ITAA 1997 s 104-107B) and the statement becomes Needs review', () => {
    const s = statement({ labels: { ...statement().labels, '13U': 55 } });
    const checks = checkStatement(s, [paymentA, paymentB]);
    expect(checks.find((c) => c.id === 'amit_balance')?.ok).toBe(false);
    expect(statementStatus(s, checks, false)).toBe('needs_review');
  });
  it('payments in Wealthfolio that do not add up to the net cash fail the payments check', () => {
    const checks = checkStatement(statement(), [paymentA]);
    expect(checks.find((c) => c.id === 'payments')).toMatchObject({
      ok: false,
      expected: 200,
      actual: 120,
    });
  });
  it('discounted gains shown before the discount: 18A halves them, 18H uses them as shown (s 115-215(3))', () => {
    const s = statement({
      capitalGains: { discounted: 60, discountedShownAs: 'grossed_up', otherMethod: 10 },
    });
    expect(grossedUpDiscounted(s)).toBe(60);
    const checks = checkStatement(s, [paymentA, paymentB]);
    expect(
      checks
        .filter((c) => c.id === 'net_capital_gain' || c.id === 'total_capital_gains')
        .every((c) => c.ok),
    ).toBe(true);
  });
});

describe('AMMA statements in the tax year', () => {
  const activities = [buy('2024-01-10', 100, 10), paymentA, paymentB];
  it('a shortfall needs one NOTIONAL_DISTRIBUTION draft dated the last day of the year (s 104-107B)', () => {
    const r = computeTax({
      activities,
      annotations: [statement()],
      assetDefaults: [etf],
      fingerprint: activityFingerprint,
    });
    expect(r.statements[0]!.amitDrafts).toEqual([
      expect.objectContaining({
        subtype: 'NOTIONAL_DISTRIBUTION',
        amount: 10,
        date: '2026-06-30',
        accountId: 'acc1',
        assetId: 'VAS',
        side: 'shortfall',
      }),
    ]);
  });
  it('an excess needs a RETURN_OF_CAPITAL draft (s 104-107B: excess reduces the cost base)', () => {
    const st = statement();
    const r = computeTax({
      activities,
      annotations: [{ ...st, amit: { excess: 7 } }],
      assetDefaults: [etf],
    });
    expect(r.statements[0]!.amitDrafts.map((d) => [d.subtype, d.amount])).toEqual([
      ['RETURN_OF_CAPITAL', 7],
    ]);
  });
  it('no draft is offered once a matching DRAFT activity exists, and the issue says to approve it', () => {
    const draft = act({
      type: 'ADJUSTMENT',
      subtype: 'NOTIONAL_DISTRIBUTION',
      date: '2026-06-30',
      amount: 10,
    });
    const r = computeTax({
      activities,
      annotations: [statement()],
      assetDefaults: [etf],
      draftActivities: [draft],
    });
    expect(r.statements[0]!.amitDrafts).toEqual([]);
    expect(r.statements[0]!.amitDrafted.shortfall).toBe(true);
    expect(r.issues.find((i) => i.code === 'amit_adjustment_not_posted')?.message).toMatch(
      /Approve the draft/,
    );
  });
  it('a posted adjustment needs no draft and clears the issue', () => {
    const posted = act({
      type: 'ADJUSTMENT',
      subtype: 'NOTIONAL_DISTRIBUTION',
      date: '2026-06-30',
      amount: 10,
    });
    const r = computeTax({
      activities: [...activities, posted],
      annotations: [statement()],
      assetDefaults: [etf],
    });
    expect(r.statements[0]!.amitDrafts).toEqual([]);
    expect(r.issues.some((i) => i.code === 'amit_adjustment_not_posted')).toBe(false);
  });
  it('a linked July payment counts in the statement year and the labels come from Part A', () => {
    const r = computeTax({
      activities,
      annotations: [statement()],
      assetDefaults: [etf],
      fingerprint: activityFingerprint,
    });
    const y = r.years.find((x) => x.fy === 2026)!;
    expect(y.income.map((i) => i.activityId).sort()).toEqual(['pA', 'pB']);
    const label = (code: string) => y.labels.find((l) => l.label === code)!;
    expect(label('13U').amountAud).toBe(50);
    expect(label('13Q').amountAud).toBe(21);
    expect(label('20O').amountAud).toBe(4);
    // Trust gains enter the method statement grossed up: 60 discountable + 10 other.
    expect(label('18H').amountAud).toBe(70);
    expect(label('18A').amountAud).toBe(40);
  });
  it('a carried loss applies to the trust gains before the discount (s 102-5, s 115-215)', () => {
    const r = computeTax({
      activities,
      annotations: [statement()],
      assetDefaults: [etf],
      settings: {
        schemaVersion: 1,
        taxpayers: [{ id: 'me', name: 'Me', entity: 'individual' }],
        accounts: [{ accountId: 'acc1', taxpayerId: 'me', ownershipPct: 100 }],
        matching: 'fifo_account',
        amitApportionment: 'record_date_weighted',
        cgtRules: {
          version: '2026.1',
          smsfDiscount: 1 / 3,
          withinCategoryLossOrder: 'largest_gain_first',
        },
        cpi: { source: 'abs' },
        carriedLosses: [{ taxpayerId: 'me', fy: 2026, amountAud: 20 }],
      },
    });
    // 20 loss: 10 against the other-method gain, 10 against the 60 discountable; (50 × 50%) = 25.
    expect(
      r.years.find((x) => x.fy === 2026)!.labels.find((l) => l.label === '18A')!.amountAud,
    ).toBe(25);
  });
  it('trust payments with no statement raise one missing-statement issue per holding and year', () => {
    const r = computeTax({ activities, annotations: [], assetDefaults: [etf] });
    const missing = r.issues.filter((i) => i.code === 'trust_statement_missing');
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({ fy: 2026, assetId: 'VAS', accountId: 'acc1' });
  });
  it('a later sale stays Needs review until the AMIT adjustment is posted in Wealthfolio', () => {
    const sale = sell('2026-09-01', 100, 12);
    const unposted = computeTax({
      activities: [...activities, sale],
      annotations: [statement()],
      assetDefaults: [etf],
    });
    expect(unposted.years.find((y) => y.fy === 2027)!.disposals[0]!.status).toBe('needs_review');
    expect(unposted.issues.map((i) => i.code)).toContain('amit_adjustment_not_posted');

    const adjustment = act({
      type: 'ADJUSTMENT',
      subtype: 'NOTIONAL_DISTRIBUTION',
      date: '2026-08-01',
      amount: 10,
    });
    const posted = computeTax({
      activities: [...activities, adjustment, sale],
      annotations: [statement()],
      assetDefaults: [etf],
    });
    expect(posted.issues.map((i) => i.code)).not.toContain('amit_adjustment_not_posted');
  });
  it('a linked payment edited after saving flags the statement', () => {
    const edited = { ...paymentB, amount: 81 };
    const r = computeTax({
      activities: [activities[0]!, paymentA, edited],
      annotations: [statement()],
      assetDefaults: [etf],
      fingerprint: activityFingerprint,
    });
    expect(r.statements[0]!.status).toBe('needs_review');
    expect(r.issues.map((i) => i.code)).toContain('statement_payments_changed');
  });
});

describe('discountStyleFrom (s 115-215(3): gross-up line means gains shown after the discount)', () => {
  it('a gross-up amount means discounted gains are shown after the discount', () => {
    expect(discountStyleFrom(30)).toBe('post_discount');
  });
  it('no gross-up line means discounted gains are already grossed up', () => {
    expect(discountStyleFrom(undefined)).toBe('grossed_up');
    expect(discountStyleFrom(0)).toBe('grossed_up');
  });
  it('a missed gross-up line is caught by the 18H check', () => {
    // Statement printed after the discount: 18A 40 (= 30 + 10), 18H 70 (= 60 + 10), gross-up 30 left blank.
    const s = {
      kind: 'distribution',
      accountId: 'acc',
      assetId: 'A',
      fy: 2026,
      status: 'confirmed',
      updatedAt: '',
      labels: { '18A': 40, '18H': 70 },
      capitalGains: {
        discounted: 30,
        otherMethod: 10,
        discountedShownAs: discountStyleFrom(undefined),
      },
      cash: {},
      amit: {},
      payments: [],
    } satisfies DistributionAnnotation;
    const total = checkStatement(s, []).find((c) => c.id === 'total_capital_gains');
    expect(total?.ok).toBe(false);
  });
});

describe('suggestPayments', () => {
  it('picks the year’s payments, including the July payment for the June period, and skips last July', () => {
    const lastJuly = act({ type: 'DIVIDEND', date: '2025-07-16', amount: 50, id: 'p0' });
    const picked = suggestPayments({
      accountId: 'acc1',
      assetId: 'VAS',
      fy: 2026,
      activities: [lastJuly, paymentA, paymentB],
      dividendAnnotations: new Map(),
      linkedElsewhere: new Set(),
    });
    expect(picked.map((p) => p.id)).toEqual(['pA', 'pB']);
  });
});

describe('trust capital gains from FY 2027/28 (s 115-235 gain categories not read from statements yet)', () => {
  it('are not discounted and need review', () => {
    const s = statement({
      fy: 2028,
      capitalGains: { discounted: 1000, discountedShownAs: 'grossed_up', otherMethod: 50 },
    });
    const items = trustGainItems(s, 'confirmed');
    expect(items.every((i) => !i.discountable && i.status === 'needs_review')).toBe(true);
  });
  it('FY 2026/27 gains keep the discount', () => {
    const s = statement({
      fy: 2027,
      capitalGains: { discounted: 1000, discountedShownAs: 'grossed_up' },
    });
    expect(trustGainItems(s, 'confirmed')[0]).toMatchObject({
      discountable: true,
      status: 'confirmed',
    });
  });
});

describe('20F: Australian franking credits from a New Zealand franking company (ITAA 1997 s 220-25, 207-35, 207-45)', () => {
  // Synthetic statement with NZ franking credits: 20E includes them, 20O doesn't.
  // Attributed = 13U 100 + 13C 300 + 18H 40 + 20E (foreign 20 + NZ credit 5 = 25) = 465.
  // Paid = cash 330 + 13Q 90 + 20O 3 + 20F 5 = 428. Attributed exceeds paid by 37: a shortfall (cost base up).
  const nz = (extra: Partial<DistributionAnnotation> = {}) =>
    statement({
      labels: {
        '13U': 100,
        '13C': 300,
        '13Q': 90,
        '18A': 20,
        '18H': 40,
        '20E': 25,
        '20M': 25,
        '20O': 3,
        '20F': 5,
      },
      capitalGains: { discounted: 20, discountedShownAs: 'post_discount', amitGrossUp: 20 },
      cash: { gross: 330, net: 330 },
      nane: 0,
      attributionTotal: 465,
      amit: { shortfall: 37 },
      ...extra,
    });
  it('the AMIT balance check takes 20F off with the other offsets', () => {
    const check = checkStatement(nz(), []).find((c) => c.id === 'amit_balance')!;
    expect(check.ok).toBe(true);
  });
  it('leaving 20F out makes the check fail by exactly the 20F amount', () => {
    const s = nz();
    const check = checkStatement({ ...s, labels: { ...s.labels, '20F': undefined } }, []).find(
      (c) => c.id === 'amit_balance',
    )!;
    expect(check.ok).toBe(false);
    expect(Math.abs(check.expected - check.actual)).toBeCloseTo(5);
  });
  it('a 20F left out is marked in red, though the attribution total passes (it adds up whatever 20F is when 20E includes it)', () => {
    const s = nz();
    const checks = checkStatement({ ...s, labels: { ...s.labels, '20F': undefined } }, []);
    expect(checks.find((c) => c.id === 'attribution_total')?.ok).toBe(true);
    expect(suspectFields(checks).has('20F')).toBe(true);
  });
  it('a mistyped 20F is marked in red when the AMIT balance is off by the difference', () => {
    const s = nz();
    const checks = checkStatement({ ...s, labels: { ...s.labels, '20F': 9 } }, []);
    const amit = checks.find((c) => c.id === 'amit_balance')!;
    expect(amit.ok).toBe(false);
    expect(Math.abs(amit.expected - amit.actual)).toBeCloseTo(4);
    expect(suspectFields(checks).has('20F')).toBe(true);
  });
  it('a 20F bigger than 20E fails, however 20E is printed (the credit comes with an NZ dividend in 20E; ITAA 1997 s 220-25)', () => {
    const s = nz();
    expect(checkStatement(s, []).find((c) => c.id === 'nz_credit_within_20e')?.ok).toBe(true);
    const checks = checkStatement({ ...s, labels: { ...s.labels, '20F': 30 } }, []);
    expect(checks.find((c) => c.id === 'nz_credit_within_20e')).toMatchObject({
      ok: false,
      expected: 25,
      actual: 30,
    });
  });
  it('printed apart from 20E, 20F is confirmed by the attribution total, not by the AMIT balance', () => {
    // Same figures with 20E 20 and 20F apart: attribution 465 = 460 + 20F 5.
    const s = nz({ labels: { ...nz().labels, '20E': 20, '20M': 20 } });
    const checks = checkStatement(s, []);
    expect(checks.filter((c) => c.id !== 'payments').every((c) => c.ok)).toBe(true);
    expect(checks.find((c) => c.id === 'attribution_total')?.vouches).toBeUndefined();
    expect(checks.find((c) => c.id === 'amit_balance')?.vouches).not.toContain('20F');
    expect(checks.find((c) => c.id === 'nz_credit_within_20e')?.ok).toBe(true);
    expect(checks.find((c) => c.id === 'nz_credit_within_20e')?.vouches).toEqual([]);
  });
  it('20F shows in the year’s labels only when a statement has it', () => {
    const withNz = computeTax({
      activities: [paymentA, paymentB],
      annotations: [nz()],
      assetDefaults: [etf],
    });
    const y = withNz.years.find((x) => x.fy === 2026)!;
    expect(y.labels.find((l) => l.label === '20F')?.amountAud).toBe(5);
    const without = computeTax({
      activities: [paymentA, paymentB],
      annotations: [statement()],
      assetDefaults: [etf],
    });
    expect(without.years.find((x) => x.fy === 2026)!.labels.some((l) => l.label === '20F')).toBe(
      false,
    );
  });
});

describe('20E on the return excludes the NZ franking credit (ATO Q20 Part E; it goes at 20F, Part G)', () => {
  // Synthetic. Base without the credit: 13U 100 + 13C 300 + 18H 40 + foreign 20 = 460; 20F 5.
  const labels = { '13U': 100, '13C': 300, '13Q': 90, '18A': 20, '18H': 40, '20O': 3, '20F': 5 };
  const common = {
    capitalGains: { discounted: 20, discountedShownAs: 'post_discount' as const, amitGrossUp: 20 },
    cash: { gross: 330, net: 330 },
    nane: 0,
    amit: { shortfall: 37 },
  };
  // Printed with the credit inside 20E (20E 25), as iShares does.
  const included = statement({ ...common, labels: { ...labels, '20E': 25, '20M': 25 } });
  // Printed with 20E alone (20E 20) and 20F apart.
  const separate = statement({ ...common, labels: { ...labels, '20E': 20, '20M': 20 } });
  const label20E = (s: DistributionAnnotation) =>
    computeTax({ activities: [paymentA, paymentB], annotations: [s], assetDefaults: [etf] })
      .years.find((y) => y.fy === 2026)!
      .labels.find((l) => l.label === '20E')!;
  it('tells from the AMIT balance which way the statement printed 20E', () => {
    expect(nzCreditInE(included)).toBe('included');
    expect(nzCreditInE(separate)).toBe('separate');
  });
  it('the attribution total settles it when entered', () => {
    expect(nzCreditInE({ ...included, attributionTotal: 465 })).toBe('included');
    expect(nzCreditInE({ ...separate, attributionTotal: 465 })).toBe('separate');
  });
  it('both layouts pass the AMIT balance check', () => {
    for (const s of [included, separate])
      expect(checkStatement(s, []).find((c) => c.id === 'amit_balance')?.ok).toBe(true);
  });
  it('20E on the return is the same either way: without the credit', () => {
    expect(label20E(included).amountAud).toBe(20);
    expect(label20E(separate).amountAud).toBe(20);
  });
  it('a mistyped attribution total leaves the AMIT balance to tell the layout', () => {
    const s = { ...separate, attributionTotal: 466 };
    expect(nzCreditInE(s)).toBe('separate');
    const checks = checkStatement(s, []);
    expect(checks.find((c) => c.id === 'amit_balance')?.ok).toBe(true);
    expect(checks.find((c) => c.id === 'attribution_total')?.ok).toBe(false);
    expect(suspectFields(checks.filter((c) => c.id !== 'payments')).has('20E')).toBe(false);
  });
  it('20M smaller than the credit is never negative on the return and needs review', () => {
    // 20E 25 includes the credit 5; 20M 3 after foreign deductions.
    const s = { ...included, labels: { ...included.labels, '20M': 3 } };
    const y = computeTax({
      activities: [paymentA, paymentB],
      annotations: [s],
      assetDefaults: [etf],
    }).years.find((x) => x.fy === 2026)!;
    expect(y.labels.find((l) => l.label === '20M')).toMatchObject({
      amountAud: 0,
      status: 'needs_review',
    });
    expect(y.labels.find((l) => l.label === '20E')?.amountAud).toBe(20);
  });
  it('20E smaller than 20F is never read as including it; the AMIT balance decides, and the typo is flagged', () => {
    // 20E 4 with 20F 5 apart: the attribution total 444 equals the sum without 20F,
    // which would otherwise read as "included". AMIT: 444 - 90 - 3 - 330 = 21.
    const s = statement({
      ...common,
      labels: { ...labels, '20E': 4, '20M': 4 },
      attributionTotal: 444,
      amit: { shortfall: 21 },
    });
    expect(nzCreditInE(s)).toBe('separate');
    expect(checkStatement(s, []).find((c) => c.id === 'nz_credit_within_20e')?.ok).toBe(false);
  });
  it('a 20F no check confirms makes 20E, 20M and 20F Needs review', () => {
    // Printed apart, AMIT figures only: the balance nets 20F out, so nothing confirms it.
    const y = computeTax({
      activities: [paymentA, paymentB],
      annotations: [separate],
      assetDefaults: [etf],
    }).years.find((x) => x.fy === 2026)!;
    for (const code of ['20E', '20M', '20F'])
      expect(y.labels.find((l) => l.label === code)?.status).toBe('needs_review');
  });
  it('when the figures cannot tell, 20E needs review', () => {
    const unclear = { ...included, amit: {}, cash: {} };
    expect(nzCreditInE(unclear)).toBe('unknown');
    expect(label20E(unclear).status).toBe('needs_review');
  });
});

describe('total foreign income, CFC income and exempt income (design spec, "AMMA statements")', () => {
  // Synthetic, as Betashares prints it: 20F 2 apart from 20E 30, discounted gains grossed up,
  // no attribution total. 100 + 500 + 40 + 30 - 150 - 5 - 530 = -15, the excess.
  const betashares = (extra: Partial<DistributionAnnotation> = {}) =>
    statement({
      labels: {
        '13U': 100,
        '13C': 500,
        '13Q': 150,
        '18A': 20,
        '18H': 40,
        '20E': 30,
        '20M': 30,
        '20O': 5,
        '20F': 2,
      },
      capitalGains: { discounted: 40, otherMethod: 0, discountedShownAs: 'grossed_up' },
      cash: { gross: 530, net: 530 },
      nane: 0,
      amit: { excess: 15, shortfall: 0 },
      foreignTotal: 32,
      ...extra,
    });
  const check = (s: DistributionAnnotation, id: string) =>
    checkStatement(s, []).find((c) => c.id === id);

  it('the total foreign income confirms a 20F printed apart from 20E (ATO question 20 Parts E, G)', () => {
    expect(nzCreditConfirmed(checkStatement(betashares({ foreignTotal: undefined }), []))).toBe(
      false,
    );
    expect(nzCreditInE(betashares())).toBe('separate');
    expect(nzCreditConfirmed(checkStatement(betashares(), []))).toBe(true);
  });
  it('a total equal to 20E shows 20F is inside it, which confirms the layout but not 20F', () => {
    const s = betashares({ foreignTotal: 30, amit: {} });
    expect(nzCreditInE(s)).toBe('included');
    expect(check(s, 'foreign_total')).toMatchObject({ ok: true });
    expect(nzCreditConfirmed(checkStatement(s, []))).toBe(false);
  });
  it('a credit of a few cents still goes the right way', () => {
    const labels = { ...betashares().labels, '20F': 0.04 };
    expect(nzCreditInE(betashares({ labels, foreignTotal: 30.04 }))).toBe('separate');
    expect(nzCreditInE(betashares({ labels, foreignTotal: 30 }))).toBe('included');
  });
  it('a mistyped total fails its check and leaves the layout to the other figures', () => {
    const s = betashares({ foreignTotal: 23 });
    expect(check(s, 'foreign_total')?.ok).toBe(false);
    expect(nzCreditInE(s)).toBe('separate');
  });
  it('CFC income (19K) counts towards the foreign total and the cost base (s 104-107E(2))', () => {
    const s = betashares({
      labels: { ...betashares().labels, '19K': 7 },
      foreignTotal: 39,
      amit: { excess: 8 },
    });
    expect(check(s, 'foreign_total')?.ok).toBe(true);
    expect(check(s, 'amit_balance')?.ok).toBe(true);
  });
  it('exempt income is in the attribution total but not the cost base balance (s 104-107E(2))', () => {
    const s = betashares({ exemptIncome: 9, attributionTotal: 681 });
    expect(check(s, 'attribution_total')?.ok).toBe(true);
    expect(check(s, 'amit_balance')?.ok).toBe(true);
  });
});
