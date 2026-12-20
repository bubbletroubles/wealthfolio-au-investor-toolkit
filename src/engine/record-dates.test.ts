// When record dates are needed, and what waits on them (ITAA 1997 s 104-107B; design spec, "AMIT
// apportionment across parcels"). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { paymentReview } from './income';
import {
  distributionDatesProblem,
  unitsChangedInYear,
  withDistributionDates,
} from './record-dates';
import { act, amma, buy, divAnn, etf, label, sell } from './test-helpers';
import type { Annotation, TaxActivity } from './types';

const payments = ['2025-10-15', '2026-01-16', '2026-04-16', '2026-07-16'].map((date, i) =>
  act({ id: `rd${i}`, type: 'DIVIDEND', date, amount: 5 }),
);
const recordDates = ['2025-10-01', '2026-01-02', '2026-04-01', '2026-07-01'];
const dated = (dates: (string | undefined)[]) =>
  payments.map((p, i) => divAnn(p.id, dates[i] ? { recordDate: dates[i] } : {}));
const held = buy('2025-01-10', 100, 10);
const bought = buy('2025-12-01', 100, 10);

const run = (
  trades: TaxActivity[],
  dates: (string | undefined)[] = [],
  amit: { excess?: number; shortfall?: number } = { shortfall: 30 },
  extra: Annotation[] = [],
) =>
  computeTax({
    activities: [...trades, ...payments],
    annotations: [amma(payments, { amit }), ...dated(dates), ...extra],
    assetDefaults: [etf],
  });
const year = (r: ReturnType<typeof run>) => r.years.find((y) => y.fy === 2026)!;
const asked = (r: ReturnType<typeof run>) =>
  r.issues.filter((i) => i.code === 'record_date_missing').map((i) => i.activityId);

describe('record dates are asked for from the statement (s 104-107B)', () => {
  it('as soon as it has a cost base change and units changed, before the change is in Wealthfolio', () => {
    const r = run([held, bought]);
    expect(asked(r)).toEqual(payments.map((p) => p.id));
    expect(r.statements[0]!.costBase?.status).toBe('needs_review');
    expect(year(r).income.map((i) => paymentReview(i).status)).toEqual(
      Array(4).fill('needs_review'),
    );
  });

  it('only for the payments still missing one', () => {
    const r = run([held, bought], [recordDates[0], undefined, recordDates[2], recordDates[3]]);
    expect(asked(r)).toEqual([payments[1]!.id]);
    expect(
      year(r)
        .income.filter((i) => paymentReview(i).status === 'needs_review')
        .map((i) => i.activityId),
    ).toEqual([payments[1]!.id]);
  });

  it('not when units never changed, or the statement has no cost base change', () => {
    for (const r of [run([held]), run([held, bought], [], {})]) {
      expect(asked(r)).toEqual([]);
      expect(r.statements[0]!.costBase).toBeUndefined();
      expect(year(r).income.every((i) => paymentReview(i).status === 'confirmed')).toBe(true);
    }
  });

  it('every date entered clears every reason', () => {
    const r = run([held, bought], recordDates);
    expect(asked(r)).toEqual([]);
    expect(r.statements[0]!.costBase?.status).toBe('confirmed');
    expect(year(r).income.every((i) => paymentReview(i).status === 'confirmed')).toBe(true);
  });

  it('with no distributions to share the change by, it needs review before it is in Wealthfolio', () => {
    const alone = (trades: TaxActivity[]) =>
      computeTax({
        activities: trades,
        annotations: [amma([], { amit: { shortfall: 30 } })],
        assetDefaults: [etf],
      });
    const r = alone([held, bought]);
    const { costBase } = r.statements[0]!;
    expect(costBase?.status).toBe('needs_review');
    const found = r.issues.filter((i) => i.code === 'amit_apportionment_estimated');
    expect(found).toHaveLength(1);
    expect(costBase?.reasons).toEqual([{ kind: 'issue', issue: found[0] }]);
    // Units that never changed need no record dates, so nothing is missing.
    expect(alone([held]).statements[0]!.costBase).toBeUndefined();
  });

  it('never makes the year’s income need review: that comes from the statement (s 276-80)', () => {
    const r = run([held, bought]);
    expect(r.statements[0]!.status).toBe('confirmed');
    expect(label(r, 2026, '13U').status).toBe('confirmed');
    expect(year(r).income.every((i) => i.amountsStatus === 'confirmed')).toBe(true);
  });

  it('a sale that year says it waits on them, beside the change not being in Wealthfolio', () => {
    const r = run([held, bought, sell('2026-02-16', 50, 12)]);
    const codes = year(r).disposals[0]!.reasons!.map((x) => x.kind === 'issue' && x.issue.code);
    expect(codes).toContain('amit_adjustment_not_posted');
    expect(codes).toContain('record_date_missing');
  });

  it('a sale’s item names the statement’s year when one takes the dates, even if the change doesn’t match it', () => {
    const change = act({
      type: 'ADJUSTMENT',
      subtype: 'NOTIONAL_DISTRIBUTION',
      date: '2026-06-30',
      amount: 31,
    });
    const trades = [held, sell('2026-02-16', 100, 12), change];
    const item = (r: ReturnType<typeof run>) =>
      r.issues.find((i) => i.code === 'amit_record_dates_missing')!;
    expect(item(run(trades)).fy).toBe(2026);
    expect(item(run(trades, [], {})).fy).toBeUndefined();
  });

  it('a trade just before a record date asks for the ex-date, on that payment, as an estimate', () => {
    const near = buy('2026-03-30', 10, 10);
    const r = run([held, near], recordDates);
    expect(
      r.issues.filter((i) => i.code === 'amit_ex_date_estimated').map((i) => i.activityId),
    ).toEqual([payments[2]!.id]);
    expect(r.statements[0]!.costBase?.status).toBe('estimated');
  });
});

