// 30 June 2027 values for the CGT changes from 1 July 2027 (ITAA 1997 Subdiv 112-E,
// s 112-155). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { act, buy, sell } from './test-helpers';
import { transitionClose } from './transition';
import type { TransitionSnapshot } from './types';

const snapshot = (assetId: string): TransitionSnapshot => ({
  kind: 'transition_snapshot',
  assetId,
  valuePerUnitAud: 12.34,
  valuationSource: 'quote',
  priceDate: '2027-06-30',
  status: 'confirmed',
  updatedAt: '2027-07-01T00:00:00Z',
});

describe('holdings that need a 30 June 2027 value (s 112-155: market value just before 1 July 2027)', () => {
  it('a holding bought before and still held, or sold from 1 July 2027, needs one; one sold before does not', () => {
    const r = computeTax({
      activities: [
        buy('2025-01-10', 10, 10, { assetId: 'A', symbol: 'A' }),
        buy('2025-01-10', 10, 10, { assetId: 'B', symbol: 'B' }),
        sell('2027-08-01', 10, 12, { assetId: 'B', symbol: 'B' }),
        buy('2025-01-10', 10, 10, { assetId: 'C', symbol: 'C' }),
        sell('2027-03-01', 10, 12, { assetId: 'C', symbol: 'C' }),
        buy('2027-07-05', 10, 10, { assetId: 'D', symbol: 'D' }),
      ],
      annotations: [],
      assetDefaults: [],
      asOf: '2027-08-15',
    });
    expect(r.transition.map((h) => h.assetId)).toEqual(['A', 'B']);
    expect(
      r.issues.filter((i) => i.code === 'transition_value_missing').map((i) => i.assetId),
    ).toEqual(['A', 'B']);
  });

  it('no Needs data item before 1 July 2027, or once a value is saved', () => {
    const activities = [buy('2025-01-10', 10, 10, { assetId: 'A', symbol: 'A' })];
    const early = computeTax({
      activities,
      annotations: [],
      assetDefaults: [],
      asOf: '2027-06-30',
    });
    expect(early.issues.some((i) => i.code === 'transition_value_missing')).toBe(false);
    const saved = computeTax({
      activities,
      annotations: [snapshot('A')],
      assetDefaults: [],
      asOf: '2027-08-15',
    });
    expect(saved.issues.some((i) => i.code === 'transition_value_missing')).toBe(false);
    expect(saved.transition[0]!.snapshot?.valuePerUnitAud).toBe(12.34);
  });
});

describe('the 30 June 2027 close from Wealthfolio’s prices', () => {
  const q = (date: string, close: number, currency = 'AUD') => ({ date, close, currency });
  it('takes the close on 30 June 2027', () => {
    expect(
      transitionClose([q('2027-06-29', 10), q('2027-06-30', 11), q('2027-07-01', 12)]),
    ).toEqual({ date: '2027-06-30', close: 11 });
  });
  it('falls back to the last trading day before it', () => {
    expect(transitionClose([q('2027-06-25', 10), q('2027-07-01', 12)])).toEqual({
      date: '2027-06-25',
      close: 10,
    });
  });
  it('a close more than a week old, or in another currency, is not used', () => {
    expect(transitionClose([q('2027-06-20', 10)])).toBeNull();
    expect(transitionClose([q('2027-06-30', 10, 'USD')])).toBeNull();
  });
});

describe('the accounts that held a holding on 30 June 2027', () => {
  it('are those that held it that day, not where the units are now', () => {
    const r = computeTax({
      activities: [
        buy('2025-01-10', 10, 10, { assetId: 'A', symbol: 'A', accountId: 'acc1' }),
        act({
          type: 'TRANSFER_OUT',
          date: '2027-08-01',
          quantity: 10,
          assetId: 'A',
          symbol: 'A',
          accountId: 'acc1',
        }),
        act({
          type: 'TRANSFER_IN',
          date: '2027-08-01',
          quantity: 10,
          assetId: 'A',
          symbol: 'A',
          accountId: 'acc2',
        }),
      ],
      annotations: [],
      assetDefaults: [],
      asOf: '2027-09-01',
    });
    expect(r.transition.map((h) => h.accountIds)).toEqual([['acc1']]);
  });
});

describe('the 30 June 2027 close among quotes in more than one currency', () => {
  it('takes the newest AUD close, not the newest quote', () => {
    expect(
      transitionClose([
        { date: '2027-06-30', close: 101, currency: 'AUD' },
        { date: '2027-06-30', close: 70, currency: 'USD' },
        { date: '2027-06-29', close: 100, currency: 'AUD' },
      ]),
    ).toEqual({ date: '2027-06-30', close: 101 });
  });

  it('takes a close in AUD whatever the letter case of its code', () => {
    const quote = { date: '2027-06-30', close: 101, currency: 'aud' };
    expect(transitionClose([quote])).toEqual({ date: '2027-06-30', close: 101 });
  });
});

describe('units between the taxpayer’s accounts on 30 June 2027', () => {
  it('are still listed, under the account they arrive in', () => {
    const r = computeTax({
      activities: [
        buy('2025-01-10', 10, 10, { assetId: 'A', symbol: 'A', accountId: 'acc1' }),
        act({
          type: 'TRANSFER_OUT',
          date: '2027-06-29',
          quantity: 10,
          assetId: 'A',
          symbol: 'A',
          accountId: 'acc1',
        }),
        act({
          type: 'TRANSFER_IN',
          date: '2027-07-02',
          quantity: 10,
          assetId: 'A',
          symbol: 'A',
          accountId: 'acc2',
        }),
      ],
      annotations: [],
      assetDefaults: [],
      asOf: '2027-09-01',
    });
    expect(r.transition.map((h) => ({ assetId: h.assetId, accountIds: h.accountIds }))).toEqual([
      { assetId: 'A', accountIds: ['acc2'] },
    ]);
  });
});
