// Synthetic AMMA figures only (CLAUDE.md, "Data privacy"). They are built to satisfy
// the same arithmetic a real statement does.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { checkStatement, discountStyleFrom, grossedUpDiscounted, looksTransposed, suspectFields, statementStatus, suggestPayments } from './statements';
import { act, buy, sell } from './test-helpers';
import type { AssetDefaults, DistributionAnnotation, TaxActivity } from './types';
import { trustGainItems } from './statements';

const etf: AssetDefaults = { assetId: 'VAS', structure: 'etf_amit' };

// Year ended 30 June 2026. Attributed = 13U 50 + 13C 70 + 18H 70 + 20E 40 + NANE 5 = 235.
// Paid = cash 200 + 13Q 21 + 20O 4 = 225. Shortfall = 10 (cost base up).
const paymentA = act({ type: 'DIVIDEND', date: '2026-01-16', amount: 120, id: 'pA' });
const paymentB = act({ type: 'DIVIDEND', date: '2026-07-16', amount: 80, id: 'pB' });

function statement(extra: Partial<DistributionAnnotation> = {}, payments: TaxActivity[] = [paymentA, paymentB]): DistributionAnnotation {
  return {
    kind: 'distribution',
    accountId: 'acc1',
    assetId: 'VAS',
    fy: 2026,
    status: 'confirmed',
    sourceDoc: 'annual_statement',
    updatedAt: '2026-08-01T00:00:00Z',
    labels: { '13U': 50, '13C': 70, '13Q': 21, '13R': 0, '13A': 0, '18A': 40, '18H': 70, '20E': 40, '20M': 40, '20O': 4 },
    capitalGains: { discounted: 30, discountedShownAs: 'post_discount', otherMethod: 10, amitGrossUp: 30 },
    cash: { gross: 200, tfnWithheld: 0, nonResidentWithheld: 0, net: 200 },
    nane: 5,
    amit: { excess: 0, shortfall: 10 },
    payments: payments.map((p) => ({ activityId: p.id, fingerprint: activityFingerprint(p) })),
    ...extra,
  };
}

describe('AMMA statement checks (design spec, "AMMA statements")', () => {
  it('a consistent statement passes every check', () => {
    const checks = checkStatement(statement(), [paymentA, paymentB]);
    expect(checks.map((c) => c.id)).toEqual(['net_cash', 'net_capital_gain', 'total_capital_gains', 'amit_balance', 'payments']);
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
    expect(checks.find((c) => c.id === 'payments')).toMatchObject({ ok: false, expected: 200, actual: 120 });
  });

  it('discounted gains shown before the discount: 18A halves them, 18H uses them as shown (s 115-215(3))', () => {
    const s = statement({ capitalGains: { discounted: 60, discountedShownAs: 'grossed_up', otherMethod: 10 } });
    expect(grossedUpDiscounted(s)).toBe(60);
    const checks = checkStatement(s, [paymentA, paymentB]);
    expect(checks.filter((c) => c.id === 'net_capital_gain' || c.id === 'total_capital_gains').every((c) => c.ok)).toBe(true);
  });
});

