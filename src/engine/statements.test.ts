// Synthetic AMMA figures only (CLAUDE.md, "Data privacy"). They are built to satisfy
// the same arithmetic a real statement does.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import {
  checkStatement,
  nzCreditInE,
  discountStyleFrom,
  grossedUpDiscounted,
  looksTransposed,
  suspectFields,
  statementStatus,
  suggestPayments,
  uncheckedStatement,
} from './statements';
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
    // A blank 20F is among them: with 20E present, a left-out NZ franking credit would
    // also throw the balance out, and the attribution total can't rule it out.
    expect([...suspects].sort()).toEqual(['13Q', '20F', '20O', 'excess', 'shortfall']);
  });

  it('a mistyped attribution total on a statement with no foreign income does not mark the blank 20F', () => {
    const s = { ...base, attributionTotal: 196, labels: { ...base.labels, '20E': 0, '20M': 0, '20O': 0 }, amit: { excess: 26 } };
    const checks = checkStatement(s, []).filter((c) => c.id !== 'payments');
    expect(checks.find((c) => c.id === 'attribution_total')?.ok).toBe(false);
    expect(suspectFields(checks).has('20F')).toBe(false);
  });

  it('a blank 20F is not suspected when the gap is too big to be an NZ credit (more than 20E)', () => {
    // Gross cash typed 100 too high: the AMIT gap (100) is more than 20E (40).
    const s = { ...base, cash: { gross: 300, net: 200 } };
    const checks = checkStatement(s, []).filter((c) => c.id !== 'payments');
    expect(checks.find((c) => c.id === 'amit_balance')?.ok).toBe(false);
    expect(suspectFields(checks).has('20F')).toBe(false);
  });

  it('a blank 20F is not suspected when there is no foreign income (no 20E)', () => {
    const s = { ...base, attributionTotal: 195, labels: { ...base.labels, '13Q': 12, '20E': 0, '20M': 0, '20O': 0 }, amit: { excess: 26 } };
    const checks = checkStatement(s, []).filter((c) => c.id !== 'payments');
    expect(checks.find((c) => c.id === 'amit_balance')?.ok).toBe(false);
    expect(suspectFields(checks).has('20F')).toBe(false);
  });

  it('a difference divisible by 9 cents looks like swapped digits', () => {
    expect(looksTransposed(0.18)).toBe(true);
    expect(looksTransposed(0.1)).toBe(false);
    expect(looksTransposed(0)).toBe(false);
  });
});

