// Loading exchange rates and prices from Wealthfolio. Synthetic fixtures only.
import type { AddonContext } from '@wealthfolio/addon-sdk';
import { describe, expect, it } from 'vitest';
import { DataAdapter } from './adapter';

const trade = (currency: string) => ({
  id: `t-${currency}`,
  accountId: 'acc1',
  assetId: 'X',
  assetSymbol: 'X',
  activityType: 'BUY',
  status: 'POSTED',
  date: '2024-01-10T00:00:00Z',
  quantity: '10',
  unitPrice: '100',
  currency,
});

/** A stored rate: when it is stamped, the rate, and where it came from. */
type StoredRate = [string, number, string?];

const HISTORY: Record<string, StoredRate[]> = {
  usd: [['2024-01-10T00:00:00Z', 1.5]],
  jpy: [['2024-01-10T00:00:00Z', 100]],
};

function setup(currencies: string[], getAll: () => Promise<unknown[]>, history = HISTORY) {
  const asked: string[] = [];
  const ctx = {
    api: {
      accounts: { getAll: async () => [{ id: 'acc1', name: 'Broker', currency: 'AUD' }] },
      activities: { getAll: async () => currencies.map(trade) },
      settings: { get: async () => ({ timezone: 'Australia/Sydney' }) },
      exchangeRates: { getAll },
      quotes: {
        getHistory: async (id: string) => {
          asked.push(id);
          return (history[id] ?? []).map(([timestamp, close, dataSource = 'YAHOO']) => ({
            timestamp,
            close,
            dataSource,
          }));
        },
      },
      storage: {},
    },
  } as unknown as AddonContext;
  return { adapter: new DataAdapter(ctx), asked };
}

const PAIRS = [
  { id: 'usd', fromCurrency: 'USD', toCurrency: 'AUD' },
  { id: 'jpy', fromCurrency: 'AUD', toCurrency: 'JPY' },
  { id: 'other', fromCurrency: 'EUR', toCurrency: 'USD' },
];

describe('exchange rates for foreign currency trades (design spec, "Foreign currency")', () => {
  it('reads the rate history of each currency traded, turning round rates quoted from AUD', async () => {
    const { adapter, asked } = setup(['AUD', 'USD', 'JPY', 'EUR'], async () => PAIRS);
    const { fx } = await adapter.load();
    expect(asked.sort()).toEqual(['jpy', 'usd']);
    expect(fx?.accountCurrency).toEqual({ acc1: 'AUD' });
    expect(fx?.rates).toEqual({
      USD: [{ date: '2024-01-10', rate: 1.5 }],
      JPY: [{ date: '2024-01-10', rate: 0.01 }],
    });
  });

  it('uses both pairs when there are two, the direct one first', async () => {
    const pairs = [
      { id: 'usd', fromCurrency: 'USD', toCurrency: 'AUD' },
      { id: 'inverse', fromCurrency: 'AUD', toCurrency: 'USD' },
    ];
    const inverse: [string, number][] = [
      ['2024-01-10T00:00:00Z', 0.5],
      ['2024-01-11T00:00:00Z', 0.5],
    ];
    const rates = async (usd: [string, number][]) =>
      (await setup(['USD'], async () => pairs, { usd, inverse }).adapter.load()).fx?.rates.USD;
    expect(await rates([['2024-01-10T00:00:00Z', 1.5]])).toEqual([
      { date: '2024-01-10', rate: 1.5 },
      { date: '2024-01-11', rate: 2 },
    ]);
    expect(await rates([])).toHaveLength(2);
  });

  it('a summer rate stamped 23:00 UTC is for the next day, so it is never used a day early', async () => {
    const { adapter } = setup(['USD'], async () => PAIRS, { usd: [['2024-06-04T23:00:00Z', 1.5]] });
    expect((await adapter.load()).fx?.rates.USD).toEqual([{ date: '2024-06-05', rate: 1.5 }]);
  });

  it('a rate the user entered is used over the downloaded one for that day, else the later one', async () => {
    const rates = async (usd: StoredRate[]) =>
      (await setup(['USD'], async () => PAIRS, { usd }).adapter.load()).fx?.rates.USD;
    // Newest first, as Wealthfolio returns them; both are for 5 June in London.
    const entered: StoredRate = ['2024-06-05T00:00:00Z', 1.55, 'MANUAL'];
    const downloaded: StoredRate = ['2024-06-04T23:00:00Z', 1.5];
    expect(await rates([entered, downloaded])).toEqual([{ date: '2024-06-05', rate: 1.55 }]);
    expect(await rates([['2024-06-05T16:00:00Z', 1.6], entered])).toEqual([
      { date: '2024-06-05', rate: 1.55 },
    ]);
    expect(await rates([['2024-06-05T16:00:00Z', 1.6], downloaded])).toEqual([
      { date: '2024-06-05', rate: 1.6 },
    ]);
  });

  it('asks for nothing when every trade is in AUD', async () => {
    let calls = 0;
    const { adapter } = setup(['AUD'], async () => (calls++, PAIRS));
    expect((await adapter.load()).fx?.rates).toEqual({});
    expect(calls).toBe(0);
  });

  it('still loads the activities when the rates cannot be read', async () => {
    const { adapter } = setup(['USD'], async () => {
      throw new Error('not permitted');
    });
    const data = await adapter.load();
    expect(data.activities).toHaveLength(1);
    expect(data.fx?.rates).toEqual({});
  });
});

describe('price history', () => {
  it('says which prices the user added, so a $0 of theirs can mean worthless', async () => {
    const { adapter } = setup([], async () => [], {
      VAS: [
        ['2025-09-19T00:00:00Z', 0.5],
        ['2026-06-01T00:00:00Z', 0, 'MANUAL'],
      ],
    });
    expect((await adapter.quoteHistory('VAS')).map((q) => q.manual)).toEqual([false, true]);
  });
});

describe('the comment on a cost base entry (design spec, "Entries no statement matches")', () => {
  it('says who added it, carries a reference, and returns the new entry’s ID', async () => {
    const sent: { comment: string }[] = [];
    const adapter = new DataAdapter({
      api: {
        activities: {
          create: async (a: { comment: string }) => {
            sent.push(a);
            return { id: 'new-id' };
          },
        },
        storage: {},
      },
    } as unknown as AddonContext);
    const made = await adapter.createAmitDraft({
      accountId: 'acc1',
      assetId: 'VAS',
      subtype: 'RETURN_OF_CAPITAL',
      side: 'excess',
      amount: 10,
      date: '2026-06-30',
      currency: 'AUD',
      fyText: 'FY 2025/26',
    });
    expect(made.id).toBe('new-id');
    expect(made.ref).toMatch(/^AUIT-[0-9A-Z]{6}$/);
    expect(sent[0]!.comment).toBe(
      `FY 2025/26 AMIT excess. Added by AU Investor Toolkit, ref ${made.ref}. Keep this text; notes can go before or after.`,
    );
  });
});
