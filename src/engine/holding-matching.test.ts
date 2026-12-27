// A default matching method for one holding (design spec, "Matching sales to parcels"; TD 33
// para 4: the taxpayer selects). Synthetic fixtures only (CLAUDE.md, "Data privacy").
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { fyOf } from './dates';
import { activityFingerprint } from './fingerprint';
import { removeHoldingMethod, setHoldingMethod } from './holding-matching';
import { defaultFor, defaultMethodFor, methodOriginText } from './matching';
import { EXCLUDED_TAXPAYER_ID } from './accounts';
import { lockMatching, salesReassigned, salesRematched } from './matching-locks';
import {
  addTaxpayer,
  assignAccount,
  defaultSettings,
  removeTaxpayer,
  setMatchingDefault,
  updateTaxpayer,
} from './settings';
import { act, buy, sell } from './test-helpers';
import type { HoldingMethod, Settings, TaxActivity } from './types';

const TODAY = '2026-12-27';
const base = () => defaultSettings(['acc1', 'acc2']);
const entry = (over: Partial<HoldingMethod> = {}): HoldingMethod => ({
  taxpayerId: 'default',
  assetId: 'VAS',
  method: 'lifo',
  from: '2026-01-01',
  ...over,
});
const withMethods = (...entries: HoldingMethod[]) =>
  entries.reduce(
    setHoldingMethod,
    setMatchingDefault(base(), 'default', 'minimise_cgt', '2025-01-01'),
  );
const methods = (s: Settings, date: string) =>
  ['acc1', 'acc2'].flatMap((a) => ['VAS', 'CBA'].map((h) => defaultMethodFor(s, a, date, h)));

describe('the method for a sale with no choice of its own', () => {
  it('is the holding’s from its date in every account, and the portfolio default otherwise', () => {
    const s = withMethods(entry());
    expect(methods(s, '2025-12-31')).toEqual(Array(4).fill('minimise_cgt'));
    expect(methods(s, '2026-01-01')).toEqual(['lifo', 'minimise_cgt', 'lifo', 'minimise_cgt']);
  });

  it('is the holding’s for one account, ahead of its method for all', () => {
    const s = withMethods(
      entry(),
      entry({ accountId: 'acc2', method: 'fifo', from: '2025-06-01' }),
    );
    expect(methods(s, '2025-07-01')).toEqual([
      'minimise_cgt',
      'minimise_cgt',
      'fifo',
      'minimise_cgt',
    ]);
    expect(methods(s, '2026-02-01')).toEqual(['lifo', 'minimise_cgt', 'fifo', 'minimise_cgt']);
  });

  it('goes back a level from the day a holding’s method ends', () => {
    const s = withMethods(
      entry(),
      entry({ accountId: 'acc2', method: 'fifo' }),
      entry({ accountId: 'acc2', method: 'default', from: '2026-03-01' }),
      entry({ method: 'default', from: '2026-05-01' }),
    );
    expect(defaultFor(s, 'acc2', '2026-02-28', 'VAS')).toEqual({
      method: 'fifo',
      from: 'holding_account',
    });
    expect(defaultFor(s, 'acc2', '2026-03-01', 'VAS')).toEqual({ method: 'lifo', from: 'holding' });
    expect(defaultFor(s, 'acc2', '2026-05-01', 'VAS')).toEqual({
      method: 'minimise_cgt',
      from: 'portfolio',
    });
  });

  it('is the account’s taxpayer’s: another taxpayer’s method for the same holding doesn’t apply', () => {
    const { settings, id } = addTaxpayer(base(), 'Sam');
    const s = setHoldingMethod(settings, entry({ taxpayerId: id }));
    expect(defaultMethodFor(s, 'acc1', TODAY, 'VAS')).toBe('fifo');
  });

  it('setting one from the same day replaces it, for that holding and account only', () => {
    const s = withMethods(entry(), entry({ accountId: 'acc1' }), entry({ method: 'fifo' }));
    expect(s.holdingMatching).toEqual([entry({ accountId: 'acc1' }), entry({ method: 'fifo' })]);
    expect(removeHoldingMethod(s, entry()).holdingMatching).toEqual([entry({ accountId: 'acc1' })]);
  });
});

