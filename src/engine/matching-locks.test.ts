// Locking past sales and changing the default method from a past date (design spec, "Locking
// past sales"; TD 33 paras 3 and 4). Synthetic fixtures only (CLAUDE.md, "Data privacy").
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { buildParcels } from './parcels';
import { fyOf } from './dates';
import { defaultMethodFor } from './matching';
import {
  holdingsChangedSinceLock,
  isSaleLocked,
  lockedThrough,
  lockedSales,
  lockMatching,
  salesChangedSinceLock,
  salesRematched,
  unlockMatching,
} from './matching-locks';
import {
  assignAccount,
  removeMatchingDefault,
  removeTaxpayer,
  updateTaxpayer,
  setMatchingDefault,
} from './settings';
import { act, buy, sell, settings } from './test-helpers';
import type { Disposal, OpeningParcel } from './types';

const AT = '2026-12-21T00:00:00Z';
const b1 = buy('2020-01-10', 100, 4, { id: 'b1' });
const b2 = buy('2023-01-10', 100, 12, { id: 'b2' });
const s1 = sell('2024-03-01', 50, 10, { id: 's1' });
const s2 = sell('2025-09-01', 50, 10, { id: 's2' });
const activities = [b1, b2, s1, s2];
const fy = (d: string) => fyOf(d);
const locked = (through = '2025-06-30') => lockMatching(settings(), 'me', through, AT, activities);

describe('changing the default method from a past date (TD 33 para 4: the taxpayer selects)', () => {
  it('a change can start on a past date, so history added later can be matched as it was', () => {
    const s = setMatchingDefault(settings(), 'me', 'lifo', '2023-07-01');
    expect(defaultMethodFor(s, 'acc1', '2024-03-01')).toBe('lifo');
    expect(defaultMethodFor(s, 'acc1', '2023-06-30')).toBe('fifo');
  });

  it('removing a change puts back the method before it', () => {
    const s = setMatchingDefault(settings(), 'me', 'lifo', '2023-07-01');
    expect(
      defaultMethodFor(removeMatchingDefault(s, 'me', '2023-07-01'), 'acc1', '2024-03-01'),
    ).toBe('fifo');
  });

  it('counts the past sales on the default that a change would re-match, by financial year', () => {
    const before = settings();
    const after = setMatchingDefault(before, 'me', 'lifo', '2020-01-01');
    expect(salesRematched(before, after, 'me', activities, new Set(), fy)).toEqual([
      { fy: 2024, sales: 1 },
      { fy: 2026, sales: 1 },
    ]);
    // A sale with its own choice of parcels isn't reached by the default.
    expect(salesRematched(before, after, 'me', activities, new Set(['s1']), fy)).toEqual([
      { fy: 2026, sales: 1 },
    ]);
  });

  it('counts same-day sales in the order the parcels replay them (by when created), whatever the list order', () => {
    // The default sale was made first, so it is re-matched and the chosen one after it counts.
    const first = sell('2024-03-01', 10, 10, { id: 'z1', createdAt: '2024-03-01T01:00:00Z' });
    const second = sell('2024-03-01', 10, 10, { id: 'z0', createdAt: '2024-03-01T02:00:00Z' });
    const after = setMatchingDefault(settings(), 'me', 'lifo', '2020-01-01');
    expect(
      salesRematched(settings(), after, 'me', [b1, b2, second, first], new Set(['z0']), fy),
    ).toEqual([{ fy: 2024, sales: 2 }]);
  });

  it('a sale whose saved parcels no longer fit but which keeps its own method is not reached by the default', () => {
    const r = buildParcels({
      activities,
      parcelSelections: [
        {
          kind: 'parcel_selection',
          activityId: 's1',
          fingerprint: activityFingerprint(s1),
          method: 'lifo',
          picks: [{ parcelId: 'p_gone', units: 50 }],
          status: 'confirmed',
          updatedAt: '',
        },
      ],
    });
    expect(r.salePools['s1']!.chosenForSale).toBe(true);
  });

  it('counts the later sales of a holding too, which draw from what the re-matched sale left', () => {
    // LIFO from 2025-07-01 already; adding minimise gain from 2024-01-01 re-matches s1, and s2,
    // still on LIFO, then takes from different parcels.
    const before = setMatchingDefault(settings(), 'me', 'lifo', '2025-07-01');
    const after = setMatchingDefault(before, 'me', 'minimise_gain', '2024-01-01');
    expect(salesRematched(before, after, 'me', activities, new Set(), fy)).toEqual([
      { fy: 2024, sales: 1 },
      { fy: 2026, sales: 1 },
    ]);
  });
});

