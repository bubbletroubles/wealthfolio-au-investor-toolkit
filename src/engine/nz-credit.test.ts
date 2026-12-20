// Which layout a statement prints its 20F in, when its figures disagree (ITAA 1997 s 220-25,
// s 104-107E; ATO question 20 Parts E and G; design spec, "AMMA statements"). Synthetic figures only.
import { describe, expect, it } from 'vitest';
import { agrees, nzCreditInE, returnLabel20E } from './nz-credit';
import { suspectFields, uncheckedStatement } from './statement-fields';
import { checkStatement } from './statements';
import { ammaStatement as statement } from './test-helpers';
import type { DistributionAnnotation } from './types';

const LABELS = { '13U': 100, '13C': 500, '13Q': 150, '18A': 20, '18H': 40, '20O': 5, '20F': 2 };
const common = {
  capitalGains: { discounted: 40, otherMethod: 0, discountedShownAs: 'grossed_up' as const },
  cash: { gross: 530, net: 530 },
  nane: 0,
  amit: { excess: 15, shortfall: 0 },
};
/** 20F printed apart: 100 + 500 + 40 + 30 - 150 - 5 - 530 = -15; attributed 672 in all. */
const apart = (extra: Partial<DistributionAnnotation> = {}) =>
  statement({ ...common, labels: { ...LABELS, '20E': 30, '20M': 30 }, foreignTotal: 32, ...extra });
/** The same trust printing it inside 20E, as iShares does. */
const inside = (extra: Partial<DistributionAnnotation> = {}) =>
  statement({ ...common, labels: { ...LABELS, '20E': 32, '20M': 32 }, foreignTotal: 32, ...extra });

const checks = (s: DistributionAnnotation) =>
  checkStatement(s, []).filter((c) => c.id !== 'payments');
const check = (s: DistributionAnnotation, id: string) => checks(s).find((c) => c.id === id);
const red = (s: DistributionAnnotation) => [...suspectFields(checks(s))].sort();
const on20E = (s: DistributionAnnotation) => [returnLabel20E(s, '20E'), returnLabel20E(s, '20M')];

describe('20E typed as the total foreign income, with 20F printed apart', () => {
  const s = apart({ foreignTotal: 30 });

  it('the AMIT balance shows 20F is apart, so 20E and 20M are not reduced', () => {
    expect(nzCreditInE(s)).toBe('separate');
    expect(on20E(s)).toEqual([30, 30]);
    expect(check(s, 'amit_balance')?.ok).toBe(true);
  });

  it('only the total foreign income fails, by 20F, and only it is marked red', () => {
    expect(check(s, 'foreign_total')).toMatchObject({
      ok: false,
      expected: 32,
      actual: 30,
      cause: 'leaves_out_20f',
    });
    expect(red(s)).toEqual(['foreignTotal']);
    expect(uncheckedStatement(s, checks(s)).find((u) => u.id === 'nz_credit')).toMatchObject({
      need: expect.stringMatching(/^correct the total foreign income/),
    });
  });

  it('CFC income (19K) is in the expected total', () => {
    const cfc = apart({
      labels: { ...apart().labels, '19K': 7 },
      foreignTotal: 37,
      amit: { excess: 8 },
    });
    expect(check(cfc, 'foreign_total')).toMatchObject({ ok: false, expected: 39, actual: 37 });
    expect(red(cfc)).toEqual(['foreignTotal']);
  });

  it('the attribution total shows it too, with or without AMIT figures', () => {
    for (const amit of [common.amit, {}]) {
      const both = apart({ foreignTotal: 30, attributionTotal: 672, amit });
      expect(nzCreditInE(both)).toBe('separate');
      expect(red(both)).toEqual(['foreignTotal']);
    }
  });
});

describe('20F added to a total foreign income whose 20E already includes it', () => {
  it('the AMIT balance shows 20F is inside 20E: only the total is marked red', () => {
    const s = inside({ foreignTotal: 34 });
    expect(nzCreditInE(s)).toBe('included');
    expect(on20E(s)).toEqual([30, 30]);
    expect(check(s, 'foreign_total')).toMatchObject({
      ok: false,
      expected: 32,
      actual: 34,
      cause: 'adds_20f',
    });
    expect(red(s)).toEqual(['foreignTotal']);
  });
});