describe('record dates that aren’t needed are not read (design spec, "No guessing")', () => {
  it('units steady all year, with a split just before a record date, stay Confirmed', () => {
    const r = run(
      [
        held,
        act({ type: 'SPLIT', date: '2025-09-30', amount: 2 }),
        act({
          type: 'ADJUSTMENT',
          subtype: 'NOTIONAL_DISTRIBUTION',
          date: '2026-06-30',
          amount: 30,
        }),
      ],
      recordDates,
    );
    expect(r.parcels[0]!.adjustments[0]!.status).toBe('confirmed');
    expect(r.parcels[0]!.costBase).toBeCloseTo(1030, 6);
  });
});

describe('when units count as changed (design spec, "No guessing")', () => {
  const changed = (...trades: TaxActivity[]) =>
    unitsChangedInYear({ activities: trades }, { accountId: 'acc1', assetId: 'VAS' }, 2026);

  it('from 1 July to 15 days after the year ends, in this account and holding only', () => {
    expect(changed(buy('2025-06-30', 1, 1))).toBe(false);
    expect(changed(buy('2025-07-01', 1, 1))).toBe(true);
    expect(changed(sell('2026-07-15', 1, 1))).toBe(true);
    expect(changed(sell('2026-07-16', 1, 1))).toBe(false);
    expect(changed(buy('2025-12-01', 1, 1, { accountId: 'acc2' }))).toBe(false);
    expect(changed(buy('2025-12-01', 1, 1, { assetId: 'VGS' }))).toBe(false);
  });

  it('a reinvested distribution does, a split does not', () => {
    expect(changed(act({ type: 'DIVIDEND', subtype: 'DRIP', date: '2026-01-16' }))).toBe(true);
    expect(changed(act({ type: 'SPLIT', date: '2026-01-16', amount: 2 }))).toBe(false);
  });
});

describe('dates that can’t be right', () => {
  it('a record date after the payment, an ex-date after the record date, or a mistyped year', () => {
    const problem = (recordDate?: string, exDate?: string) =>
      distributionDatesProblem('2025-10-15', { recordDate, exDate });
    expect(problem('2025-10-01', '2025-09-30')).toBeNull();
    expect(problem()).toBeNull();
    expect(problem('2025-10-16')).toMatch(/after the payment date/);
    expect(problem('2025-10-01', '2025-10-02')).toMatch(/after the record date/);
    expect(problem('2024-10-01')).toMatch(/check its year/);
    expect(problem('20255-10-01')).toMatch(/YYYY-MM-DD/);
  });
});

describe('dates entered beside the statement (CLAUDE.md: fingerprints)', () => {
  const p = payments[0]!;
  const dates = { recordDate: '2025-10-01' };

  it('keep everything else saved for the payment', () => {
    const saved = divAnn(p.id, {
      fingerprint: activityFingerprint(p),
      notes: 'Keep me',
      exDate: '2025-09-29',
    });
    const next = withDistributionDates(saved, p, dates);
    expect(next.notes).toBe('Keep me');
    expect(next.recordDate).toBe('2025-10-01');
    expect(next.exDate).toBe('2025-09-29');
    expect(withDistributionDates(saved, p, { exDate: '' }).exDate).toBeUndefined();
  });

  it('don’t mark details whose activity changed as checked', () => {
    const stale = withDistributionDates(divAnn(p.id, { fingerprint: 'old' }), p, dates);
    expect(stale.fingerprint).toBe('old');
    expect(withDistributionDates(undefined, p, dates).fingerprint).toBe(activityFingerprint(p));
  });
});
