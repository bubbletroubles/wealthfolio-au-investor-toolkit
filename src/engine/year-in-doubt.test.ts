// Synthetic fixtures only (CLAUDE.md, "Data privacy").
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { act, amma, buy, divAnn, etf } from './test-helpers';
import type { Annotation, TaxActivity } from './types';

const CODE = 'trust_distribution_without_period_end';
const paid = (date: string, extra: Partial<TaxActivity> = {}) =>
  act({ type: 'DIVIDEND', date, amount: 10, ...extra });
const held = buy('2024-01-10', 100, 10);
const asked = (activities: TaxActivity[], annotations: Annotation[] = [], asOf = '2026-12-21') =>
  computeTax({ activities, annotations, assetDefaults: [etf], asOf })
    .issues.filter((i) => i.code === CODE)
    .map((i) => activities.find((a) => a.id === i.activityId)!.date);

describe('a trust distribution whose year is in doubt (ITAA 1936 s 97, ITAA 1997 s 276-80)', () => {
  it('is not asked about when its year’s statement will settle it, entered or not due yet', () => {
    expect(asked([held, paid('2025-10-15'), paid('2026-01-16'), paid('2026-04-16')])).toEqual([]);
    expect(asked([held, paid('2026-10-15')])).toEqual([]);
  });

  it('paid in August or September is asked about, when nothing else asks about the year before', () => {
    expect(asked([held, paid('2025-08-20')])).toEqual(['2025-08-20']);
    expect(asked([held, paid('2025-09-30')])).toEqual(['2025-09-30']);
    expect(asked([held, paid('2025-10-01')])).toEqual([]);
    // Also while its own year hasn't ended, when no statement is asked for at all.
    expect(asked([held, paid('2026-08-20')])).toEqual(['2026-08-20']);
  });

  it('is settled by its record date, as June-period ones are by early July', () => {
    const recorded = (paidOn: string, recordDate: string) =>
      asked([held, paid(paidOn, { id: 'p' })], [divAnn('p', { recordDate })]);
    expect(recorded('2025-07-31', '2025-07-20')).toEqual([]);
    expect(recorded('2025-08-13', '2025-07-15')).toEqual([]);
    expect(recorded('2025-08-27', '2025-06-30')).toEqual([]);
    // Without one, only a July payment has its year settled: it is put in the year before.
    expect(asked([held, paid('2025-07-31')])).toEqual([]);
    expect(asked([held, paid('2025-08-01')])).toEqual(['2025-08-01']);
  });

  it('is settled by the statement of the year before, or another payment waiting for one', () => {
    const june = paid('2025-07-16');
    const august = paid('2025-08-20');
    expect(asked([held, june, august])).toEqual([]);
    expect(asked([held, june, august], [amma([june], { fy: 2025 })])).toEqual([]);
  });

  it('is settled by its period end, in either year', () => {
    const august = paid('2025-08-20', { id: 'aug' });
    for (const [periodEnd, fy] of [
      ['2025-06-30', 2025],
      ['2025-07-31', 2026],
    ] as const) {
      const annotations = [divAnn('aug', { periodEnd })];
      expect(asked([held, august], annotations)).toEqual([]);
      const r = computeTax({ activities: [held, august], annotations, assetDefaults: [etf] });
      expect(r.years.flatMap((y) => y.income)[0]!.fy).toBe(fy);
    }
  });

  it('can’t be the year before’s when the units were first bought after it', () => {
    expect(asked([buy('2025-07-20', 100, 10), paid('2025-08-20')])).toEqual([]);
    expect(asked([buy('2025-06-30', 100, 10), paid('2025-08-20')])).toEqual(['2025-08-20']);
    // In time for a June-period record date, which can be up to 10 July.
    expect(asked([buy('2025-07-01', 100, 10), paid('2025-08-20')])).toEqual(['2025-08-20']);
    expect(asked([buy('2025-07-10', 100, 10), paid('2025-08-20')])).toEqual(['2025-08-20']);
    expect(asked([buy('2025-07-11', 100, 10), paid('2025-08-20')])).toEqual([]);
  });

  it('may be the year before’s when the units were held before Wealthfolio’s records of them', () => {
    const august = paid('2025-08-20');
    const movedIn = act({ type: 'TRANSFER_IN', date: '2025-07-20', quantity: 100 });
    expect(asked([movedIn, august])).toEqual(['2025-08-20']);
    expect(asked([august])).toEqual(['2025-08-20']);
    const reinvested = paid('2025-08-20', { subtype: 'DRIP', quantity: 1, unitPrice: 10 });
    expect(asked([reinvested])).toEqual(['2025-08-20']);
  });

  it('follows units moved between the user’s own accounts to when they were bought', () => {
    const other = { accountId: 'acc2' };
    const moved = (bought: string) => [
      buy(bought, 100, 10),
      act({ type: 'TRANSFER_OUT', date: '2025-07-30', quantity: 100 }),
      act({ type: 'TRANSFER_IN', date: '2025-07-30', quantity: 100, ...other }),
      paid('2025-08-20', other),
    ];
    expect(asked(moved('2025-07-20'))).toEqual([]);
    expect(asked(moved('2024-01-10'))).toEqual(['2025-08-20']);
  });

  it('checks each transfer from the same account up to its own day', () => {
    const [b, c] = [{ accountId: 'acc2' }, { accountId: 'acc3' }];
    const move = (date: string, from: object, to: object) => [
      act({ type: 'TRANSFER_OUT', date, quantity: 100, ...from }),
      act({ type: 'TRANSFER_IN', date, quantity: 100, ...to }),
    ];
    const activities = (cBought: string) => [
      buy(cBought, 100, 10, c),
      buy('2025-07-15', 100, 10),
      ...move('2025-07-20', {}, b),
      // Units from the third account reach the first only after its first transfer out.
      ...move('2025-07-25', c, {}),
      ...move('2025-07-30', {}, b),
      paid('2025-08-20', b),
    ];
    expect(asked(activities('2024-01-10'))).toEqual(['2025-08-20']);
    expect(asked(activities('2025-07-12'))).toEqual([]);
  });

  it('checks a transfer’s source only up to the day the units left it', () => {
    const [b, c] = [{ accountId: 'acc2' }, { accountId: 'acc3' }];
    const activities = (olderArrive: string) => [
      buy('2024-01-10', 40, 10, c),
      buy('2025-07-15', 100, 10),
      act({ type: 'TRANSFER_OUT', date: '2025-07-20', quantity: 100 }),
      act({ type: 'TRANSFER_IN', date: '2025-07-22', quantity: 100, ...b }),
      act({ type: 'TRANSFER_OUT', date: olderArrive, quantity: 40, ...c }),
      act({ type: 'TRANSFER_IN', date: olderArrive, quantity: 40 }),
      paid('2025-08-20', b),
    ];
    expect(asked(activities('2025-07-21'))).toEqual([]);
    expect(asked(activities('2025-07-19'))).toEqual(['2025-08-20']);
  });

  it('follows units moved to another account and back', () => {
    const b = { accountId: 'acc2' };
    const thereAndBack = (bought: string) => [
      buy(bought, 100, 10),
      act({ type: 'TRANSFER_OUT', date: '2025-07-20', quantity: 100 }),
      act({ type: 'TRANSFER_IN', date: '2025-07-20', quantity: 100, ...b }),
      act({ type: 'TRANSFER_OUT', date: '2025-07-25', quantity: 100, ...b }),
      act({ type: 'TRANSFER_IN', date: '2025-07-25', quantity: 100 }),
      paid('2025-08-20'),
    ];
    expect(asked(thereAndBack('2025-07-15'))).toEqual([]);
    expect(asked(thereAndBack('2024-01-10'))).toEqual(['2025-08-20']);
  });

  it('follows units from elsewhere to when their opening parcels were bought', () => {
    const movedIn = act({ type: 'TRANSFER_IN', date: '2025-08-01', quantity: 100, id: 'in' });
    const parcel = (acquired: string, units = 100): Annotation => ({
      kind: 'opening_parcel',
      activityId: 'in',
      parcelId: 'in:1',
      fingerprint: activityFingerprint(movedIn),
      status: 'confirmed',
      updatedAt: '',
      acquired,
      costBaseAud: 1000,
      units,
    });
    const activities = [movedIn, paid('2025-08-20')];
    expect(asked(activities, [parcel('2025-07-20')])).toEqual([]);
    expect(asked(activities, [parcel('2020-07-10')])).toEqual(['2025-08-20']);
    // Not all of the units are accounted for.
    expect(asked(activities, [parcel('2025-07-20', 40)])).toEqual(['2025-08-20']);
    // New units bought first don't make old ones moved in later new.
    expect(asked([buy('2025-07-15', 1, 10), ...activities])).toEqual(['2025-08-20']);
  });

  it('counts a purchase before a sale on the same day', () => {
    const sold = act({ type: 'SELL', date: '2025-07-20', quantity: 20, unitPrice: 11 });
    expect(asked([sold, buy('2025-07-20', 100, 10), paid('2025-08-20')])).toEqual([]);
  });

  it('counts units moved in before those sold or moved on the same day', () => {
    const [b, c] = [{ accountId: 'acc2' }, { accountId: 'acc3' }];
    const move = (from: object, to: object) => [
      act({ type: 'TRANSFER_OUT', date: '2025-07-20', quantity: 100, ...from }),
      act({ type: 'TRANSFER_IN', date: '2025-07-20', quantity: 100, ...to }),
    ];
    const sold = act({ type: 'SELL', date: '2025-07-20', quantity: 20, unitPrice: 11, ...b });
    for (const [bought, expected] of [
      ['2025-07-15', []],
      ['2024-01-10', ['2025-08-20']],
    ] as const) {
      const first = buy(bought, 100, 10);
      expect(asked([first, sold, ...move({}, b), paid('2025-08-20', b)])).toEqual(expected);
      expect(asked([first, ...move({}, b), ...move(b, c), paid('2025-08-20', c)])).toEqual(
        expected,
      );
    }
  });

  it('can’t be the year before’s when all units held then had been sold before its last record date', () => {
    const soldThenBought = (sold: string, units = 100) => [
      buy('2020-01-05', 100, 10),
      act({ type: 'SELL', date: sold, quantity: units, unitPrice: 11 }),
      buy('2025-07-15', 100, 10),
      paid('2025-08-20'),
    ];
    expect(asked(soldThenBought('2021-01-10'))).toEqual([]);
    // Some were kept.
    expect(asked(soldThenBought('2021-01-10', 60))).toEqual(['2025-08-20']);
    // So near 30 June that they may still have been on the register at the record date.
    expect(asked(soldThenBought('2025-06-28'))).toEqual(['2025-08-20']);
    expect(asked(soldThenBought('2025-07-02'))).toEqual(['2025-08-20']);
  });

  it('may be the year before’s when more was sold than recorded, so none left can’t be worked out', () => {
    const sell100 = (date: string) => act({ type: 'SELL', date, quantity: 100, unitPrice: 11 });
    const activities = [
      sell100('2020-01-10'),
      buy('2021-01-10', 200, 10),
      sell100('2022-01-10'),
      buy('2025-07-15', 100, 10),
      paid('2025-08-20'),
    ];
    expect(asked(activities)).toEqual(['2025-08-20']);
  });

  it('counts a split when working out whether all units were sold', () => {
    const activities = (sold: number) => [
      buy('2020-01-05', 100, 10),
      act({ type: 'SPLIT', date: '2020-06-01', amount: 2 }),
      act({ type: 'SELL', date: '2021-01-10', quantity: sold, unitPrice: 6 }),
      buy('2025-07-15', 100, 10),
      paid('2025-08-20'),
    ];
    expect(asked(activities(200))).toEqual([]);
    expect(asked(activities(100))).toEqual(['2025-08-20']);
  });

  it('may be the year before’s when a split has no usable ratio, so none left can’t be worked out', () => {
    for (const amount of [0, null]) {
      const activities = [
        buy('2020-01-05', 100, 10),
        act({ type: 'SPLIT', date: '2020-06-01', amount }),
        buy('2020-07-01', 50, 10),
        act({ type: 'SELL', date: '2021-01-10', quantity: 50, unitPrice: 11 }),
        buy('2025-07-15', 100, 10),
        paid('2025-08-20'),
      ];
      expect(asked(activities)).toEqual(['2025-08-20']);
    }
  });

  it('is its own account’s: another account’s statement doesn’t settle it', () => {
    const other = { accountId: 'acc2' };
    const activities = [
      held,
      paid('2025-07-16'),
      buy('2024-01-10', 5, 10, other),
      paid('2025-08-20', other),
    ];
    expect(asked(activities)).toEqual(['2025-08-20']);
  });

  it('isn’t settled by a payment moved here that is still on another account’s statement', () => {
    const other = { accountId: 'acc2' };
    const june = paid('2025-07-16', { id: 'june' });
    const activities = [
      buy('2024-01-10', 5, 10, other),
      { ...june, ...other },
      paid('2025-08-20', other),
    ];
    expect(asked(activities, [amma([june], { fy: 2025 })])).toEqual(['2025-08-20']);
  });

  it('leaves every distribution with an estimated year Estimated', () => {
    const r = computeTax({
      activities: [held, paid('2025-10-15')],
      annotations: [],
      assetDefaults: [etf],
    });
    expect(r.years.flatMap((y) => y.income)[0]).toMatchObject({ fy: 2026, fyStatus: 'estimated' });
  });
});
