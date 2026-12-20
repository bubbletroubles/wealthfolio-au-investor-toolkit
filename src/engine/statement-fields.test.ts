// Which statement figures to highlight, and checks that could not run. Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { nzCreditInE } from './nz-credit';
import { checkStatement } from './statements';
import { looksTransposed, suspectFields, uncheckedStatement } from './statement-fields';
import {
  ammaStatement as statement,
  statementPaymentA as paymentA,
  statementPaymentB as paymentB,
} from './test-helpers';
import type { DistributionAnnotation } from './types';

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
    labels: {
      '13U': 50,
      '13C': 70,
      '13Q': 21,
      '18A': 40,
      '18H': 70,
      '20E': 40,
      '20M': 40,
      '20O': 4,
    },
    capitalGains: {
      discounted: 30,
      otherMethod: 10,
      amitGrossUp: 30,
      discountedShownAs: 'post_discount',
    },
    cash: { gross: 200, net: 200 },
    nane: 5,
    amit: { shortfall: 10 },
    payments: [],
  } satisfies DistributionAnnotation;

  it('nothing to highlight when every check passes', () => {
    expect(suspectFields(checkStatement(base, []).filter((c) => c.id !== 'payments'))).toEqual(
      new Set(),
    );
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
    const s = {
      ...base,
      attributionTotal: 196,
      labels: { ...base.labels, '20E': 0, '20M': 0, '20O': 0 },
      amit: { excess: 26 },
    };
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
    const s = {
      ...base,
      attributionTotal: 195,
      labels: { ...base.labels, '13Q': 12, '20E': 0, '20M': 0, '20O': 0 },
      amit: { excess: 26 },
    };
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
  const ids = (s: DistributionAnnotation) =>
    uncheckedStatement(s, checkStatement(s, [paymentA, paymentB])).map((u) => u.id);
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
    expect(
      ids(
        statement({ attributionTotal: 235, capitalGains: { discountedShownAs: 'post_discount' } }),
      ),
    ).toEqual(['net_capital_gain']);
  });

  it('blank cash lists the net cash, AMIT balance and payments checks', () => {
    expect(ids(statement({ attributionTotal: 235, cash: {} }))).toEqual([
      'net_cash',
      'amit_balance',
      'payments',
    ]);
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
    expect(u.find((x) => x.id === 'nz_credit')).toMatchObject({
      need: 'enter the gross cash',
      fields: ['gross'],
    });
  });

  it('20F apart from 20E with no attribution total is listed as not checked: only the total foreign income or the attribution total confirms it', () => {
    const s = nz({ labels: { ...nzLabels, '20E': 20, '20M': 20 }, attributionTotal: undefined });
    expect(nzCreditInE(s)).toBe('separate');
    const u = uncheckedStatement(s, checkStatement(s, []));
    expect(u.find((x) => x.id === 'nz_credit')).toMatchObject({
      need: 'enter the total foreign income, or enter the attribution total',
      fields: ['foreignTotal', 'attributionTotal'],
    });
  });

  it('a figure the fund’s statement never prints isn’t asked for', () => {
    const s = nz({ labels: { ...nzLabels, '20E': 20, '20M': 20 }, attributionTotal: undefined });
    const u = uncheckedStatement(s, checkStatement(s, []), new Set(['foreignTotal', 'gross']));
    expect(u.some((x) => x.id === 'attribution_total')).toBe(false);
    expect(u.find((x) => x.id === 'nz_credit')).toMatchObject({
      need: 'enter the total foreign income',
      fields: ['foreignTotal'],
    });
  });

  it('a failing check does not count as confirming 20F, so the hint stays', () => {
    // 20F 30 is more than 20E 25: the "no more than 20E" check fails; no AMIT figures.
    const s = nz({
      amit: {},
      attributionTotal: 465,
      labels: { ...nzLabels, '20E': 25, '20M': 25, '20F': 24 },
    });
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