describe('uncheckedStatement: checks that could not run are listed, not passed (design spec, "AMMA statements")', () => {
  const ids = (s: DistributionAnnotation) => uncheckedStatement(s, checkStatement(s, [paymentA, paymentB])).map((u) => u.id);
  // Synthetic NZ franking statement (as in the 20F tests): 20E 25 includes 20F 5.
  const nzLabels = { '13U': 100, '13C': 300, '13Q': 90, '18A': 20, '18H': 40, '20O': 3, '20F': 5 };
  const nz = (extra: Partial<DistributionAnnotation>) =>
    statement({
      labels: { ...nzLabels, '20E': 25, '20M': 25 },
      capitalGains: { discounted: 20, discountedShownAs: 'post_discount', amitGrossUp: 20 },
      cash: { gross: 330, net: 330 },
      nane: 0,
      attributionTotal: 465,
      amit: { shortfall: 37 },
      ...extra,
    });

  it('nothing is listed when every figure a check needs is entered', () => {
    expect(ids(statement({ attributionTotal: 235 }))).toEqual([]);
  });

  it('a blank attribution total is listed', () => {
    expect(ids(statement())).toEqual(['attribution_total']);
  });

  it('a blank AMIT excess and shortfall is listed, saying to enter 0 if neither', () => {
    const s = statement({ attributionTotal: 235, amit: {} });
    const u = uncheckedStatement(s, checkStatement(s, []));
    expect(u.map((x) => x.id)).toEqual(['amit_balance']);
    expect(u[0]!.need).toBe('enter the AMIT excess or shortfall (0 if neither)');
    expect(u[0]!.fields).toEqual(['excess', 'shortfall']);
  });

  it('names only the blank figures: net cash entered, gross cash blank', () => {
    const s = statement({ attributionTotal: 235, cash: { net: 200 } });
    const u = uncheckedStatement(s, checkStatement(s, [paymentA, paymentB]));
    expect(u.map((x) => [x.id, x.need, x.fields])).toEqual([
      ['net_cash', 'enter the gross cash', ['gross']],
      ['amit_balance', 'enter the gross cash', ['gross']],
    ]);
  });

  it('18A typed without the capital gains behind it is listed', () => {
    expect(ids(statement({ attributionTotal: 235, capitalGains: { discountedShownAs: 'post_discount' } }))).toEqual(['net_capital_gain']);
  });

  it('blank cash lists the net cash, AMIT balance and payments checks', () => {
    expect(ids(statement({ attributionTotal: 235, cash: {} }))).toEqual(['net_cash', 'amit_balance', 'payments']);
  });

  it('20F inside 20E with no AMIT figures is listed as not checked: only the AMIT balance confirms it', () => {
    const s = nz({ amit: {} });
    const u = uncheckedStatement(s, checkStatement(s, []));
    expect(u.find((x) => x.id === 'nz_credit')).toMatchObject({
      need: 'enter the AMIT excess or shortfall (0 if neither)',
      fields: ['excess', 'shortfall'],
    });
  });

  it('20F inside 20E with the AMIT figures entered but gross cash blank asks for the gross cash', () => {
    const s = nz({ cash: { net: 330 } });
    const u = uncheckedStatement(s, checkStatement(s, []));
    expect(u.find((x) => x.id === 'nz_credit')).toMatchObject({ need: 'enter the gross cash', fields: ['gross'] });
  });

  it('20F apart from 20E with no attribution total is listed as not checked: only the attribution total confirms it', () => {
    const s = nz({ labels: { ...nzLabels, '20E': 20, '20M': 20 }, attributionTotal: undefined });
    expect(nzCreditInE(s)).toBe('separate');
    const u = uncheckedStatement(s, checkStatement(s, []));
    expect(u.find((x) => x.id === 'nz_credit')).toMatchObject({ need: 'enter the attribution total', fields: ['attributionTotal'] });
  });

  it('a failing check does not count as confirming 20F, so the hint stays', () => {
    // 20F 30 is more than 20E 25: the "no more than 20E" check fails; no AMIT figures.
    const s = nz({ amit: {}, attributionTotal: 465, labels: { ...nzLabels, '20E': 25, '20M': 25, '20F': 24 } });
    const bad = { ...s, labels: { ...s.labels, '20F': 30 } };
    const checks = checkStatement(bad, []);
    expect(checks.find((c) => c.id === 'nz_credit_within_20e')?.ok).toBe(false);
    expect(uncheckedStatement(bad, checks).some((u) => u.id === 'nz_credit')).toBe(true);
  });

  it('20F confirmed by the figures is not listed', () => {
    expect(ids(nz({}))).not.toContain('nz_credit');
    expect(ids(nz({ labels: { ...nzLabels, '20E': 20, '20M': 20 } }))).not.toContain('nz_credit');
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

describe('20F: Australian franking credits from a New Zealand franking company (ITAA 1997 s 220-25, 207-35, 207-45)', () => {
  // Synthetic statement with NZ franking credits: 20E includes them, 20O doesn't.
  // Attributed = 13U 100 + 13C 300 + 18H 40 + 20E (foreign 20 + NZ credit 5 = 25) = 465.
  // Paid = cash 330 + 13Q 90 + 20O 3 + 20F 5 = 428. Attributed exceeds paid by 37: a shortfall (cost base up).
  const nz = (extra: Partial<DistributionAnnotation> = {}) =>
    statement({
      labels: { '13U': 100, '13C': 300, '13Q': 90, '18A': 20, '18H': 40, '20E': 25, '20M': 25, '20O': 3, '20F': 5 },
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
    const check = checkStatement({ ...s, labels: { ...s.labels, '20F': undefined } }, []).find((c) => c.id === 'amit_balance')!;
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
    expect(checks.find((c) => c.id === 'nz_credit_within_20e')).toMatchObject({ ok: false, expected: 25, actual: 30 });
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
    const withNz = computeTax({ activities: [paymentA, paymentB], annotations: [nz()], assetDefaults: [etf] });
    const y = withNz.years.find((x) => x.fy === 2026)!;
    expect(y.labels.find((l) => l.label === '20F')?.amountAud).toBe(5);
    const without = computeTax({ activities: [paymentA, paymentB], annotations: [statement()], assetDefaults: [etf] });
    expect(without.years.find((x) => x.fy === 2026)!.labels.some((l) => l.label === '20F')).toBe(false);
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
    for (const s of [included, separate]) expect(checkStatement(s, []).find((c) => c.id === 'amit_balance')?.ok).toBe(true);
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
    const y = computeTax({ activities: [paymentA, paymentB], annotations: [s], assetDefaults: [etf] }).years.find((x) => x.fy === 2026)!;
    expect(y.labels.find((l) => l.label === '20M')).toMatchObject({ amountAud: 0, status: 'needs_review' });
    expect(y.labels.find((l) => l.label === '20E')?.amountAud).toBe(20);
  });

  it('20E smaller than 20F is never read as including it; the AMIT balance decides, and the typo is flagged', () => {
    // 20E 4 with 20F 5 apart: the attribution total 444 equals the sum without 20F,
    // which would otherwise read as "included". AMIT: 444 - 90 - 3 - 330 = 21.
    const s = statement({ ...common, labels: { ...labels, '20E': 4, '20M': 4 }, attributionTotal: 444, amit: { shortfall: 21 } });
    expect(nzCreditInE(s)).toBe('separate');
    expect(checkStatement(s, []).find((c) => c.id === 'nz_credit_within_20e')?.ok).toBe(false);
  });

  it('a 20F no check confirms makes 20E, 20M and 20F Needs review', () => {
    // Printed apart, AMIT figures only: the balance nets 20F out, so nothing confirms it.
    const y = computeTax({ activities: [paymentA, paymentB], annotations: [separate], assetDefaults: [etf] }).years.find((x) => x.fy === 2026)!;
    for (const code of ['20E', '20M', '20F']) expect(y.labels.find((l) => l.label === code)?.status).toBe('needs_review');
  });

  it('when the figures cannot tell, 20E needs review', () => {
    const unclear = { ...included, amit: {}, cash: {} };
    expect(nzCreditInE(unclear)).toBe('unknown');
    expect(label20E(unclear).status).toBe('needs_review');
  });
});
