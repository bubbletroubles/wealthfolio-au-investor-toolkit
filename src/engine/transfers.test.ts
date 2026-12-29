// Transfers between accounts and the opening parcels saved against them. Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { act, buy, sell } from './test-helpers';
import { openingSetStatus } from './transfers';
import type { OpeningParcel } from './types';

describe('status of a saved opening parcel set, as the parcels see it (CLAUDE.md, fingerprints)', () => {
  const tin = act({
    type: 'TRANSFER_IN',
    date: '2025-08-01',
    quantity: 100,
    id: 'tin',
    accountId: 'acc2',
  });
  const op = (units: number, fingerprint = activityFingerprint(tin)): OpeningParcel => ({
    kind: 'opening_parcel',
    activityId: 'tin',
    fingerprint,
    parcelId: 'op_tin_1',
    acquired: '2020-01-01',
    units,
    costBaseAud: 1000,
    status: 'confirmed',
    updatedAt: '',
  });

  it('matching parcels for an unchanged, unpaired transfer keep their own status', () => {
    expect(openingSetStatus(tin, [op(100)], [tin])).toBe('confirmed');
  });

  it('the transfer changed in Wealthfolio since the save: Needs review', () => {
    expect(openingSetStatus(tin, [op(100, 'old')], [tin])).toBe('needs_review');
  });

  it('parcels that don’t add up to the units transferred: Needs review', () => {
    expect(openingSetStatus(tin, [op(80)], [tin])).toBe('needs_review');
  });

  it('the transfer is now paired with a transfer out, so the set isn’t used: Needs review', () => {
    const out = act({ type: 'TRANSFER_OUT', date: '2025-08-01', quantity: 100, accountId: 'acc1' });
    expect(openingSetStatus(tin, [op(100)], [out, tin])).toBe('needs_review');
  });
});

describe('a split while units move between accounts (ATO, "Share splits and consolidations")', () => {
  for (const splitIn of ['acc1', 'acc2'])
    it(`all the new units arrive, with the split recorded in ${splitIn}`, () => {
      const r = computeTax({
        activities: [
          buy('2025-07-01', 100, 10),
          act({ type: 'TRANSFER_OUT', date: '2025-08-01', quantity: 100, sourceGroupId: 'g' }),
          act({ type: 'SPLIT', date: '2025-08-03', amount: 2, accountId: splitIn }),
          act({
            type: 'TRANSFER_IN',
            date: '2025-08-05',
            quantity: 200,
            sourceGroupId: 'g',
            accountId: 'acc2',
          }),
          sell('2025-09-01', 200, 6, { accountId: 'acc2' }),
        ],
        annotations: [],
        assetDefaults: [],
      });
      expect(r.issues.some((i) => i.code === 'oversold')).toBe(false);
      const sale = r.years.find((y) => y.fy === 2026)!.disposals[0]!;
      expect(sale.units).toBe(200);
      expect(sale.costBase).toBeCloseTo(1000, 6);
    });
});

describe('quantity transferred in after a split (ATO, "Share splits and consolidations")', () => {
  const run = (arrived: number, ratio = 2, splits = ['acc1']) =>
    computeTax({
      activities: [
        buy('2025-07-01', 100, 10),
        act({ type: 'TRANSFER_OUT', date: '2025-08-01', quantity: 100, sourceGroupId: 'g' }),
        ...splits.map((accountId) =>
          act({ type: 'SPLIT', date: '2025-08-03', amount: ratio, accountId }),
        ),
        act({
          type: 'TRANSFER_IN',
          date: '2025-08-05',
          quantity: arrived,
          sourceGroupId: 'g',
          accountId: 'acc2',
        }),
      ],
      annotations: [],
      assetDefaults: [],
    });
  const units = (r: ReturnType<typeof run>) => r.parcels.reduce((t, p) => t + p.units, 0);
  const mismatched = (r: ReturnType<typeof run>) =>
    r.issues.some((i) => i.code === 'transfer_split_mismatch');

  for (const arrived of [150, 100, 20])
    it(`${arrived} doesn't fit a 2 for 1 split: units kept, and said`, () => {
      const r = run(arrived);
      expect(units(r)).toBe(100);
      expect(mismatched(r)).toBe(true);
      expect(r.parcels.find((p) => p.accountId === 'acc2')!.status).toBe('needs_review');
    });

  it('the split recorded in both accounts counts once', () => {
    const r = run(200, 2, ['acc1', 'acc2']);
    expect(units(r)).toBe(200);
    expect(mismatched(r)).toBe(false);
  });

  it('a consolidation rounded to whole units fits', () => {
    const r = run(33, 1 / 3);
    expect(units(r)).toBeCloseTo(33, 6);
    expect(mismatched(r)).toBe(false);
  });
});

describe('splits on the way and the quantity transferred in (ATO, "Share splits and consolidations")', () => {
  const run = (arrived: number | null, ratios: number[]) =>
    computeTax({
      activities: [
        buy('2025-07-01', 100, 10),
        act({ type: 'TRANSFER_OUT', date: '2025-08-01', quantity: 100, sourceGroupId: 'g' }),
        ...ratios.map((amount, n) => act({ type: 'SPLIT', date: `2025-08-0${n + 2}`, amount })),
        act({
          type: 'TRANSFER_IN',
          date: '2025-08-05',
          quantity: arrived,
          sourceGroupId: 'g',
          accountId: 'acc2',
        }),
      ],
      annotations: [],
      assetDefaults: [],
    });
  const units = (r: ReturnType<typeof run>) => r.parcels.reduce((t, p) => t + p.units, 0);
  const mismatched = (r: ReturnType<typeof run>) =>
    r.issues.some((i) => i.code === 'transfer_split_mismatch');

  it('a split undone by a consolidation leaves the same count: nothing to say', () => {
    const r = run(100, [2, 0.5]);
    expect(units(r)).toBe(100);
    expect(mismatched(r)).toBe(false);
  });

  for (const arrived of [0, null])
    it(`a quantity of ${arrived} is never taken as a rounded count`, () => {
      const r = run(arrived, [0.005]);
      expect(units(r)).toBe(100);
      expect(mismatched(r)).toBe(true);
    });
});