describe('sales of two holdings', () => {
  const two = (assetId: string): TaxActivity[] => [
    buy('2020-01-10', 100, 4, { id: `${assetId}1`, assetId }),
    buy('2025-01-10', 100, 12, { id: `${assetId}2`, assetId }),
    sell('2026-03-01', 50, 10, { id: `${assetId}s`, assetId }),
  ];
  const activities = [...two('VAS'), ...two('CBA')];
  const run = (settings: Settings) =>
    computeTax({ activities, annotations: [], assetDefaults: [], settings });

  it('each use their own holding’s parcels, and say where the method came from', () => {
    const r = run(setHoldingMethod(base(), entry()));
    const sold = r.years.flatMap((y) => y.disposals);
    expect(sold.map((d) => [d.assetId, d.acquired, d.matching])).toEqual(
      expect.arrayContaining([
        ['VAS', '2025-01-10', 'LIFO'],
        ['CBA', '2020-01-10', 'FIFO'],
      ]),
    );
    expect(sold.map((d) => [d.assetId, methodOriginText(d.matchingFrom!)])).toEqual(
      expect.arrayContaining([
        ['VAS', 'This holding, all accounts'],
        ['CBA', 'No default set'],
      ]),
    );
  });

  it('are the only ones counted when a holding’s method would re-match them', () => {
    const count = (e: HoldingMethod) =>
      salesRematched(base(), setHoldingMethod(base(), e), 'default', activities, new Set(), (d) =>
        fyOf(d),
      );
    expect(count(entry())).toEqual([{ fy: 2026, sales: 1 }]);
    expect(count(entry({ accountId: 'acc2' }))).toEqual([]);
    expect(count(entry({ from: '2026-03-02' }))).toEqual([]);
  });

  it('a transfer between accounts brings its parcels to the receiving account’s method', () => {
    const move = { assetId: 'VAS', quantity: 200, unitPrice: 5, sourceGroupId: 'g' };
    const moved = [
      ...two('VAS').slice(0, 2),
      act({ type: 'TRANSFER_OUT', date: '2026-02-01', ...move }),
      act({ type: 'TRANSFER_IN', date: '2026-02-01', accountId: 'acc2', ...move }),
      sell('2026-03-01', 50, 10, { id: 's', accountId: 'acc2' }),
    ];
    const settings = setHoldingMethod(base(), entry({ accountId: 'acc2' }));
    const r = computeTax({ activities: moved, annotations: [], assetDefaults: [], settings });
    expect(r.years.flatMap((y) => y.disposals)).toMatchObject([{ acquired: '2025-01-10' }]);
  });
});

describe('where a sale’s method was set, on its lines', () => {
  const activities = [
    buy('2020-01-10', 100, 4, { id: 'b1' }),
    buy('2025-01-10', 100, 12, { id: 'b2' }),
    sell('2026-03-01', 50, 10, { id: 's' }),
  ];
  const text = (settings: Settings, more: Partial<Parameters<typeof computeTax>[0]> = {}) => {
    const input = { activities, annotations: [], assetDefaults: [], settings, ...more };
    const [d] = computeTax(input).years.flatMap((y) => y.disposals);
    return [d!.matching, methodOriginText(d!.matchingFrom!)];
  };
  const chosen = (over: object) => ({
    annotations: [
      {
        kind: 'parcel_selection' as const,
        activityId: 's',
        fingerprint: activityFingerprint(activities[2]!),
        picks: [{ parcelId: 'b2', units: 50 }],
        status: 'confirmed' as const,
        updatedAt: '',
        ...over,
      },
    ],
  });

  it('names each level, the most specific in force', () => {
    const portfolio = setMatchingDefault(base(), 'default', 'fifo', '2025-01-01');
    const all = setHoldingMethod(portfolio, entry());
    const one = setHoldingMethod(all, entry({ accountId: 'acc1', method: 'minimise_gain' }));
    expect(text(base())).toEqual(['FIFO', 'No default set']);
    expect(text(portfolio)).toEqual(['FIFO', 'Portfolio default']);
    expect(text(all)).toEqual(['LIFO', 'This holding, all accounts']);
    expect(text(one)).toEqual(['MINIMISE_GAIN', 'This holding, this account']);
    expect(text(one, chosen({ method: 'fifo', picks: [] }))).toEqual(['FIFO', 'This sale']);
  });

  it('is the default when parcels chosen for the sale no longer fit', () => {
    const gone = chosen({ picks: [{ parcelId: 'gone', units: 50 }] });
    expect(text(withMethods(entry()), gone)).toEqual(['LIFO', 'This holding, all accounts']);
  });

  it('is the new taxpayer’s once the account is theirs', () => {
    const { settings, id } = addTaxpayer(withMethods(entry()), 'Sam');
    expect(text(assignAccount(settings, 'acc1', id))).toEqual(['FIFO', 'No default set']);
  });

  it('doesn’t say a sale’s own method will apply later while its saved parcels stay', () => {
    const unpriced = { ...activities[2]!, unitPrice: null, amount: null };
    const own = (parcelId: string | null) => ({
      activities: [...activities.slice(0, 2), unpriced],
      ...chosen({
        method: 'minimise_gain',
        fingerprint: activityFingerprint(unpriced),
        picks: parcelId ? [{ parcelId, units: 50 }] : [],
      }),
    });
    const { parcels } = computeTax({
      activities,
      annotations: [],
      assetDefaults: [],
      settings: base(),
    });
    const oldest = parcels.find((p) => p.acquired === '2020-01-10')!.id;
    expect(text(base(), own(oldest))).toEqual(['FIFO', 'This sale']);
    // Picking afresh each time, or with saved parcels that no longer fit, it will.
    const later = ['FIFO', 'This sale (minimise gain once the proceeds are entered)'];
    expect(text(base(), own(null))).toEqual(later);
    expect(text(base(), own('gone'))).toEqual(later);
  });

  it('names the method set when the unknown proceeds mean oldest first is used', () => {
    const unpriced = { ...activities[2]!, unitPrice: null, amount: null };
    const more = { activities: [...activities.slice(0, 2), unpriced] };
    expect(text(withMethods(entry({ method: 'minimise_gain' })), more)).toEqual([
      'FIFO',
      'This holding, all accounts (minimise gain once the proceeds are entered)',
    ]);
  });
});

