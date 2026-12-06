// @vitest-environment jsdom
// Synthetic fixtures only (CLAUDE.md, "Data privacy").
// Needs data: input checks, opening parcels, and the related payments and foreign tax questions.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { act as activity, divAnn } from '../../engine/test-helpers';
import type { DataAdapter, PortfolioData } from '../../sdk/adapter';
import { AnnotationStore, MemoryStore } from '../../store/annotations';
import { DISCLAIMER_VERSION } from '../shared/bits';
import { App } from '../App';
import { renderApp, renderWith, openView } from '../shared/test-utils';

describe('input checks and saved details', () => {
  async function mountWith(
    setup: (store: AnnotationStore) => Promise<void>,
    activities: PortfolioData['activities'],
  ) {
    const store = new AnnotationStore(new MemoryStore());
    await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
    await setup(store);
    const adapter = {
      store,
      load: async () => ({
        accounts: [{ id: 'acc1', name: 'Broker' }],
        activities,
        drafts: [],
        shapes: { activityTypes: [], subtypes: [], currencies: [], samples: [] },
        timeZone: 'Australia/Sydney',
        fyStart: '07-01',
      }),
      onPortfolioUpdated: async () => () => undefined,
      saveFile: async () => true,
      log: () => undefined,
    } as unknown as DataAdapter;
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <App adapter={adapter} />
      </QueryClientProvider>,
    );
    return store;
  }

  it('the statement editor refuses garbled amounts instead of silently dropping them', async () => {
    await renderApp();
    fireEvent.change(screen.getByLabelText(/^13U/), { target: { value: '100..00' } });
    fireEvent.change(screen.getByLabelText(/^13C/), { target: { value: '50' } });
    expect(screen.getByLabelText(/^13U/).getAttribute('aria-invalid')).toBe('true');
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('the dividend editor refuses negative amounts', async () => {
    const div = activity({
      type: 'DIVIDEND',
      date: '2025-10-15',
      assetId: 'CO',
      symbol: 'CO',
      amount: 100,
    });
    await mountWith(
      async (s) => s.saveAssetDefaults({ assetId: 'CO', structure: 'ordinary_share' }),
      [div],
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.change(await screen.findByLabelText('Franked amount'), { target: { value: '-100' } });
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('re-saving dividend details keeps a TFN amount entered earlier', async () => {
    const div = activity({
      type: 'DIVIDEND',
      date: '2025-10-15',
      assetId: 'CO',
      symbol: 'CO',
      amount: 100,
    });
    const store = await mountWith(
      async (s) => {
        await s.saveAssetDefaults({ assetId: 'CO', structure: 'ordinary_share' });
        await s.save(
          { ...divAnn(div.id), fingerprint: 'x', frankedAud: 100, tfnWithheldAud: 47 },
          2026,
        );
      },
      [div],
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    await waitFor(async () => {
      const saved = (await store.loadAll()).find((a) => a.kind === 'dividend');
      expect(saved).toMatchObject({ tfnWithheldAud: 47 });
      expect((saved as { fingerprint: string }).fingerprint).not.toBe('x');
    });
  });

  it('a statement with both an excess and a shortfall says to correct the figures, not to approve a draft', async () => {
    const pay = activity({
      type: 'DIVIDEND',
      date: '2025-10-15',
      assetId: 'ETF',
      symbol: 'ETF',
      amount: 12,
    });
    await mountWith(
      async (s) => {
        await s.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
        await s.save(
          {
            kind: 'distribution',
            accountId: 'acc1',
            assetId: 'ETF',
            fy: 2026,
            status: 'confirmed',
            updatedAt: '',
            labels: { '13U': 12 },
            capitalGains: { discountedShownAs: 'grossed_up' },
            cash: {},
            amit: { excess: 3, shortfall: 5 },
            payments: [{ activityId: pay.id, fingerprint: 'x' }],
          },
          2026,
        );
      },
      [pay],
    );
    await openView('Tax statements');
    expect(await screen.findByText(/excess or shortfall, not both/)).toBeTruthy();
    expect(screen.queryByText(/approve it in Activities/)).toBeNull();
  });
});

describe('Opening parcels (design spec, "Onboarding existing holdings")', () => {
  it('a transfer in with no history is fixed from Needs data, and the parcel is saved against it', async () => {
    const transfer = activity({
      type: 'TRANSFER_IN',
      date: '2025-08-01',
      quantity: 100,
      id: 'tin',
    });
    const { store } = await renderWith([transfer]);
    await openView('Needs data');
    fireEvent.click(await screen.findByRole('button', { name: 'Add parcels' }));
    fireEvent.change(await screen.findByLabelText('Bought on'), {
      target: { value: '2020-05-04' },
    });
    fireEvent.change(screen.getByLabelText('Cost base (AUD)'), { target: { value: '1234.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => {
      const all = await store.loadAll();
      expect(all).toContainEqual(
        expect.objectContaining({
          kind: 'opening_parcel',
          activityId: 'tin',
          acquired: '2020-05-04',
          units: 100,
          costBaseAud: 1234.5,
          status: 'confirmed',
        }),
      );
    });
  });

  it('a date after the transfer cannot be saved', async () => {
    await renderWith([activity({ type: 'TRANSFER_IN', date: '2025-08-01', quantity: 100 })]);
    await openView('Needs data');
    fireEvent.click(await screen.findByRole('button', { name: 'Add parcels' }));
    fireEvent.change(await screen.findByLabelText('Bought on'), {
      target: { value: '2025-09-01' },
    });
    fireEvent.change(screen.getByLabelText('Cost base (AUD)'), { target: { value: '100' } });
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
  });
});

describe('the related payments question is asked where the franking credits are (s 207-145; design spec, "45-day holding period rule")', () => {
  it('Needs data asks it in place; answering it clears the item', async () => {
    const d = activity({ type: 'DIVIDEND', date: '2026-03-01', amount: 700, id: 'd1' });
    await renderWith([d], async (store) => {
      await store.saveAssetDefaults({ assetId: 'VAS', structure: 'ordinary_share' });
      await store.save(
        divAnn('d1', { frankedAud: 700, unfrankedAud: 0, frankingCreditAud: 300 }),
        2026,
      );
    });
    await openView('Needs data');
    expect(
      await screen.findByText('Years with no answer on related payments (franking credits)'),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'No related payments were made in FY 2025/26' }),
    );
    await waitFor(() =>
      expect(
        screen.queryByText('Years with no answer on related payments (franking credits)'),
      ).toBeNull(),
    );
  });

  it('the Summary asks it for a year with franking credits, and Settings no longer does', async () => {
    const d = activity({ type: 'DIVIDEND', date: '2026-03-01', amount: 700, id: 'd1' });
    await renderWith([d], async (store) => {
      await store.saveAssetDefaults({ assetId: 'VAS', structure: 'ordinary_share' });
      await store.save(
        divAnn('d1', { frankedAud: 700, unfrankedAud: 0, frankingCreditAud: 300 }),
        2026,
      );
    });
    expect(
      await screen.findByRole('checkbox', { name: 'No related payments were made in FY 2025/26' }),
    ).toBeTruthy();
    await openView('Settings');
    await screen.findByText('Taxpayers');
    expect(screen.queryByText('Related payments')).toBeNull();
  });
});

describe('the foreign tax claim over $1,000 is asked in Needs data and on the Summary (ITAA 1997 s 770-75(2); ATO question 20 Part H)', () => {
  const setup = async (store: AnnotationStore) => {
    await store.saveAssetDefaults({ assetId: 'VAS', structure: 'ordinary_share' });
    await store.save(
      divAnn('d1', { taxFieldMeans: 'foreign', frankedAud: 0, unfrankedAud: 10000 }),
      2026,
    );
  };
  const div = () =>
    activity({ type: 'DIVIDEND', date: '2026-03-01', amount: 8500, tax: 1500, id: 'd1' });

  it('claiming $1,000 in Needs data clears the item', async () => {
    await renderWith([div()], setup);
    await openView('Needs data');
    const title = 'Years with over $1,000 of foreign tax (offset limit to work out)';
    expect(await screen.findByText(title)).toBeTruthy();
    expect(screen.getByText(/is \$1,500\.00, over \$1,000/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Claim $1,000' }));
    await waitFor(() => expect(screen.queryByText(title)).toBeNull());
  });

  it('the Summary takes a worked-out limit and shows it as the claim', async () => {
    await renderWith([div()], setup);
    fireEvent.change(await screen.findByLabelText('Or my worked-out limit'), {
      target: { value: '1,234.50' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Use this limit' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Clear' })).toBeTruthy());
    expect(screen.getAllByText('$1,234.50').length).toBeGreaterThan(0);
  });
});
