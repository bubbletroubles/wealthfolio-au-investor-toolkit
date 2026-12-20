// A running year's annual tax statement isn't issued yet (ITAA 1997 s 276-80: amounts are attributed
// for the whole income year), so nothing asks for it until the year ends. Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { performanceReport } from './performance';
import { taxableIncomeReport } from './taxable-income';
import { act, buy, divAnn, etf, label } from './test-helpers';

const activities = [
  buy('2025-01-10', 100, 10),
  act({ type: 'DIVIDEND', date: '2026-10-20', amount: 50 }),
];
const run = (asOf?: string) =>
  computeTax({ activities, annotations: [], assetDefaults: [etf], ...(asOf && { asOf }) });
const asks = (r: ReturnType<typeof run>) =>
  r.issues.some((i) => i.code === 'trust_statement_missing');

describe('an annual tax statement that can’t have been issued yet (s 276-80)', () => {
  it('is not asked for until the year has ended', () => {
    expect(asks(run('2026-12-20'))).toBe(false);
    expect(asks(run('2027-06-30'))).toBe(false);
    expect(asks(run('2027-07-01'))).toBe(true);
    // With no date given, a missing statement is never excused.
    expect(asks(run())).toBe(true);
  });

  it('leaves the year’s figures Estimated, never Confirmed', () => {
    const r = run('2026-12-20');
    const y = r.years.find((x) => x.fy === 2027)!;
    expect(y.income[0]!.amountsStatus).toBe('estimated');
    expect(label(r, 2027, '13U').status).toBe('estimated');
    expect(label(r, 2027, '18A').status).toBe('estimated');
    expect(y.status).toBe('estimated');
  });

  it('is still asked for when the year comes from details whose activity changed (CLAUDE.md: fingerprints)', () => {
    for (const dates of [{ periodEnd: '2026-09-30' }, { recordDate: '2026-10-01' }]) {
      const r = computeTax({
        activities,
        annotations: [divAnn(activities[1]!.id, { ...dates, fingerprint: 'old' })],
        assetDefaults: [etf],
        fingerprint: activityFingerprint,
        asOf: '2026-12-20',
      });
      expect(asks(r)).toBe(true);
      expect(label(r, 2027, '13U').status).toBe('needs_review');
    }
  });

  it('isn’t asked for when changed details say nothing about the year', () => {
    const r = computeTax({
      activities,
      annotations: [divAnn(activities[1]!.id, { notes: 'A note', fingerprint: 'old' })],
      assetDefaults: [etf],
      fingerprint: activityFingerprint,
      asOf: '2026-12-20',
    });
    expect(asks(r)).toBe(false);
  });

  it('asked for by one payment, the report doesn’t also call it not issued yet', () => {
    const second = act({ type: 'DIVIDEND', date: '2026-11-20', amount: 50 });
    const r = computeTax({
      activities: [...activities, second],
      annotations: [divAnn(second.id, { periodEnd: '2026-10-31', fingerprint: 'old' })],
      assetDefaults: [etf],
      fingerprint: activityFingerprint,
      asOf: '2026-12-20',
    });
    const row = taxableIncomeReport(r.years.find((x) => x.fy === 2027)!).rows[0]!;
    expect(row.status).toBe('needs_review');
    expect(row.notes.join(' ')).not.toMatch(/issued after the year ends/);
  });

  it('a payment that needs review for its own reason still makes the totals Needs review', () => {
    const usd = [
      activities[0]!,
      act({ type: 'DIVIDEND', date: '2026-10-20', amount: 50, currency: 'USD' }),
    ];
    const r = computeTax({
      activities: usd,
      annotations: [],
      assetDefaults: [etf],
      asOf: '2026-12-20',
    });
    const y = r.years.find((x) => x.fy === 2027)!;
    expect(label(r, 2027, '13U').status).toBe('needs_review');
    const perf = performanceReport({
      activities: usd,
      income: y.income,
      statements: [],
      prices: { VAS: [{ date: '2026-12-18', close: 11, currency: 'AUD' }] },
      start: null,
      end: '2026-12-20',
    });
    expect(perf.rows[0]!.status).toBe('needs_review');
  });

  it('the reports say why its credits and components are not counted', () => {
    const y = run('2026-12-20').years.find((x) => x.fy === 2027)!;
    const row = taxableIncomeReport(y).rows[0]!;
    expect(row.status).toBe('estimated');
    expect(row.notes.join(' ')).toMatch(/issued after the year ends/);
    const perf = performanceReport({
      activities,
      income: y.income,
      statements: [],
      prices: { VAS: [{ date: '2026-12-18', close: 11, currency: 'AUD' }] },
      start: null,
      end: '2026-12-20',
    });
    expect(perf.rows[0]!.status).toBe('estimated');
    expect(perf.rows[0]!.notes.join(' ')).toMatch(/until after the year ends/);
  });
});