describe('past sales counted across a transfer (the parcels move with it)', () => {
  const move = { assetId: 'VAS', quantity: 100, unitPrice: 5, sourceGroupId: 'g' };
  const bought = [
    buy('2020-01-10', 100, 4, { id: 'b1' }),
    buy('2023-01-10', 100, 12, { id: 'b2' }),
  ];
  const moved = (date: string) => [
    act({ type: 'TRANSFER_OUT', date, id: 'out', ...move }),
    act({ type: 'TRANSFER_IN', date, id: 'in', accountId: 'acc2', ...move }),
  ];
  const later = sell('2025-03-01', 50, 10, { id: 's2', accountId: 'acc2' });
  const count = (activities: TaxActivity[], settings = base()) =>
    salesRematched(
      settings,
      setHoldingMethod(settings, entry({ accountId: 'acc1', from: '2023-07-01' })),
      'default',
      activities,
      new Set(),
      (d) => fyOf(d),
    );
  const sold = sell('2024-03-01', 100, 10, { id: 's1' });

  it('counts the receiving account’s later sales, whose parcels do change', () => {
    const activities = [...bought, sold, ...moved('2024-08-01'), later];
    expect(count(activities)).toEqual([
      { fy: 2024, sales: 1 },
      { fy: 2025, sales: 1 },
    ]);
    const costOf = (settings: Settings) =>
      computeTax({ activities, annotations: [], assetDefaults: [], settings })
        .years.flatMap((y) => y.disposals)
        .find((d) => d.activityId === 's2')!.costBase;
    const after = setHoldingMethod(base(), entry({ accountId: 'acc1', from: '2023-07-01' }));
    expect([costOf(base()), costOf(after)]).toEqual([600, 200]);
  });

  it('leaves them out when the units moved before the first sale reached', () => {
    const activities = [...bought, ...moved('2023-08-01'), sold, later];
    expect(count(activities)).toEqual([{ fy: 2024, sales: 1 }]);
  });

  it('leaves out sales in an account that isn’t included', () => {
    const settings = assignAccount(base(), 'acc2', EXCLUDED_TAXPAYER_ID);
    const activities = [...bought, sold, ...moved('2024-08-01'), later];
    expect(count(activities, settings)).toEqual([{ fy: 2024, sales: 1 }]);
  });

  it('pairs transfers as the calculation does, without accounts that aren’t included', () => {
    // An unlinked transfer in to acc3 on the day is a closer match, but acc3 isn't included.
    const settings = assignAccount(base(), 'acc3', EXCLUDED_TAXPAYER_ID);
    const apart = { ...move, sourceGroupId: null };
    const into = (date: string, id: string, accountId: string) =>
      act({ type: 'TRANSFER_IN', date, id, accountId, ...apart });
    const activities = [
      ...bought,
      sold,
      act({ type: 'TRANSFER_OUT', date: '2024-08-01', id: 'out', ...apart }),
      into('2024-08-01', 'decoy', 'acc3'),
      into('2024-08-02', 'in', 'acc2'),
      later,
    ];
    expect(count(activities, settings)).toEqual([
      { fy: 2024, sales: 1 },
      { fy: 2025, sales: 1 },
    ]);
  });

  it('counts them when the sending account, with no sales of its own, changes hands or is left out', () => {
    const activities = [...bought, ...moved('2024-08-01'), later];
    const { settings, id: sam } = addTaxpayer(base(), 'Sam');
    for (const to of [sam, EXCLUDED_TAXPAYER_ID]) {
      const moving = assignAccount(settings, 'acc1', to);
      const both = [
        [settings, moving],
        [moving, settings],
      ] as const;
      for (const [from, after] of both)
        expect(salesReassigned(from, after, activities, (d) => fyOf(d))).toEqual([
          { fy: 2025, sales: 1 },
        ]);
    }
  });
  it('counts the sending account’s when leaving out or including the receiving one moves the day units left', () => {
    // The arrival is recorded first, so paired they leave on 30 June, else on 2 July.
    const leg = { ...move, sourceGroupId: 'g' };
    const activities = [
      ...bought,
      act({ type: 'TRANSFER_OUT', date: '2025-07-02', id: 'o', ...leg }),
      act({ type: 'TRANSFER_IN', date: '2025-06-30', id: 'i', ...leg, accountId: 'acc2' }),
      sell('2025-07-01', 1, 12, { id: 'between' }),
    ];
    const out = assignAccount(base(), 'acc2', EXCLUDED_TAXPAYER_ID);
    const both = [
      [base(), out],
      [out, base()],
    ] as const;
    for (const [from, after] of both)
      expect(salesReassigned(from, after, activities, (d) => fyOf(d))).toEqual([
        { fy: 2026, sales: 1 },
      ]);
  });
});

