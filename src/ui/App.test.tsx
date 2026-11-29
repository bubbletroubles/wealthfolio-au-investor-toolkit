// @vitest-environment jsdom
// Synthetic fixtures only (CLAUDE.md, "Data privacy").
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { act as activity } from '../engine/test-helpers';
import type { DataAdapter, PortfolioData } from '../sdk/adapter';
import { AnnotationStore, MemoryStore } from '../store/annotations';
import { DISCLAIMER_VERSION } from './bits';
import { App } from './App';

async function renderApp() {
  const store = new AnnotationStore(new MemoryStore());
  await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
  await store.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
  const portfolio: PortfolioData = {
    accounts: [{ id: 'acc1', name: 'Broker' } as PortfolioData['accounts'][number]],
    activities: [
      activity({ type: 'BUY', date: '2025-01-10', assetId: 'ETF', symbol: 'ETF', quantity: 10, unitPrice: 50, amount: 500, fee: 0 }),
      activity({ type: 'DIVIDEND', date: '2025-10-15', assetId: 'ETF', symbol: 'ETF', amount: 12 }),
    ],
    shapes: { activityTypes: [], subtypes: [], currencies: [], samples: [] } as unknown as PortfolioData['shapes'],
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

afterEach(cleanup);

describe('Statement editor navigation', () => {
  it('Cancel goes back to the Tax statements tab', async () => {
    await renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Enter statement' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Tax statements' }).getAttribute('aria-selected')).toBe('true');
  });

  it('a mistyped figure is marked in red (s 104-107B balance check fails)', async () => {
    await renderApp();
    const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    // Synthetic statement that adds up with 13Q = 21; typed as 12.
    type(/^13U/, '50');
    type(/^13C/, '70');
    type(/^13Q/, '12');
    type(/^18A/, '40');
    type(/^18H/, '70');
    type(/^20E/, '40');
    type(/^20O/, '4');
    type(/^Discounted capital gains/, '30');
    type(/^Capital gains – other method/, '10');
    type(/^AMIT CGT gross up amount/, '30');
    type(/^Non-assessable non-exempt amount/, '5');
    type(/Cash Distribution column/, '200');
    type(/Attribution column/, '235');
    type(/shortfall/, '10');
    type(/^Net Cash Distribution/, '200');
    expect(screen.getByLabelText(/^13Q/).getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText(/^18H/).getAttribute('aria-invalid')).toBeNull();
    expect(screen.getByText(/two digits were swapped/)).toBeTruthy();
  });

  it('Save goes back to the Tax statements tab', async () => {
    await renderApp();
    fireEvent.change(screen.getByLabelText(/13U/), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('button', { name: 'Open' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Tax statements' }).getAttribute('aria-selected')).toBe('true');
  });
});