describe('an unchanged quantity and splits in both accounts (ATO, "Share splits and consolidations")', () => {
  for (const order of ['as recorded', 'reversed'])
    it(`different splits on one day each count, ${order}`, () => {
      const split = (date: string, amount: number, accountId: string) =>
        act({ type: 'SPLIT', date, amount, accountId });
      const splits = [
        split('2025-08-02', 2, 'acc1'),
        split('2025-08-03', 2, 'acc2'),
        split('2025-08-03', 0.5, 'acc1'),
      ];
      const r = computeTax({
        activities: [
          buy('2025-07-01', 100, 10),
          act({ type: 'TRANSFER_OUT', date: '2025-08-01', quantity: 100, sourceGroupId: 'g' }),
          ...(order === 'reversed' ? [...splits].reverse() : splits),
          act({
            type: 'TRANSFER_IN',
            date: '2025-08-05',
            quantity: 100,
            sourceGroupId: 'g',
            accountId: 'acc2',
          }),
        ],
        annotations: [],
        assetDefaults: [],
      });
      expect(r.issues.some((i) => i.code === 'transfer_split_mismatch')).toBe(true);
    });

  it('splits that cancel in one account do not hide another in the other', () => {
    const split = (date: string, amount: number, accountId: string) =>
      act({ type: 'SPLIT', date, amount, accountId });
    const r = computeTax({
      activities: [
        buy('2025-07-01', 100, 10),
        act({ type: 'TRANSFER_OUT', date: '2025-08-01', quantity: 100, sourceGroupId: 'g' }),
        split('2025-08-02', 2, 'acc1'),
        split('2025-08-03', 0.5, 'acc1'),
        split('2025-08-04', 2, 'acc2'),
        act({
          type: 'TRANSFER_IN',
          date: '2025-08-05',
          quantity: 100,
          sourceGroupId: 'g',
          accountId: 'acc2',
        }),
      ],
      annotations: [],
      assetDefaults: [],
    });
    expect(r.issues.some((i) => i.code === 'transfer_split_mismatch')).toBe(true);
  });
});

describe('splits spread across both accounts (ATO, "Share splits and consolidations")', () => {
  it('are not added together: the units are kept and said', () => {
    const r = computeTax({
      activities: [
        buy('2025-07-01', 100, 10),
        act({ type: 'TRANSFER_OUT', date: '2025-08-01', quantity: 100, sourceGroupId: 'g' }),
        act({ type: 'SPLIT', date: '2025-08-02', amount: 2, accountId: 'acc1' }),
        act({ type: 'SPLIT', date: '2025-08-03', amount: 3, accountId: 'acc2' }),
        act({
          type: 'TRANSFER_IN',
          date: '2025-08-05',
          quantity: 600,
          sourceGroupId: 'g',
          accountId: 'acc2',
        }),
      ],
      annotations: [],
      assetDefaults: [],
    });
    expect(r.parcels.reduce((t, p) => t + p.units, 0)).toBe(100);
    expect(r.issues.some((i) => i.code === 'transfer_split_mismatch')).toBe(true);
  });
});

describe('cancelling splits in different accounts (ATO, "Share splits and consolidations")', () => {
  it('don’t cancel each other out: each account’s record is read on its own', () => {
    const r = computeTax({
      activities: [
        buy('2025-07-01', 100, 10),
        act({ type: 'TRANSFER_OUT', date: '2025-08-01', quantity: 100, sourceGroupId: 'g' }),
        act({ type: 'SPLIT', date: '2025-08-02', amount: 2, accountId: 'acc1' }),
        act({ type: 'SPLIT', date: '2025-08-03', amount: 0.5, accountId: 'acc2' }),
        act({
          type: 'TRANSFER_IN',
          date: '2025-08-05',
          quantity: 100,
          sourceGroupId: 'g',
          accountId: 'acc2',
        }),
      ],
      annotations: [],
      assetDefaults: [],
    });
    expect(r.issues.some((i) => i.code === 'transfer_split_mismatch')).toBe(true);
  });
});

describe('rounding over two splits made on the way (ATO, "Share splits and consolidations")', () => {
  for (const order of ['in date order', 'out of order'])
    it(`goes to the later split, with the records ${order}`, () => {
      const split = (date: string, amount: number) => act({ type: 'SPLIT', date, amount });
      const splits = [split('2025-08-02', 2), split('2025-08-03', 1 / 3)];
      const r = computeTax({
        activities: [
          buy('2025-07-01', 100, 10),
          act({ type: 'TRANSFER_OUT', date: '2025-08-01', quantity: 100, sourceGroupId: 'g' }),
          ...(order === 'out of order' ? [...splits].reverse() : splits),
          act({
            type: 'TRANSFER_IN',
            date: '2025-08-05',
            quantity: 67,
            sourceGroupId: 'g',
            accountId: 'acc2',
          }),
        ],
        annotations: [],
        assetDefaults: [],
      });
      const arrived = r.parcels.find((p) => p.accountId === 'acc2')!;
      expect(arrived.units).toBeCloseTo(67, 6);
      expect(arrived.splits!.map((s) => s.date)).toEqual(['2025-08-02', '2025-08-03']);
      expect(arrived.splits![0]!.ratio).toBe(2);
    });
});