describe('locking past sales once a return is lodged (TD 33 para 3: records support the choice)', () => {
  it('locks sales up to the date, and refuses method changes that reach them', () => {
    const s = locked();
    expect(lockedThrough(s, 'me')).toBe('2025-06-30');
    expect(isSaleLocked(s, 'acc1', '2024-03-01')).toBe(true);
    expect(isSaleLocked(s, 'acc1', '2025-09-01')).toBe(false);
    expect(() => setMatchingDefault(s, 'me', 'lifo', '2025-06-30')).toThrow(/locked/);
    expect(() => removeMatchingDefault(s, 'me', '2024-01-01')).toThrow(/locked/);
    // After the lock a change is fine.
    expect(
      defaultMethodFor(setMatchingDefault(s, 'me', 'lifo', '2025-07-01'), 'acc1', '2025-09-01'),
    ).toBe('lifo');
  });

  it('notices an edited, deleted or backfilled activity in the locked period, and not later ones', () => {
    const s = locked();
    expect(holdingsChangedSinceLock(s, 'me', activities).size).toBe(0);
    const edited = [b1, { ...b2, unitPrice: 13 }, s1, s2];
    expect([...holdingsChangedSinceLock(s, 'me', edited)]).toEqual(['VAS']);
    expect([...holdingsChangedSinceLock(s, 'me', [b1, b2, s2])]).toEqual(['VAS']);
    const backfilled = [
      buy('2019-05-01', 10, 3, { id: 'old', assetId: 'IOZ', symbol: 'IOZ' }),
      ...activities,
    ];
    expect([...holdingsChangedSinceLock(s, 'me', backfilled)]).toEqual(['IOZ']);
    expect(holdingsChangedSinceLock(s, 'me', [...activities, sell('2025-10-01', 1, 10)]).size).toBe(
      0,
    );
  });

  it('locking again accepts the changes; unlocking frees the sales and is kept in the history', () => {
    const edited = [b1, { ...b2, unitPrice: 13 }, s1, s2];
    const again = lockMatching(locked(), 'me', '2025-06-30', AT, edited);
    expect(holdingsChangedSinceLock(again, 'me', edited).size).toBe(0);
    const open = unlockMatching(again, 'me', AT);
    expect(lockedThrough(open, 'me')).toBeNull();
    expect(open.matchingLocks).toHaveLength(3);
    expect(() => setMatchingDefault(open, 'me', 'lifo', '2024-01-01')).not.toThrow();
  });

  it('a sale in a locked period whose activities changed is Needs review, with one item per holding', () => {
    const s = locked();
    const edited = [b1, { ...b2, unitPrice: 13 }, s1, s2];
    const r = computeTax({ activities: edited, annotations: [], assetDefaults: [], settings: s });
    const lockReason = (id: string) =>
      r.years
        .flatMap((y) => y.disposals)
        .filter((d) => d.activityId === id)
        .some((d) =>
          d.reasons?.some((x) => x.kind === 'issue' && x.issue.code === 'locked_sales_changed'),
        );
    const lockedSale = r.years.flatMap((y) => y.disposals).filter((d) => d.activityId === 's1');
    expect(lockedSale.every((d) => d.status === 'needs_review')).toBe(true);
    expect(lockReason('s1')).toBe(true);
    expect(lockReason('s2')).toBe(false);
    expect(r.issues.filter((i) => i.code === 'locked_sales_changed')).toHaveLength(1);
    // Unchanged since the lock: nothing to check.
    const same = computeTax({ activities, annotations: [], assetDefaults: [], settings: s });
    expect(same.issues.some((i) => i.code === 'locked_sales_changed')).toBe(false);
  });

  it('records the parcels each locked sale uses: a change from any cause, with the transactions unchanged, is Needs review', () => {
    // Locked on FIFO; later a parcel choice for s1 appears (an older version, a restore, or a
    // record date that changes a ranking all look the same: the sale uses other parcels).
    const before = computeTax({
      activities,
      annotations: [],
      assetDefaults: [],
      settings: settings(),
    });
    const s = lockMatching(settings(), 'me', '2025-06-30', AT, activities, {
      disposals: before.years.flatMap((y) => y.disposals),
    });
    expect(s.matchingLocks?.at(-1)?.sales).toEqual([
      { assetId: 'VAS', hash: expect.any(String), fys: [2024] },
    ]);
    const same = computeTax({ activities, annotations: [], assetDefaults: [], settings: s });
    expect(same.issues.some((i) => i.code === 'locked_sales_changed')).toBe(false);
    const other = computeTax({
      activities,
      annotations: [
        {
          kind: 'parcel_selection',
          activityId: 's1',
          fingerprint: activityFingerprint(s1),
          picks: [{ parcelId: 'p_b2', units: 50 }],
          status: 'confirmed',
          updatedAt: '',
        },
      ],
      assetDefaults: [],
      settings: s,
    });
    const issue = other.issues.find((i) => i.code === 'locked_sales_changed');
    expect(issue?.message).toMatch(/the parcels its sales use changed/);
    const sale = other.years.flatMap((y) => y.disposals).filter((d) => d.activityId === 's1');
    expect(sale.every((d) => d.status === 'needs_review')).toBe(true);
  });

  const lockWithSales = () =>
    lockMatching(settings(), 'me', '2025-06-30', AT, activities, {
      disposals: computeTax({
        activities,
        annotations: [],
        assetDefaults: [],
        settings: settings(),
      }).years.flatMap((y) => y.disposals),
    });

  it('a year whose only locked sale was deleted has its capital gains Needs review, with an item for the year', () => {
    const r = computeTax({
      activities: [b1, b2, s2],
      annotations: [],
      assetDefaults: [],
      settings: lockWithSales(),
    });
    const gone = r.issues.find((i) => i.code === 'locked_sales_changed' && i.fy === 2024);
    expect(gone?.activityId).toBeUndefined();
    expect(gone?.message).toMatch(/no longer there/);
    expect(r.years.find((y) => y.fy === 2024)?.cgt.status).toBe('needs_review');
  });

  it('records units at full precision, so picks differing past six decimal places differ', () => {
    const line = (units: number) =>
      ({
        kind: 'sale',
        activityId: 's1',
        assetId: 'VAS',
        accountId: 'acc1',
        parcelId: 'p1',
        disposed: '2024-03-01',
        units,
      }) as Disposal;
    const hash = (u: number[]) => lockedSales(settings(), 'me', u.map(line), '2025-06-30')[0]!.hash;
    expect(hash([0.5000001, 0.4999999])).not.toBe(hash([0.5000002, 0.4999998]));
  });

  it('keeps the fingerprints on the newest entry only, so the history stays small', () => {
    const twice = lockMatching(lockWithSales(), 'me', '2025-06-30', AT, activities, {
      disposals: [],
    });
    const [older, newest] = twice.matchingLocks!;
    expect(older!.holdings).toEqual([]);
    expect(older!.sales).toBeUndefined();
    expect(newest!.holdings.length).toBeGreaterThan(0);
  });

  it('a lock saved before the parcels were recorded checks the transactions only', () => {
    const s = locked();
    expect(s.matchingLocks?.at(-1)?.sales).toBeUndefined();
    expect(salesChangedSinceLock(s, 'me', []).size).toBe(0);
  });

  it('lists the item in each year with an affected sale, not only the first', () => {
    const s3 = sell('2025-03-01', 10, 10, { id: 's3' });
    const all = [...activities, s3];
    const s = lockMatching(settings(), 'me', '2025-06-30', AT, all);
    const edited = [b1, { ...b2, unitPrice: 13 }, s1, s2, s3];
    const r = computeTax({ activities: edited, annotations: [], assetDefaults: [], settings: s });
    const items = (fy: number) =>
      r.years.find((y) => y.fy === fy)!.issues.filter((i) => i.code === 'locked_sales_changed');
    expect(items(2024)).toHaveLength(1);
    expect(items(2025)).toHaveLength(1);
  });

  it('notices a transfer out recorded after the lock date that takes effect before it (its pair arrived first)', () => {
    // Paired transfers: units leave on the earlier of the two dates (pairTransfers).
    const tin = act({
      type: 'TRANSFER_IN',
      date: '2025-06-28',
      quantity: 50,
      id: 'tin',
      accountId: 'acc2',
      sourceGroupId: 'g',
    });
    const tout = act({
      type: 'TRANSFER_OUT',
      date: '2025-07-02',
      quantity: 50,
      id: 'tout',
      sourceGroupId: 'g',
    });
    const all = [...activities, tin, tout];
    const s = lockMatching(settings(), 'me', '2025-06-30', AT, all);
    const edited = [...activities, tin, { ...tout, quantity: 100 }];
    expect([...holdingsChangedSinceLock(s, 'me', edited)]).toEqual(['VAS']);
  });

  it('notices a transfer in moved so its pair leaves at another date, though both are recorded after the lock', () => {
    // Out on 2 July, in on 28 June: the units leave on 28 June. Moving the arrival to 26 June
    // takes them away before a 27 June sale, with neither leg dated in the locked period.
    const tin = act({
      type: 'TRANSFER_IN',
      date: '2025-06-28',
      quantity: 50,
      id: 'tin2',
      accountId: 'acc2',
      sourceGroupId: 'g2',
    });
    const tout = act({
      type: 'TRANSFER_OUT',
      date: '2025-07-02',
      quantity: 50,
      id: 'tout2',
      sourceGroupId: 'g2',
    });
    const sale = sell('2025-06-27', 10, 10, { id: 's27' });
    const all = [...activities, sale, tin, tout];
    const s = lockMatching(settings(), 'me', '2025-06-30', AT, all);
    expect(holdingsChangedSinceLock(s, 'me', all).size).toBe(0);
    const moved = [...activities, sale, { ...tin, date: '2025-06-26' }, tout];
    expect([...holdingsChangedSinceLock(s, 'me', moved)]).toEqual(['VAS']);
  });

  it('notices an opening parcel edited for an activity in the locked period', () => {
    const tin = act({ type: 'TRANSFER_IN', date: '2021-01-01', quantity: 10, id: 'tin' });
    const op: OpeningParcel = {
      kind: 'opening_parcel',
      activityId: 'tin',
      fingerprint: 'fp',
      parcelId: 'op_tin_1',
      acquired: '2015-01-01',
      units: 10,
      costBaseAud: 50,
      status: 'confirmed',
      updatedAt: '',
    };
    const all = [...activities, tin];
    const s = lockMatching(settings(), 'me', '2025-06-30', AT, all, { openings: [op] });
    expect(holdingsChangedSinceLock(s, 'me', all, [op]).size).toBe(0);
    expect([
      ...holdingsChangedSinceLock(s, 'me', all, [{ ...op, acquired: '2019-01-01' }]),
    ]).toEqual(['VAS']);
  });

  it('refuses a lock without a real calendar date', () => {
    expect(() => lockMatching(settings(), 'me', '', AT, activities)).toThrow(/date/);
    expect(() => lockMatching(settings(), 'me', '2023-02-30', AT, activities)).toThrow(/date/);
  });

  it('refuses to remove a taxpayer, or move their account away, while their sales are locked', () => {
    const s = locked();
    const withTwo = {
      ...s,
      taxpayers: [...s.taxpayers, { id: 'sam', name: 'Sam', entity: 'individual' as const }],
    };
    expect(() => removeTaxpayer(withTwo, 'me')).toThrow(/locked/);
    expect(() => assignAccount(withTwo, 'acc1', 'sam')).toThrow(/locked/);
    // The entity decides the CGT discount (s 115-100), for the locked years too.
    expect(() => updateTaxpayer(withTwo, 'me', { entity: 'company' })).toThrow(/locked/);
    expect(updateTaxpayer(withTwo, 'me', { name: 'Alex' }).taxpayers[0]?.name).toBe('Alex');
    // Once unlocked, both go ahead; removing the taxpayer drops their lock history.
    const open = unlockMatching(withTwo, 'me', AT);
    expect(assignAccount(open, 'acc1', 'sam').accounts[0]?.taxpayerId).toBe('sam');
    expect(removeTaxpayer(open, 'me').matchingLocks).toEqual([]);
  });
});