describe('a holding’s method and locked sales (design spec, "Locking past sales")', () => {
  it('can’t be set or removed from a locked day', () => {
    const s = lockMatching(
      withMethods(entry()),
      'default',
      '2026-06-30',
      '2026-12-01T00:00:00Z',
      [],
    );
    expect(() => setHoldingMethod(s, entry({ from: '2026-06-30' }))).toThrow(/locked/);
    expect(() => removeHoldingMethod(s, entry())).toThrow(/locked/);
    expect(setHoldingMethod(s, entry({ from: '2026-07-01' })).holdingMatching).toHaveLength(2);
  });
});

describe('a holding’s methods when who an account belongs to is corrected', () => {
  // The first taxpayer: LIFO in all accounts, maximise gain in acc1 alone. Sam: minimise gain in all.
  const setUp = () => {
    const { settings, id: sam } = addTaxpayer(
      withMethods(entry(), entry({ accountId: 'acc1', assetId: 'CBA', method: 'maximise_gain' })),
      'Sam',
    );
    const theirs = entry({ taxpayerId: sam, method: 'minimise_gain', from: '2020-01-01' });
    return { sam, s: setHoldingMethod(settings, theirs) };
  };
  const day = '2026-07-01';
  const over = (s: Settings, accountId: string) =>
    ['VAS', 'CBA'].map((assetId) => defaultMethodFor(s, accountId, day, assetId));

  it('one for all accounts stays with its taxpayer; one for that account goes with it', () => {
    const { s, sam } = setUp();
    expect(over(s, 'acc1')).toEqual(['lifo', 'maximise_gain']);
    const moved = assignAccount(s, 'acc1', sam);
    expect(over(moved, 'acc1')).toEqual(['minimise_gain', 'maximise_gain']);
    expect(over(moved, 'acc2')[0]).toBe('lifo');
    expect(assignAccount(moved, 'acc1', 'default')).toEqual(s);
  });

  it('one for that account can’t be set or removed for the taxpayer it left; one for all can', () => {
    const { s, sam } = setUp();
    const moved = assignAccount(s, 'acc1', sam);
    const old = entry({ accountId: 'acc1', assetId: 'CBA', method: 'fifo' });
    expect(() => setHoldingMethod(moved, old)).toThrow(/belongs to another taxpayer/);
    expect(() => removeHoldingMethod(moved, old)).toThrow(/belongs to another taxpayer/);
    expect(() => setHoldingMethod(moved, { ...old, taxpayerId: sam })).not.toThrow();
    expect(() => removeHoldingMethod(moved, entry())).not.toThrow();
  });

  it('one for an account comes back with it after the account was left out', () => {
    const { s, sam } = setUp();
    const out = assignAccount(s, 'acc1', EXCLUDED_TAXPAYER_ID);
    expect(over(assignAccount(out, 'acc1', sam), 'acc1')).toEqual([
      'minimise_gain',
      'maximise_gain',
    ]);
  });

  it('removing their taxpayer drops those for all accounts and keeps those for one', () => {
    const { s, sam } = setUp();
    const after = removeTaxpayer(assignAccount(s, 'acc1', sam), sam);
    expect(over(after, 'acc1')).toEqual(['lifo', 'maximise_gain']);
    expect(after.holdingMatching!.some((m) => m.taxpayerId === sam)).toBe(false);
  });
});
