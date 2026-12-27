// Stands in for Wealthfolio: starts the packaged add-on with made-up transactions (CLAUDE.md, "Data
// privacy") and shows its page. Anything the add-on asks for that isn't here throws, so a new use of
// the SDK has to be added.
import { QueryClient } from '@tanstack/react-query';
import type { AddonContext } from '@wealthfolio/addon-sdk';
import enable from 'built-addon';
import i18next from 'i18next';
import type { ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { initReactI18next } from 'react-i18next';
import manifest from '../manifest.json';
import {
  addTaxpayer,
  confirmAccounts,
  defaultSettings,
  type DistributionAnnotation,
} from '../src/engine';
import { annotationKey, KEYS } from '../src/store/annotations';
import './host.css';

/** A transaction as Wealthfolio's SDK gives it: amounts as text, dates as ISO strings. */
const activity = (
  id: string,
  activityType: string,
  symbol: string,
  day: string,
  x: { quantity?: string; unitPrice?: string; amount: string },
) => ({
  id,
  activityType,
  status: 'POSTED',
  date: `${day}T00:00:00.000Z`,
  quantity: null,
  unitPrice: null,
  fee: '0',
  currency: 'AUD',
  needsReview: false,
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
  assetId: symbol,
  assetSymbol: symbol,
  accountId: 'acc1',
  accountName: 'Broker',
  accountCurrency: 'AUD',
  ...x,
});

const activities = [
  activity('buy1', 'BUY', 'CO', '2024-08-01', { quantity: '100', unitPrice: '10', amount: '1000' }),
  activity('sell1', 'SELL', 'CO', '2025-09-10', {
    quantity: '40',
    unitPrice: '15',
    amount: '600',
  }),
  activity('div1', 'DIVIDEND', 'CO', '2025-10-15', { amount: '70' }),
  activity('buy2', 'BUY', 'ETF', '2024-08-01', { quantity: '10', unitPrice: '50', amount: '500' }),
  activity('div2', 'DIVIDEND', 'ETF', '2025-10-16', { amount: '12' }),
];

// CO's dividend partly reinvested (`?reinvested`): two transactions that are one dividend.
if (new URLSearchParams(location.search).has('reinvested'))
  activities.push({
    ...activity('drip1', 'DIVIDEND', 'CO', '2025-10-15', { amount: '65.10' }),
    subtype: 'DRIP',
  } as (typeof activities)[number]);

// CO also returned capital (`?returned`): its record date is still to be entered.
if (new URLSearchParams(location.search).has('returned'))
  activities.push({
    ...activity('roc1', 'DIVIDEND', 'CO', '2025-11-11', { amount: '2.82' }),
    subtype: 'RETURN_OF_CAPITAL',
  } as (typeof activities)[number]);

// A second trust (`?trusts=2`), with longer contents and a year whose statement isn't due.
const trusts = Number(new URLSearchParams(location.search).get('trusts') ?? 1);
if (trusts === 2)
  activities.push(
    activity('buy3', 'BUY', 'FUND', '2024-08-01', {
      quantity: '9000',
      unitPrice: '10',
      amount: '90000',
    }),
    activity('div3', 'DIVIDEND', 'FUND', '2025-10-16', { amount: '12345.67' }),
    activity('div4', 'DIVIDEND', 'FUND', '2026-10-16', { amount: '23456.78' }),
  );

// Many holdings with large amounts (`?many`), for every column of the reports.
const many = new URLSearchParams(location.search).has('many');
const MANY = Array.from({ length: 16 }, (_, i) => `H${String(i + 1).padStart(2, '0')}`);
if (many)
  MANY.forEach((s, i) => {
    const units = 20_000 + i * 1111;
    activities.push(
      activity(`${s}-buy`, 'BUY', s, '2023-08-01', {
        quantity: String(units),
        unitPrice: '10',
        amount: String(units * 10),
      }),
      activity(`${s}-sell`, 'SELL', s, '2025-09-10', {
        quantity: '5000',
        unitPrice: i % 3 ? '27.35' : '7.35',
        amount: String(5000 * (i % 3 ? 27.35 : 7.35)),
      }),
      activity(`${s}-div`, 'DIVIDEND', s, '2025-10-15', { amount: '18765.43' }),
      {
        ...activity(`${s}-roc`, 'DIVIDEND', s, '2025-11-11', { amount: '1234.56' }),
        subtype: 'RETURN_OF_CAPITAL',
      } as (typeof activities)[number],
    );
  });

// A sale with many parcels to choose from (`?parcels`).
if (new URLSearchParams(location.search).has('parcels'))
  for (let i = 1; i <= 30; i++)
    activities.push(
      activity(`lot${i}`, 'BUY', 'CO', `2024-09-${String(i).padStart(2, '0')}`, {
        quantity: '10',
        unitPrice: '10',
        amount: '100',
      }),
    );

// A second taxpayer (`?taxpayers`), so there is one to choose in the toolbar.
const settings = new URLSearchParams(location.search).has('taxpayers')
  ? addTaxpayer(defaultSettings(['acc1']), 'Kid').settings
  : defaultSettings(['acc1']);

// Many accounts (`?accounts`), the first of them the one sold from.
const accounts = [
  { id: 'acc1', name: 'Broker', currency: 'AUD' },
  ...(new URLSearchParams(location.search).has('accounts')
    ? Array.from({ length: 14 }, (_, i) => ({
        id: `more${i + 1}`,
        name: `Another account ${i + 1}`,
        currency: 'AUD',
      }))
    : []),
];

/**
 * Settings and holding types, saved already so the add-on opens as it does after its first run and
 * has figures to show. The notice is still to be accepted.
 */
const saved = new Map<string, string>([
  [
    'au:v1:settings',
    JSON.stringify(
      confirmAccounts(
        settings,
        accounts.map((a) => a.id),
      ),
    ),
  ],
  [
    'au:v1:assetdefaults',
    JSON.stringify({
      CO: { assetId: 'CO', structure: 'ordinary_share' },
      ETF: { assetId: 'ETF', structure: 'etf_amit' },
      FUND: { assetId: 'FUND', structure: 'etf_amit' },
      ...Object.fromEntries(
        MANY.map((assetId) => [assetId, { assetId, structure: 'ordinary_share' }]),
      ),
    }),
  ],
]);

// The second trust's statement for 2025-26, with a cost base change not yet in Wealthfolio.
if (trusts === 2) {
  const statement: DistributionAnnotation = {
    kind: 'distribution',
    accountId: 'acc1',
    assetId: 'FUND',
    fy: 2026,
    status: 'confirmed',
    updatedAt: '2026-08-01T00:00:00Z',
    labels: { '13U': 12000 },
    capitalGains: { discountedShownAs: 'grossed_up' },
    cash: { net: 12345.67 },
    amit: { excess: 345.67 },
    payments: [],
  };
  saved.set(KEYS.shard(2026), JSON.stringify({ [annotationKey(statement)]: statement }));
  saved.set(KEYS.index, JSON.stringify({ shards: [{ key: KEYS.shard(2026), fy: 2026 }] }));
}

/** An object whose missing members throw when read, naming what was asked for. */
const strict = <T extends object>(name: string, target: T): T =>
  new Proxy(target, {
    get(t, key, receiver) {
      if (typeof key === 'string' && !(key in t))
        throw new Error(`The test page has no ${name}.${key}: add it to e2e/host.tsx`);
      return Reflect.get(t, key, receiver);
    },
  });

const routes = new Map<string, ComponentType>();
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

const api = strict('api', {
  accounts: strict('accounts', {
    getAll: async () => accounts,
  }),
  activities: strict('activities', { getAll: async () => activities }),
  settings: strict('settings', { get: async () => ({ timezone: 'Australia/Sydney' }) }),
  exchangeRates: strict('exchangeRates', { getAll: async () => [] }),
  quotes: strict('quotes', {
    getHistory: async (assetId: string) =>
      ['2025-06-30', '2025-12-31', '2026-06-30', '2026-12-18'].map((day, i) => ({
        id: `${assetId}-${day}`,
        assetId,
        timestamp: `${day}T00:00:00.000Z`,
        close: 12 + i,
        currency: 'AUD',
        dataSource: 'MANUAL',
      })),
  }),
  storage: strict('storage', {
    get: async (key: string) => saved.get(key) ?? null,
    set: async (key: string, value: string) => void saved.set(key, value),
    delete: async (key: string) => void saved.delete(key),
  }),
  events: strict('events', {
    portfolio: strict('portfolio', { onUpdateComplete: async () => () => undefined }),
  }),
  query: strict('query', { getClient: () => queryClient }),
  logger: strict('logger', { info: () => undefined }),
});

const ctx = strict('context', {
  api,
  router: strict('router', {
    add: (r: { id: string; component: ComponentType }) => void routes.set(r.id, r.component),
  }),
  onDisable: () => undefined,
});

void i18next.use(initReactI18next).init({ lng: 'en', resources: {}, initAsync: false });

enable(ctx as unknown as AddonContext);

// Found through the manifest's sidebar link, as Wealthfolio does, so an ID that differs there shows
// nothing.
const Page = routes.get(manifest.contributes.links.sidebar[0]!.route);
if (!Page) throw new Error('The add-on registered no page for its sidebar link in manifest.json');
// As in Wealthfolio (`?framed`): the page scrolls in a box of its own, inside one that hides what
// doesn't fit and has no scrollbar, so nothing may ever scroll that one.
const framed = new URLSearchParams(location.search).has('framed');
createRoot(document.getElementById('root')!).render(
  framed ? (
    <div id="frame" style={{ height: '100vh', overflow: 'hidden' }}>
      <div data-page-scroll-container style={{ height: '100vh', overflow: 'hidden auto' }}>
        <Page />
      </div>
      <div style={{ height: 300 }} />
    </div>
  ) : (
    <Page />
  ),
);
