// The return month by month or year by year (design spec, "Performance report", Chart).
// Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import type { PerformanceInput } from './performance';
import { performanceSeries } from './performance-series';
import type { PriceQuote } from './prices';
import { act, buy, divAnn, sell } from './test-helpers';
import type { TaxActivity } from './types';

/** A close for every day from start to end, as the function gives it (null: no price, 'no rate': in US dollars). */
function prices(start: string, end: string, close: (date: string) => number | 'no rate' | null) {
  const out: PriceQuote[] = [];
  for (let d = new Date(`${start}T00:00:00Z`); ; d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10);
    if (date > end) return out;
    const c = close(date);
    if (c === 'no rate') out.push({ date, close: 10, currency: 'USD' });
    else if (c != null) out.push({ date, close: c, currency: 'AUD' });
  }
}

const ACTIVITIES = [
  buy('2024-02-05', 100, 10),
  act({ type: 'DIVIDEND', date: '2025-09-15', amount: 70, id: 'div' }),
  sell('2026-03-02', 40, 12),
];

function changes(
  start: string | null,
  end: string,
  close: (date: string) => number | 'no rate' | null,
  activities: TaxActivity[] = ACTIVITIES,
  fyStart?: string,
) {
  const r = computeTax({
    activities,
    annotations: activities.some((a) => a.id === 'div')
      ? [divAnn('div', { frankedAud: 70, unfrankedAud: 0, frankingCreditAud: 30 })]
      : [],
    assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
  });
  const input: PerformanceInput = {
    activities,
    income: r.years.flatMap((y) => y.income),
    statements: r.statements,
    prices: { VAS: prices('2024-01-01', end, close) },
    start,
    end,
  };
  return performanceSeries(input, undefined, fyStart);
}

const KEYS = ['capitalGain', 'dividends', 'taxCredits', 'totalReturn'] as const;

/** Every part adds up, to the cent, to the figure the chart ends on. */
function expectAddsUp({ changes: bars, points }: ReturnType<typeof changes>) {
  for (const key of KEYS)
    expect(Math.round(bars.reduce((sum, c) => sum + c[key] * 100, 0)), key).toBe(
      Math.round(points.at(-1)![key] * 100),
    );
}

describe('performanceChanges', () => {
  // Up and down, so some months gain and some lose, with amounts that don't round evenly.
  const wavy = (date: string) => 10 + 3 * Math.sin(Date.parse(date) / 4e9);

  it('has one per month for a range of up to a year, adding up to the total return', () => {
    const s = changes('2025-12-01', '2026-12-01', wavy);
    expect(s.changes.map((c) => c.start.slice(0, 7))).toEqual([
      '2025-12',
      ...Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`),
    ]);
    expect(s.changes.map((c) => c.whole)).toEqual([...Array<boolean>(12).fill(true), false]);
    expect(s.changes.some((c) => c.capitalGain < 0)).toBe(true);
    expect(s.changes.some((c) => c.capitalGain > 0)).toBe(true);
    expectAddsUp(s);
  });

  it('has one per financial year for a longer range, since the first purchase included', () => {
    const s = changes(null, '2026-12-01', wavy);
    expect(s.changes.map((c) => [c.start, c.end, c.fys[1], c.whole])).toEqual([
      ['2024-02-05', '2024-06-30', 2024, false],
      ['2024-07-01', '2025-06-30', 2025, true],
      ['2025-07-01', '2026-06-30', 2026, true],
      ['2026-07-01', '2026-12-01', 2027, false],
    ]);
    expectAddsUp(s);
  });

  it('follows the profile’s own financial year', () => {
    const s = changes('2024-06-01', '2026-12-01', wavy, ACTIVITIES, '01-01');
    expect(s.changes.map((c) => c.end)).toEqual(['2024-12-31', '2025-12-31', '2026-12-01']);
    expectAddsUp(s);
  });

  it('puts a dividend and its franking credit in the month it was paid', () => {
    const s = changes('2025-07-01', '2026-06-30', () => 10);
    expect(s.changes.filter((c) => c.dividends || c.taxCredits)).toMatchObject([
      { start: '2025-09-01', end: '2025-09-30', dividends: 70, taxCredits: 30, totalReturn: 100 },
    ]);
    expectAddsUp(s);
  });

  it('joins a month with no exchange rate at its end to the next, so no false loss or gain shows', () => {
    // No exchange rate from 15 February to 10 March 2026.
    const s = changes(
      '2025-07-01',
      '2026-06-30',
      (d) => (d >= '2026-02-15' && d <= '2026-03-10' ? 'no rate' : 10),
      [buy('2024-02-05', 100, 10)],
    );
    expect(s.leftOut).toEqual([]);
    const joined = s.changes.find((c) => c.start === '2026-02-01')!;
    expect(joined).toMatchObject({ end: '2026-03-31', whole: true, capitalGain: 0 });
    expect(s.changes).toHaveLength(11);
    expectAddsUp(s);
  });

  it('keeps Needs review, with its reasons, from the figures it is worked out from', () => {
    // A trust payment with no annual tax statement, its year over.
    const activities = [
      buy('2024-02-05', 100, 10),
      act({ type: 'DIVIDEND', date: '2025-03-15', amount: 70, id: 'dist' }),
    ];
    const r = computeTax({
      activities,
      annotations: [],
      assetDefaults: [{ assetId: 'VAS', structure: 'etf_amit' }],
    });
    const s = performanceSeries({
      activities,
      income: r.years.flatMap((y) => y.income),
      statements: r.statements,
      issues: r.issues,
      prices: { VAS: prices('2024-01-01', '2026-12-01', () => 10) },
      start: null,
      end: '2026-12-01',
    });
    const [before, paid] = s.changes;
    expect(before!.status).not.toBe('needs_review');
    expect(paid!.status).toBe('needs_review');
    expect(paid!.reasons!.length).toBeGreaterThan(0);
  });

  it('starts at the first holding drawn, not an older one left out for having no prices', () => {
    const activities = [
      buy('2008-03-03', 50, 5, { assetId: 'OLD', symbol: 'OLD' }),
      buy('2026-04-10', 100, 10),
    ];
    const s = changes(null, '2026-12-01', wavy, activities);
    expect(s.leftOut).toEqual(['OLD']);
    expect(s.priceReasons.OLD).toBeTruthy();
    expect(s.points[0]!.date).toBe('2026-04-10');
    expect(s.changes[0]).toMatchObject({ by: 'month', start: '2026-04-10' });
    expect(s.changes).toHaveLength(9);
    expectAddsUp(s);
  });

  it('is empty when there is nothing to draw', () => {
    expect(changes('2025-07-01', '2026-06-30', () => null).changes).toEqual([]);
    expect(changes('2025-07-01', '2026-06-30', () => 10, []).changes).toEqual([]);
  });
});
