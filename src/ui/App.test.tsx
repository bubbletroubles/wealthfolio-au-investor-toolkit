// @vitest-environment jsdom
// Synthetic fixtures only (CLAUDE.md, "Data privacy").
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { addTaxpayer, assignAccount, defaultSettings } from '../engine';
import { act as activity } from '../engine/test-helpers';
import type { DataAdapter, PortfolioData } from '../sdk/adapter';
import { AnnotationStore, MemoryStore } from '../store/annotations';
import { DISCLAIMER_TITLE, DISCLAIMER_VERSION, DisclaimerParagraphs } from './shared/bits';
import { App } from './App';
import { renderApp, renderWith } from './shared/test-utils';

describe('disclaimer banner (design spec, "Disclaimer placement"; CLAUDE.md, "Not tax advice")', () => {
  it('reads "Not tax or financial advice" and links to the full notice', async () => {
    await renderApp();
    expect(
      screen.getByText(
        /^Not tax or financial advice\. Check every figure against your statements and a registered tax agent before you lodge\./,
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Full notice' })).toBeTruthy();
  });

  it('Full notice opens the accepted notice word for word, with when it was accepted and its version', async () => {
    await renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Full notice' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(DISCLAIMER_TITLE);
    // The same text the first-run dialog shows (both render DisclaimerParagraphs).
    const { container } = render(<DisclaimerParagraphs />);
    expect(dialog.textContent).toContain(container.textContent!);
    // Accepted 2026-01-01T00:00:00Z in renderApp; shown in local time as "1 Jan 2026".
    const date = new Date('2026-01-01T00:00:00Z').toLocaleDateString('en-AU', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    expect(dialog.textContent).toContain(
      `You accepted this on ${date} (notice v${DISCLAIMER_VERSION}).`,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });
});

describe('Taxpayers and register filters (design spec, "Taxpayers and filters")', () => {
  async function renderTwoTaxpayers() {
    const store = new AnnotationStore(new MemoryStore());
    await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
    await store.saveAssetDefaults({ assetId: 'CO', structure: 'ordinary_share' });
    await store.saveAssetDefaults({ assetId: 'KID', structure: 'ordinary_share' });
    const base = defaultSettings(['acc1', 'acc2', 'acc3']);
    const { settings: withKid, id } = addTaxpayer(base, 'Kid');
    await store.saveSettings(
      assignAccount(
        assignAccount(withKid, 'acc2', id, '2026-12-02'),
        'acc3',
        'excluded',
        '2026-12-02',
      ),
    );
    const div = (accountId: string, assetId: string, amount: number) =>
      activity({
        type: 'DIVIDEND',
        date: '2025-10-15',
        accountId,
        assetId,
        symbol: assetId,
        amount,
      });
    const portfolio: PortfolioData = {
      accounts: ['acc1', 'acc2', 'acc3'].map(
        (id) => ({ id, name: `Account ${id}` }) as PortfolioData['accounts'][number],
      ),
      activities: [div('acc1', 'CO', 10), div('acc2', 'KID', 20), div('acc3', 'CO', 30)],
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
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <App adapter={adapter} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
  }

  it('shows one taxpayer at a time and leaves excluded accounts out', async () => {
    await renderTwoTaxpayers();
    expect((await screen.findAllByText('$10.00')).length).toBeGreaterThan(0);
    expect(screen.queryAllByText('$20.00')).toHaveLength(0); // Kid's
    expect(screen.queryAllByText('$30.00')).toHaveLength(0); // excluded account
    fireEvent.change(screen.getByLabelText('Taxpayer'), {
      target: { value: screen.getByRole('option', { name: 'Kid' }).getAttribute('value') },
    });
    expect((await screen.findAllByText('$20.00')).length).toBeGreaterThan(0);
    expect(screen.queryAllByText('$10.00')).toHaveLength(0);
  });
});

describe('Settings saves, statement payments and switching taxpayer', () => {
  async function mount(
    setup: (store: AnnotationStore) => Promise<void>,
    portfolio: Omit<PortfolioData, 'drafts' | 'shapes' | 'timeZone' | 'fyStart'>,
  ) {
    const store = new AnnotationStore(new MemoryStore());
    await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
    await setup(store);
    const full: PortfolioData = {
      ...portfolio,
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
      load: async () => full,
      onPortfolioUpdated: async () => () => undefined,
      saveFile: async () => undefined,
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
  const accounts = ['acc1', 'acc2'].map(
    (id) => ({ id, name: `Account ${id}` }) as PortfolioData['accounts'][number],
  );

  it('two quick Settings changes are both kept', async () => {
    let kid = '';
    const store = await mount(
      async (s) => {
        const added = addTaxpayer(defaultSettings(['acc1', 'acc2']), 'Kid');
        kid = added.id;
        await s.saveSettings(added.settings);
      },
      { accounts, activities: [] },
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Settings' }));
    fireEvent.change(await screen.findByLabelText('Taxpayer for Account acc1'), {
      target: { value: kid },
    });
    fireEvent.change(screen.getByLabelText('Taxpayer for Account acc2'), {
      target: { value: 'excluded' },
    });
    await waitFor(async () => {
      const saved = await store.loadSettings();
      expect(saved?.accounts.map((a) => [a.accountId, a.taxpayerId])).toEqual([
        ['acc1', kid],
        ['acc2', 'excluded'],
      ]);
    });
  });

  it('a statement keeps a linked payment whose estimated year moved, and lists no cash returns of capital', async () => {
    const far = activity({
      type: 'DIVIDEND',
      date: '2023-01-15',
      assetId: 'ETF',
      symbol: 'ETF',
      amount: 9,
    });
    const roc = activity({
      type: 'DIVIDEND',
      subtype: 'RETURN_OF_CAPITAL',
      date: '2025-10-15',
      assetId: 'ETF',
      symbol: 'ETF',
      amount: 4,
    });
    await mount(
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
            labels: { '13U': 9 },
            capitalGains: { discountedShownAs: 'grossed_up' },
            cash: {},
            amit: {},
            payments: [{ activityId: far.id, fingerprint: 'x' }],
          },
          2026,
        );
      },
      { accounts: [accounts[0]!], activities: [far, roc] },
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Tax statements' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Open' }))[0]!);
    const box = await screen.findByRole('checkbox', { name: /Paid 2023-01-15/ });
    expect(box.getAttribute('aria-checked')).toBe('true');
    expect(screen.queryAllByText(/Paid 2025-10-15/)).toHaveLength(0);
  });

  it('switching taxpayer drops a year the new taxpayer has no events in', async () => {
    let kid = '';
    await mount(
      async (s) => {
        await s.saveAssetDefaults({ assetId: 'CO', structure: 'ordinary_share' });
        const added = addTaxpayer(defaultSettings(['acc1', 'acc2']), 'Kid');
        kid = added.id;
        await s.saveSettings(assignAccount(added.settings, 'acc2', kid, '2026-12-02'));
      },
      {
        accounts,
        activities: [
          activity({
            type: 'DIVIDEND',
            date: '2024-10-15',
            accountId: 'acc1',
            assetId: 'CO',
            symbol: 'CO',
            amount: 11,
          }),
          activity({
            type: 'DIVIDEND',
            date: '2025-10-15',
            accountId: 'acc1',
            assetId: 'CO',
            symbol: 'CO',
            amount: 12,
          }),
          activity({
            type: 'DIVIDEND',
            date: '2025-10-15',
            accountId: 'acc2',
            assetId: 'CO',
            symbol: 'CO',
            amount: 13,
          }),
        ],
      },
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
    fireEvent.change(await screen.findByLabelText('Financial year'), { target: { value: '2025' } });
    expect((await screen.findAllByText('$11.00')).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText('Taxpayer'), { target: { value: kid } });
    expect((await screen.findAllByText('$13.00')).length).toBeGreaterThan(0);
  });
});

describe('toolbar: taxpayer, year, account, holding', () => {
  it('one toolbar above the tabs; All years where it makes sense; Reset filters restores the tab default', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
    await store.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
    const div = (date: string, amount: number) =>
      activity({ type: 'DIVIDEND', date, assetId: 'ETF', symbol: 'ETF', amount });
    const adapter = {
      store,
      load: async () => ({
        accounts: [{ id: 'acc1', name: 'Broker' }],
        activities: [div('2024-10-15', 11), div('2025-10-15', 12)],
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
    fireEvent.click(await screen.findByRole('tab', { name: 'Tax statements' }));
    // One toolbar: taxpayer, year, account and holding together, even with one of each.
    for (const name of ['Taxpayer', 'Financial year', 'Account', 'Holding'])
      expect(screen.getByLabelText(name)).toBeTruthy();
    expect(await screen.findAllByRole('button', { name: 'Enter statement' })).toHaveLength(1); // FY 2025/26 only
    fireEvent.change(screen.getByLabelText('Financial year'), { target: { value: 'all' } });
    expect(await screen.findAllByRole('button', { name: 'Enter statement' })).toHaveLength(2);
    // Reset filters goes back to the tab's default (the chosen year).
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    expect(await screen.findAllByRole('button', { name: 'Enter statement' })).toHaveLength(1);
    // Summary has no list filters and no All years.
    fireEvent.click(screen.getByRole('tab', { name: 'Summary' }));
    expect(screen.queryByLabelText('Account')).toBeNull();
    expect(screen.queryByRole('option', { name: 'All years' })).toBeNull();
    // Parcels: what is held now.
    fireEvent.click(screen.getByRole('tab', { name: 'Parcels' }));
    expect((screen.getByLabelText('Financial year') as HTMLSelectElement).disabled).toBe(true);
    // Needs data lists every year by default.
    fireEvent.click(screen.getByRole('tab', { name: /Needs data/ }));
    expect((screen.getByLabelText('Financial year') as HTMLSelectElement).value).toBe('all');
    // Settings covers the whole profile: no toolbar.
    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
    expect(screen.queryByRole('toolbar')).toBeNull();
  });
});

describe('Reports (design spec, "Reports and exports")', () => {
  it('saves the CGT schedule as CSV through the save dialog, with the disclaimer footer', async () => {
    const { saved } = await renderWith([
      activity({
        type: 'BUY',
        date: '2024-01-10',
        quantity: 10,
        unitPrice: 10,
        amount: 100,
        fee: 0,
      }),
      activity({
        type: 'SELL',
        date: '2025-03-01',
        quantity: 10,
        unitPrice: 20,
        amount: 200,
        fee: 0,
      }),
    ]);
    fireEvent.click(await screen.findByRole('tab', { name: 'Reports' }));
    fireEvent.click(await screen.findByRole('button', { name: 'CGT schedule' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.fileName).toBe('au-tax-me-fy2025-cgt-schedule.csv');
    expect(saved[0]!.content).toContain('Not tax or financial advice.');
    expect(await screen.findByText('Saved au-tax-me-fy2025-cgt-schedule.csv.')).toBeTruthy();
  });
});
