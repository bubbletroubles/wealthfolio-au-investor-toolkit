// A default matching method for one holding (design spec, "Matching sales to parcels"; TD 33
// para 4: the taxpayer selects). Synthetic fixtures only (CLAUDE.md, "Data privacy").
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { fyOf } from './dates';
import { removeHoldingMethod, setHoldingMethod } from './holding-matching';
import { defaultFor, defaultMethodFor } from './matching';
import { lockMatching, salesRematched } from './matching-locks';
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
    expect(defaultFor(s, 'acc2', '2026-02-28', 'VAS')).toEqual({ method: 'fifo', from: 'holding' });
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
    expect([r.salePools.VASs!.defaultFrom, r.salePools.CBAs!.defaultFrom]).toEqual([
      'holding',
      'portfolio',
    ]);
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

describe('past sales keep a holding’s method', () => {
  const setUp = () => {
    const { settings, id: sam } = addTaxpayer(
      withMethods(
        entry(),
        entry({ accountId: 'acc1', method: 'maximise_gain', from: '2026-04-01' }),
        entry({ accountId: 'acc1', method: 'default', from: '2026-06-01' }),
      ),
      'Sam',
    );
    // Sam's own method for the holding must not reach sales from before the move.
    return {
      sam,
      s: setHoldingMethod(
        settings,
        entry({ taxpayerId: sam, method: 'minimise_gain', from: '2020-01-01' }),
      ),
    };
  };
  const over = (s: Settings, assetId = 'VAS') =>
    ['2025-12-31', '2026-02-01', '2026-05-01', '2026-07-01', TODAY].map((d) =>
      defaultMethodFor(s, 'acc1', d, assetId),
    );

  it('when the account moves to another taxpayer, whose methods apply from the move', () => {
    const { s, sam } = setUp();
    const past = ['minimise_cgt', 'lifo', 'maximise_gain', 'lifo'];
    expect(over(s)).toEqual([...past, 'lifo']);
    const moved = assignAccount(s, 'acc1', sam, TODAY);
    expect(over(moved)).toEqual([...past, 'minimise_gain']);
    expect(over(moved, 'CBA')).toEqual([...Array(4).fill('minimise_cgt'), 'fifo']);
    // The other account is still the first taxpayer's.
    expect(defaultMethodFor(moved, 'acc2', TODAY, 'VAS')).toBe('lifo');
    // Moved back: every earlier stretch still as it was, and one-account methods are gone.
    const back = assignAccount(moved, 'acc1', 'default', '2027-01-15');
    expect(over(back)).toEqual([...past, 'minimise_gain']);
    expect(defaultMethodFor(back, 'acc1', '2027-01-15', 'VAS')).toBe('lifo');
    expect(back.holdingMatching!.some((m) => m.accountId === 'acc1')).toBe(false);
  });

  it('when their taxpayer is removed, whose own methods go', () => {
    const { s, sam } = setUp();
    const owned = assignAccount(s, 'acc1', sam, '2026-07-01');
    const after = removeTaxpayer(owned, sam, TODAY);
    expect(defaultMethodFor(after, 'acc1', '2026-08-01', 'VAS')).toBe('minimise_gain');
    expect(defaultMethodFor(after, 'acc1', TODAY, 'VAS')).toBe('lifo');
    expect(after.holdingMatching!.some((m) => m.taxpayerId === sam)).toBe(false);
  });

  it('when their taxpayer’s entity changes, with the discount they were ranked with (s 115-100)', () => {
    const { s } = setUp();
    const after = updateTaxpayer(s, 'default', { entity: 'smsf' }, TODAY);
    expect(over(after)).toEqual(over(s));
    expect(after.accountMatching!.every((k) => k.discountRate === 0.5)).toBe(true);
  });
});
