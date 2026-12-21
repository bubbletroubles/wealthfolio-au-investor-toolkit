// Sold securities report (design spec, "Portfolio reports"). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { soldSecuritiesReport } from './sold-securities';
import { buy, sell, settings } from './test-helpers';
import type { Disposal } from './types';

describe('soldSecuritiesReport', () => {
  const bhp = { assetId: 'BHP', symbol: 'BHP' };
  const activities = [
    buy('2024-01-01', 100, 10),
    buy('2025-12-01', 100, 12),
    sell('2026-03-01', 150, 15, { id: 's1' }),
    buy('2025-08-01', 10, 20, bhp),
    sell('2026-02-01', 10, 15, { ...bhp, id: 's2' }),
  ];
  const r = computeTax({ activities, annotations: [], assetDefaults: [], settings: settings() });
  const year = r.years.find((y) => y.fy === 2026)!;
  const report = soldSecuritiesReport(year);

  it('shows one row per sale, splitting gains held over 12 months from shorter ones (s 115-25)', () => {
    expect(report.rows.map((x) => x.activityId)).toEqual(['s2', 's1']);
    const vas = report.rows[1]!;
    expect(vas.units).toBe(150);
    expect(vas.parcels).toBe(2);
    expect(vas.proceeds).toBe(2250);
    expect(vas.costBase).toBe(1600);
    expect(vas.discountableGain).toBe(500);
    expect(vas.otherGain).toBe(150);
    expect(vas.loss).toBe(0);
    expect(report.rows[0]!.loss).toBe(50);
  });

  it('agrees with the CGT calculation for the year', () => {
    const t = report.totals;
    expect(t.discountableGain + t.otherGain).toBe(year.cgt.totalCurrentYearGains);
    expect(t.loss).toBe(year.cgt.currentYearLosses);
  });
});

describe('soldSecuritiesReport: CGT events', () => {
  const e10 = (disposed: string, atSale: string, parcelId: string): Disposal => ({
    activityId: 'adj1',
    kind: 'capital_return_excess',
    accountId: 'acc1',
    assetId: 'VAS',
    symbol: 'VAS',
    parcelId,
    acquired: '2024-01-01',
    disposed,
    units: 10,
    proceeds: 5,
    costBase: 0,
    reducedCostBase: 0,
    gainOrLoss: 5,
    heldDays: 400,
    discountEligible: true,
    matching: null,
    atSale,
    status: 'confirmed',
    notes: [],
  });

  it('keeps E10 lines one adjustment made at two sales as two events (E10, s 104-107E)', () => {
    const r = computeTax({
      activities: [],
      annotations: [],
      assetDefaults: [],
      settings: settings(),
    });
    const year = { ...r.years[0]!, fy: 2026, disposals: [] as Disposal[] };
    const report = soldSecuritiesReport({
      ...year,
      disposals: [e10('2025-08-10', 's1', 'p1'), e10('2025-09-20', 's2', 'p2')],
    });
    expect(report.rows.map((x) => x.date)).toEqual(['2025-08-10', '2025-09-20']);
    expect(report.rows.map((x) => x.parcels)).toEqual([1, 1]);
  });
});

describe('sold securities from 1 July 2027 (s 102-6, s 112-160)', () => {
  it('puts the discounted deferred gain with the discountable gains, the gain after it with the others, and counts it apart', () => {
    const r = computeTax({
      activities: [buy('2020-01-10', 100, 10), sell('2027-08-01', 100, 15)],
      annotations: [
        {
          kind: 'transition_snapshot',
          assetId: 'VAS',
          valuePerUnitAud: 12,
          valuationSource: 'quote',
          priceDate: '2027-06-30',
          status: 'confirmed',
          updatedAt: '2027-07-01T00:00:00Z',
        },
      ],
      assetDefaults: [],
      settings: settings(),
    });
    const year = r.years.find((y) => y.fy === 2028)!;
    const t = soldSecuritiesReport(year).totals;
    expect(t).toMatchObject({ discountableGain: 200, otherGain: 300, deferredGain: 200, loss: 0 });
    expect(t.discountableGain + t.otherGain).toBe(year.cgt.totalCurrentYearGains);
  });
});
