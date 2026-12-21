// Synthetic fixtures only (CLAUDE.md, "Data privacy").
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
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

  it('is asked about when it isn’t plain that every unit is new, rather than worked out', () => {
    const august = paid('2025-08-20');
    const later = buy('2025-07-20', 100, 10);
    // Units from elsewhere, though some were bought new.
    const movedIn = act({ type: 'TRANSFER_IN', date: '2025-07-25', quantity: 100 });
    expect(asked([later, movedIn, august])).toEqual(['2025-08-20']);
    // Sold and bought again.
    const sold = act({ type: 'SELL', date: '2025-06-28', quantity: 100, unitPrice: 11 });
    expect(asked([held, sold, later, august])).toEqual(['2025-08-20']);
  });

  it('is asked about when a payment or cost base change shows units were held before', () => {
    const later = buy('2025-07-20', 100, 10);
    const change = act({
      type: 'ADJUSTMENT',
      subtype: 'RETURN_OF_CAPITAL',
      date: '2024-06-30',
      amount: 5,
    });
    for (const earlier of [paid('2024-02-20'), change])
      expect(asked([earlier, later, paid('2025-08-20')])).toEqual(['2025-08-20']);
  });

  it('paid in July on units bought too late for the June period is asked about, not only its statement', () => {
    const july = paid('2025-07-31');
    expect(asked([buy('2025-07-14', 100, 10), july])).toEqual(['2025-07-31']);
    expect(asked([buy('2025-07-05', 100, 10), july])).toEqual([]);
    const { issues } = computeTax({
      activities: [buy('2025-07-14', 100, 10), july],
      annotations: [],
      assetDefaults: [etf],
    });
    expect(issues.find((i) => i.code === CODE)!.message).toContain('it belongs to FY 2025/26');
  });

  it('counts a purchase before a sale on the same day', () => {
    const sold = act({ type: 'SELL', date: '2025-07-20', quantity: 20, unitPrice: 11 });
    expect(asked([sold, buy('2025-07-20', 100, 10), paid('2025-08-20')])).toEqual([]);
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