describe('AMMA statements in the tax year', () => {
  const activities = [buy('2024-01-10', 100, 10), paymentA, paymentB];

  it('a shortfall needs one NOTIONAL_DISTRIBUTION draft dated the last day of the year (s 104-107B)', () => {
    const r = computeTax({ activities, annotations: [statement()], assetDefaults: [etf], fingerprint: activityFingerprint });
    expect(r.statements[0]!.amitDrafts).toEqual([
      expect.objectContaining({ subtype: 'NOTIONAL_DISTRIBUTION', amount: 10, date: '2026-06-30', accountId: 'acc1', assetId: 'VAS', side: 'shortfall' }),
    ]);
  });

  it('an excess needs a RETURN_OF_CAPITAL draft (s 104-107B: excess reduces the cost base)', () => {
    const st = statement();
    const r = computeTax({ activities, annotations: [{ ...st, amit: { excess: 7 } }], assetDefaults: [etf] });
    expect(r.statements[0]!.amitDrafts.map((d) => [d.subtype, d.amount])).toEqual([['RETURN_OF_CAPITAL', 7]]);
  });

  it('no draft is offered once a matching DRAFT activity exists, and the issue says to approve it', () => {
    const draft = act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2026-06-30', amount: 10 });
    const r = computeTax({ activities, annotations: [statement()], assetDefaults: [etf], draftActivities: [draft] });
    expect(r.statements[0]!.amitDrafts).toEqual([]);
    expect(r.statements[0]!.amitDrafted.shortfall).toBe(true);
    expect(r.issues.find((i) => i.code === 'amit_adjustment_not_posted')?.message).toMatch(/Approve the draft/);
  });

  it('a posted adjustment needs no draft and clears the issue', () => {
    const posted = act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2026-06-30', amount: 10 });
    const r = computeTax({ activities: [...activities, posted], annotations: [statement()], assetDefaults: [etf] });
    expect(r.statements[0]!.amitDrafts).toEqual([]);
    expect(r.issues.some((i) => i.code === 'amit_adjustment_not_posted')).toBe(false);
  });

  it('a linked July payment counts in the statement year and the labels come from Part A', () => {
    const r = computeTax({ activities, annotations: [statement()], assetDefaults: [etf], fingerprint: activityFingerprint });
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
        cgtRules: { version: '2026.1', smsfDiscount: 1 / 3, withinCategoryLossOrder: 'largest_gain_first' },
        cpi: { source: 'abs' },
        carriedLosses: [{ taxpayerId: 'me', fy: 2026, amountAud: 20 }],
      },
    });
    // 20 loss: 10 against the other-method gain, 10 against the 60 discountable; (50 × 50%) = 25.
    expect(r.years.find((x) => x.fy === 2026)!.labels.find((l) => l.label === '18A')!.amountAud).toBe(25);
  });

  it('trust payments with no statement raise one missing-statement issue per holding and year', () => {
    const r = computeTax({ activities, annotations: [], assetDefaults: [etf] });
    const missing = r.issues.filter((i) => i.code === 'trust_statement_missing');
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({ fy: 2026, assetId: 'VAS', accountId: 'acc1' });
  });

  it('a later sale stays Needs review until the AMIT adjustment is posted in Wealthfolio', () => {
    const sale = sell('2026-09-01', 100, 12);
    const unposted = computeTax({ activities: [...activities, sale], annotations: [statement()], assetDefaults: [etf] });
    expect(unposted.years.find((y) => y.fy === 2027)!.disposals[0]!.status).toBe('needs_review');
    expect(unposted.issues.map((i) => i.code)).toContain('amit_adjustment_not_posted');

    const adjustment = act({ type: 'ADJUSTMENT', subtype: 'NOTIONAL_DISTRIBUTION', date: '2026-08-01', amount: 10 });
    const posted = computeTax({ activities: [...activities, adjustment, sale], annotations: [statement()], assetDefaults: [etf] });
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

describe('suspectFields: which figures to highlight when a check fails', () => {
  // Synthetic statement that adds up: attributed 13U 50 + 13C 70 + 18H 70 + 20E 40 + NANE 5 = 235;
  // offsets 13Q 21 + 20O 4; gross cash 200; shortfall = 235 − 25 − 200 = 10.
  const base = {
    kind: 'distribution',
    accountId: 'acc',
    assetId: 'A',
    fy: 2026,
    status: 'confirmed',
    updatedAt: '',
    labels: { '13U': 50, '13C': 70, '13Q': 21, '18A': 40, '18H': 70, '20E': 40, '20M': 40, '20O': 4 },
    capitalGains: { discounted: 30, otherMethod: 10, amitGrossUp: 30, discountedShownAs: 'post_discount' },
    cash: { gross: 200, net: 200 },
    nane: 5,
    amit: { shortfall: 10 },
    payments: [],
  } satisfies DistributionAnnotation;

  it('nothing to highlight when every check passes', () => {
    expect(suspectFields(checkStatement(base, []).filter((c) => c.id !== 'payments'))).toEqual(new Set());
  });

  it('a mistyped 13Q (s 104-107B balance off) is narrowed to the figures no passing check vouches for', () => {
    const s = { ...base, labels: { ...base.labels, '13Q': 12 } };
    const checks = checkStatement(s, []).filter((c) => c.id !== 'payments');
    const suspects = suspectFields(checks);
    expect(suspects.has('13Q')).toBe(true);
    expect(suspects.has('18H')).toBe(false); // vouched for by the 18H check
    expect(suspects.has('gross')).toBe(false); // vouched for by the net cash check
  });

  it('the attribution total narrows it further to the offsets and cost base figures', () => {
    const s = { ...base, attributionTotal: 235, labels: { ...base.labels, '13Q': 12 } };
    const suspects = suspectFields(checkStatement(s, []).filter((c) => c.id !== 'payments'));
    expect([...suspects].sort()).toEqual(['13Q', '20O', 'excess', 'shortfall']);
  });

  it('a difference divisible by 9 cents looks like swapped digits', () => {
    expect(looksTransposed(0.18)).toBe(true);
    expect(looksTransposed(0.1)).toBe(false);
    expect(looksTransposed(0)).toBe(false);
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
      capitalGains: { discounted: 30, otherMethod: 10, discountedShownAs: discountStyleFrom(undefined) },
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

describe('trust capital gains from FY 2027/28 (rules from 1 July 2027 not applied yet)', () => {
  it('are not discounted and need review', () => {
    const s = statement({ fy: 2028, capitalGains: { discounted: 1000, discountedShownAs: 'grossed_up', otherMethod: 50 } });
    const items = trustGainItems(s, 'confirmed');
    expect(items.every((i) => !i.discountable && i.status === 'needs_review')).toBe(true);
  });
  it('FY 2026/27 gains keep the discount', () => {
    const s = statement({ fy: 2027, capitalGains: { discounted: 1000, discountedShownAs: 'grossed_up' } });
    expect(trustGainItems(s, 'confirmed')[0]).toMatchObject({ discountable: true, status: 'confirmed' });
  });
});
