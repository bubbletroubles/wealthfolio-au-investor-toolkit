// Needs data when a sale's indexation is waiting on a CPI figure that should be out (design
// spec, "CGT changes from 1 July 2027"; ITAA 1997 s 960-275(1B), s 960-280). Synthetic fixtures
// and index numbers only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { lockMatching } from './matching-locks';
import { previewSale } from './parcels';
import { buy, sell, settings } from './test-helpers';
import type { Annotation, TaxActivity } from './types';

const bought = buy('2027-07-05', 100, 10);
const sold = (date: string, extra: Partial<TaxActivity> = {}) => sell(date, 100, 20, extra);

const items = (
  activities: TaxActivity[],
  asOf: string,
  { cpi = {} as Record<string, number>, s = settings(), annotations = [] as Annotation[] } = {},
) =>
  computeTax({
    activities,
    annotations,
    assetDefaults: [],
    settings: s,
    asOf,
    cpi,
  }).issues.filter((i) => i.code === 'cpi_missing');

describe('a sale waiting on a CPI figure (s 960-275(1B))', () => {
  // Sold in the March 2029 quarter, indexed from the September 2028 quarter's purchase.
  const activities = [buy('2028-07-05', 100, 10), sold('2029-08-10')];

  it('is listed with its holding, account and year once the figure should be out', () => {
    const [item, ...more] = items(activities, '2029-11-01', { cpi: { '2028-Q3': 100 } });
    expect(more).toEqual([]);
    expect(item).toMatchObject({ accountId: 'acc1', assetId: 'VAS', taxpayerId: 'me', fy: 2030 });
    expect(item!.message).toContain('September 2029 quarter');
  });

  it('isn’t listed before the figure is due', () => {
    expect(items(activities, '2029-10-31', { cpi: { '2028-Q3': 100 } })).toEqual([]);
  });

  it('goes once an update brings the figure', () => {
    const cpi = { '2028-Q3': 100, '2029-Q3': 103 };
    expect(items(activities, '2030-06-01', { cpi })).toEqual([]);
  });

  it('is due from 1 February, May, August and November after each quarter', () => {
    for (const [date, before, due] of [
      ['2028-11-15', '2029-01-31', '2029-02-01'],
      ['2029-02-15', '2029-04-30', '2029-05-01'],
      ['2029-05-15', '2029-07-31', '2029-08-01'],
      ['2029-08-15', '2029-10-31', '2029-11-01'],
    ] as const) {
      const trade = [bought, sold(date)];
      const cpi = { '2027-Q3': 100 };
      expect(items(trade, before, { cpi }), before).toEqual([]);
      expect(items(trade, due, { cpi }), due).toHaveLength(1);
    }
  });

  it('isn’t listed for a sale in the September 2027 quarter, which needs no figure', () => {
    const early = [buy('2026-01-05', 100, 10), sold('2027-09-20')];
    expect(items(early, '2030-01-01')).toEqual([]);
  });

  it('isn’t listed for a sale held under 12 months, which isn’t indexed', () => {
    expect(items([bought, sold('2028-03-10')], '2030-01-01')).toEqual([]);
  });

  // The deemed cost base is indexed from the September 2027 quarter to the sale's (s 960-275(1B)):
  // an update can't index it until the sale's own quarter is out.
  it('waits for the sale’s own quarter, not an earlier one it also needs', () => {
    const held = [buy('2026-01-05', 100, 10), sold('2027-10-10')];
    const value: Annotation = {
      kind: 'transition_snapshot',
      assetId: 'VAS',
      valuePerUnitAud: 12,
      valuationSource: 'manual',
      priceDate: '2027-06-30',
      status: 'confirmed',
      updatedAt: '',
    };
    expect(items(held, '2028-01-31', { annotations: [value] })).toEqual([]);
    const [item] = items(held, '2028-02-01', { annotations: [value] });
    expect(item!.message).toContain('December 2027 quarter');
  });

  it('isn’t listed for a sale with no gain for indexation to reduce (s 960-270)', () => {
    const loss = [bought, sell('2028-08-10', 100, 9)];
    expect(items(loss, '2030-01-01')).toEqual([]);
    // Nor Estimated: no figure can change it.
    const r = computeTax({ activities: loss, annotations: [], assetDefaults: [], cpi: {} });
    expect(r.years.flatMap((y) => y.disposals)[0]!.status).toBe('confirmed');
  });

  it('isn’t listed for units that cost nothing: indexing nil changes nothing (s 960-275(1B))', () => {
    const free = [buy('2027-07-05', 100, 0), sold('2028-08-10')];
    expect(items(free, '2030-01-01')).toEqual([]);
  });

  it('names the income year of the sale', () => {
    const [item] = items([bought, sold('2028-08-10')], '2030-01-01');
    expect(item!.message).toContain('FY 2028/29');
  });

  it('isn’t listed for a part sold at cost, whatever the rounding (s 960-270)', () => {
    const atCost = [buy('2027-07-05', 5, 0.1), sell('2028-08-10', 3, 0.1)];
    expect(items(atCost, '2030-01-01')).toEqual([]);
  });

  it('is listed once for two sales of a holding in one year', () => {
    const two = [bought, sell('2028-08-10', 50, 20), sell('2028-12-10', 50, 20)];
    expect(items(two, '2030-01-01')).toHaveLength(1);
  });

  it('is raised for whichever taxpayer’s account made the sale', () => {
    const s = settings({
      taxpayers: [
        { id: 'me', name: 'Me', entity: 'individual' },
        { id: 'sam', name: 'Sam', entity: 'individual' },
      ],
      accounts: [
        { accountId: 'acc1', taxpayerId: 'me', ownershipPct: 100 },
        { accountId: 'acc2', taxpayerId: 'sam', ownershipPct: 100 },
      ],
    });
    const theirs = [
      buy('2027-07-05', 100, 10, { accountId: 'acc2' }),
      sold('2028-08-10', { accountId: 'acc2' }),
    ];
    expect(items(theirs, '2030-01-01', { s })).toMatchObject([{ taxpayerId: 'sam' }]);
  });
});

describe('a sale waiting on a CPI figure in a locked period', () => {
  const sale = sold('2028-08-10', { id: 's1' });
  const activities = [bought, sale];
  const locked = lockMatching(settings(), 'me', '2029-06-30', '2029-07-01T00:00:00Z', activities);
  const run = (held: TaxActivity[]) => {
    const r = computeTax({
      activities: held,
      annotations: [],
      assetDefaults: [],
      settings: locked,
      asOf: '2030-01-01',
      cpi: {},
    });
    const lines = r.years.flatMap((y) => y.disposals);
    expect(r.reviewSale(previewSale(r.parcelInput, 's1', null).disposals)).toEqual(lines);
    expect(r.issues.filter((i) => i.code === 'cpi_missing')).toHaveLength(1);
    return lines[0]!.status;
  };

  it('is still listed, and the sale stays Estimated while nothing changed', () => {
    expect(run(activities)).toBe('estimated');
  });

  it('is Needs review once the holding changed since the lock', () => {
    expect(run([{ ...bought, unitPrice: 9, amount: 900 }, sale])).toBe('needs_review');
  });
});