describe('figures that agree', () => {
  it('20F inside 20E adds up, with or without AMIT figures or the attribution total', () => {
    for (const extra of [{}, { amit: {} }, { attributionTotal: 672 }]) {
      const s = inside(extra);
      expect(nzCreditInE(s)).toBe('included');
      expect(on20E(s)).toEqual([30, 30]);
      expect(checks(s).every((c) => c.ok && c.cause == null)).toBe(true);
    }
  });

  it('two totals outweigh an AMIT balance that only adds up the other way', () => {
    const s = inside({ attributionTotal: 672, amit: { excess: 13, shortfall: 0 } });
    expect(nzCreditInE(s)).toBe('included');
    expect(check(s, 'foreign_total')?.ok).toBe(true);
    expect(check(s, 'amit_balance')?.ok).toBe(false);
    expect(red(s)).not.toContain('foreignTotal');
  });
});

describe('a layout read from the total foreign income alone', () => {
  it('doesn’t clear that total or 20E when the AMIT balance adds up neither way', () => {
    // 13Q mistyped as 105, so nothing shows which box is wrong.
    for (const s of [apart(), apart({ foreignTotal: 30 }), inside()]) {
      const typo = { ...s, labels: { ...s.labels, '13Q': 105 } };
      expect(check(typo, 'foreign_total')?.ok).toBe(true);
      expect(red(typo)).toEqual(expect.arrayContaining(['13Q', '20E', 'foreignTotal']));
    }
  });

  it('nor when it is the attribution total that adds up neither way', () => {
    expect(red(apart({ attributionTotal: 627, amit: {} }))).toEqual(
      expect.arrayContaining(['attributionTotal', '20E', 'foreignTotal']),
    );
  });
});

describe('how closely amounts must agree', () => {
  it('within 5 cents, however large they are', () => {
    expect([agrees(10, 10.05), agrees(0.3, 0.1 + 0.2), agrees(10, 10.06)]).toEqual([
      true,
      true,
      false,
    ]);
    expect([agrees(0, 1e20), agrees(0, 1e21), agrees(1e300, 0)]).toEqual([false, false, false]);
  });
});

describe('a 20F within the few cents statements round by', () => {
  const cents = (f: number, foreignTotal: number, extra = {}) =>
    apart({ labels: { ...apart().labels, '20F': f }, foreignTotal, ...extra });

  it('uses the nearer layout, and is never a disagreement', () => {
    for (const f of [0.01, 0.04, 0.05])
      for (const [total, layout] of [
        [30, 'included'],
        [30 + f, 'separate'],
      ] as const) {
        const s = cents(f, total);
        expect(nzCreditInE(s)).toBe(layout);
        expect(checks(s).every((c) => c.ok && c.cause == null)).toBe(true);
        expect(red(s)).toEqual([]);
      }
  });

  it('reads the nearer one from the AMIT balance too', () => {
    const s = (excess: number) => cents(0.04, 0, { foreignTotal: undefined, amit: { excess } });
    expect(nzCreditInE(s(15))).toBe('separate');
    expect(nzCreditInE(s(15.04))).toBe('included');
  });

  it('lets the total foreign income confirm 20E, since it adds up either way', () => {
    // 13Q and the attribution total are mistyped; neither 20E nor its total can be.
    const s = cents(0.04, 30.04, { attributionTotal: 700 });
    const typo = { ...s, labels: { ...s.labels, '13Q': 105 } };
    expect(red(typo)).toEqual(expect.arrayContaining(['13Q', 'attributionTotal']));
    expect(red(typo)).not.toContain('foreignTotal');
    expect(red(typo)).not.toContain('20E');
  });

  it('is a disagreement once the figures can show it', () => {
    expect(red(cents(0.06, 30))).toEqual(['foreignTotal']);
  });
});
