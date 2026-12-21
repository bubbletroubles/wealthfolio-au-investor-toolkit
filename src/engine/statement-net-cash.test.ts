// Which payments an annual tax statement covers: it names its year but doesn't list them, so its net
// cash is what shows the right ones are ticked (design spec, "AMMA statements"). Synthetic only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { act, amma, buy, etf } from './test-helpers';
import type { Annotation, TaxActivity } from './types';

const held = buy('2024-01-10', 100, 10);
const february = act({ id: 'feb', type: 'DIVIDEND', date: '2025-02-25', amount: 10 });
// For the period ending 30 June 2025, though its own dates put it in the next year.
const august = act({ id: 'aug', type: 'DIVIDEND', date: '2025-08-27', amount: 15 });

const run = (annotations: Annotation[], activities: TaxActivity[] = [held, february, august]) => {
  const r = computeTax({ activities, annotations, assetDefaults: [etf], asOf: '2026-12-21' });
  return {
    statuses: r.statements.map((s) => [s.statement.fy, s.status]),
    codes: r.issues.filter((i) => i.code.startsWith('statement_')).map((i) => i.code),
  };
};

describe('the payments on an annual tax statement (ITAA 1997 s 276-460)', () => {
  it('are Needs review with no net cash to check them against', () => {
    expect(run([amma([february, august], { fy: 2025, cash: {} })])).toEqual({
      statuses: [[2025, 'needs_review']],
      codes: ['statement_net_cash_missing'],
    });
  });

  it('are Needs review when ticked on the wrong year’s statements, as their dates suggested', () => {
    const wrong = [
      amma([february], { fy: 2025, cash: { net: 25 } }),
      amma([august], { fy: 2026, cash: { net: 40 } }),
    ];
    expect(run(wrong).statuses).toEqual([
      [2025, 'needs_review'],
      [2026, 'needs_review'],
    ]);
  });

  it('are Confirmed when they add up to the net cash, whatever their dates suggested', () => {
    expect(run([amma([february, august], { fy: 2025, cash: { net: 25 } })])).toEqual({
      statuses: [[2025, 'confirmed']],
      codes: [],
    });
  });

  it('are Needs review while one isn’t in Wealthfolio yet', () => {
    const early = [amma([february], { fy: 2025, cash: { net: 25 } })];
    expect(run(early, [held, february])).toEqual({
      statuses: [[2025, 'needs_review']],
      codes: ['statement_does_not_add_up'],
    });
  });

  it('need no net cash when there are none', () => {
    expect(run([amma([], { fy: 2025, cash: {} })], [held]).codes).toEqual([]);
  });
});
