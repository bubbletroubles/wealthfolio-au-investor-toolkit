// Rendering the whole add-on for screen tests, with synthetic data (CLAUDE.md, "Data privacy").
// Importing this also adds the matchMedia shim and cleans up after each test.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach } from 'vitest';
import { act as activity } from '../../engine/test-helpers';
import type { DataAdapter, PortfolioData } from '../../sdk/adapter';
import { AnnotationStore, MemoryStore } from '../../store/annotations';
import { App } from '../App';
import { forgetRecentlyCreated } from './AmitDraftButton';
import { DISCLAIMER_VERSION } from './bits';

/** Render the app with one ETF and open the statement editor for it. */
export async function renderApp() {
  const store = new AnnotationStore(new MemoryStore());
  await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
  await store.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
  const portfolio: PortfolioData = {
    accounts: [{ id: 'acc1', name: 'Broker' } as PortfolioData['accounts'][number]],
    activities: [
      activity({
        type: 'BUY',
        date: '2025-01-10',
        assetId: 'ETF',
        symbol: 'ETF',
        quantity: 10,
        unitPrice: 50,
        amount: 500,
        fee: 0,
      }),
      activity({ type: 'DIVIDEND', date: '2025-10-15', assetId: 'ETF', symbol: 'ETF', amount: 12 }),
    ],
    drafts: [],
    shapes: {
      activityTypes: [],
      subtypes: [],
      currencies: [],
      samples: [],
    } as unknown as PortfolioData['shapes'],
    timeZone: 'Australia/Sydney',
    fyStart: '07-01',
  };
  const adapter = {
    store,
    load: async () => portfolio,
    onPortfolioUpdated: async () => () => undefined,
    saveFile: async () => undefined,
    log: () => undefined,
  } as unknown as DataAdapter;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <App adapter={adapter} />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('tab', { name: 'Tax statements' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Enter statement' }));
  await screen.findByText(/annual tax statement · year ended 30 June 2026/);
}

// jsdom has no matchMedia; the side sheet asks for it.
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

afterEach(() => {
  cleanup();
  forgetRecentlyCreated();
});

/** Render the app with given activities; returns the store and what was saved through the save dialog. */
export async function renderWith(
  activities: PortfolioData['activities'],
  setup: (store: AnnotationStore) => Promise<void> = async () => undefined,
  extra: Partial<DataAdapter> = {},
) {
  const store = new AnnotationStore(new MemoryStore());
  await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
  await setup(store);
  const saved: { content: string; fileName: string }[] = [];
  const portfolio: PortfolioData = {
    accounts: [{ id: 'acc1', name: 'Broker' } as PortfolioData['accounts'][number]],
    activities,
    drafts: [],
    shapes: {
      activityTypes: [],
      subtypes: [],
      currencies: [],
      samples: [],
    } as unknown as PortfolioData['shapes'],
    timeZone: 'Australia/Sydney',
    fyStart: '07-01',
  };
  const adapter = {
    store,
    load: async () => portfolio,
    onPortfolioUpdated: async () => () => undefined,
    saveFile: async (content: string, fileName: string) => {
      saved.push({ content, fileName });
      return true;
    },
    log: () => undefined,
    ...extra,
  } as unknown as DataAdapter;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <App adapter={adapter} />
    </QueryClientProvider>,
  );
  return { store, saved };
}
