// @vitest-environment jsdom
// Synthetic fixtures only (CLAUDE.md, "Data privacy").
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { addTaxpayer, assignAccount, defaultSettings } from '../engine';
import { act as activity, divAnn } from '../engine/test-helpers';
import type { DataAdapter, PortfolioData } from '../sdk/adapter';
import { AnnotationStore, MemoryStore } from '../store/annotations';
import { DISCLAIMER_VERSION } from './bits';
import { forgetRecentlyCreated } from './AmitDraftButton';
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
    drafts: [],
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

// jsdom has no matchMedia; the side sheet asks for it.
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false }) as MediaQueryList;
}

afterEach(() => {
  cleanup();
  forgetRecentlyCreated();
});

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
    type(/^Capital gains - other method/, '10');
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

describe('Taxpayers and register filters (design spec, "Taxpayers and filters")', () => {
  async function renderTwoTaxpayers() {
    const store = new AnnotationStore(new MemoryStore());
    await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
    await store.saveAssetDefaults({ assetId: 'CO', structure: 'ordinary_share' });
    await store.saveAssetDefaults({ assetId: 'KID', structure: 'ordinary_share' });
    const base = defaultSettings(['acc1', 'acc2', 'acc3']);
    const { settings: withKid, id } = addTaxpayer(base, 'Kid');
    await store.saveSettings(assignAccount(assignAccount(withKid, 'acc2', id), 'acc3', 'excluded'));
    const div = (accountId: string, assetId: string, amount: number) =>
      activity({ type: 'DIVIDEND', date: '2025-10-15', accountId, assetId, symbol: assetId, amount });
    const portfolio: PortfolioData = {
      accounts: ['acc1', 'acc2', 'acc3'].map((id) => ({ id, name: `Account ${id}` }) as PortfolioData['accounts'][number]),
      activities: [div('acc1', 'CO', 10), div('acc2', 'KID', 20), div('acc3', 'CO', 30)],
      drafts: [],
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
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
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
    fireEvent.change(screen.getByLabelText('Taxpayer'), { target: { value: screen.getByRole('option', { name: 'Kid' }).getAttribute('value') } });
    expect((await screen.findAllByText('$20.00')).length).toBeGreaterThan(0);
    expect(screen.queryAllByText('$10.00')).toHaveLength(0);
  });
});

describe('AMIT cost base draft (design spec, "AMMA statements")', () => {
  async function addCostBaseChange(mode: 'draft' | 'posted') {
    const store = new AnnotationStore(new MemoryStore());
    await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
    await store.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
    const pay = activity({ type: 'DIVIDEND', date: '2025-10-15', assetId: 'ETF', symbol: 'ETF', amount: 12 });
    await store.save(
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
        amit: { shortfall: 5 },
        payments: [{ activityId: pay.id, fingerprint: 'x' }],
      },
      2026,
    );
    if (mode === 'posted') await store.saveSettings({ ...defaultSettings(['acc1']), coreActivityStatus: 'posted' });
    const created: unknown[][] = [];
    const portfolio: PortfolioData = {
      accounts: [{ id: 'acc1', name: 'Broker' } as PortfolioData['accounts'][number]],
      activities: [activity({ type: 'BUY', date: '2025-01-10', assetId: 'ETF', symbol: 'ETF', quantity: 10, unitPrice: 50, amount: 500, fee: 0 }), pay],
      drafts: [],
      shapes: { activityTypes: [], subtypes: [], currencies: [], samples: [] } as unknown as PortfolioData['shapes'],
      timeZone: 'Australia/Sydney',
      fyStart: '07-01',
    };
    const adapter = {
      store,
      load: async () => portfolio,
      onPortfolioUpdated: async () => () => undefined,
      saveFile: async () => undefined,
      createAmitDraft: async (...args: unknown[]) => void created.push(args),
      log: () => undefined,
    } as unknown as DataAdapter;
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <App adapter={adapter} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Tax statements' }));
    fireEvent.click(await screen.findByRole('button', { name: mode === 'posted' ? 'Add cost base change' : 'Draft cost base change' }));
    expect(created).toHaveLength(0); // nothing until confirmed
    fireEvent.click(await screen.findByRole('button', { name: mode === 'posted' ? 'Add' : 'Add draft' }));
    await screen.findByRole('tab', { name: 'Tax statements' });
    await new Promise((r) => setTimeout(r, 0));
    return created;
  }

  it('confirms, then creates one DRAFT adjustment for the shortfall', async () => {
    expect(await addCostBaseChange('draft')).toEqual([
      [expect.objectContaining({ subtype: 'NOTIONAL_DISTRIBUTION', amount: 5, date: '2026-06-30', accountId: 'acc1', assetId: 'ETF' }), 'draft'],
    ]);
  });

  it('the button is not offered again straight after creating the change, so it cannot be added twice', async () => {
    await addCostBaseChange('draft');
    // The mock adapter doesn't add the activity, so the figures still say it's needed.
    await screen.findByRole('tab', { name: 'Tax statements' });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('button', { name: 'Draft cost base change' })).toBeNull();
  });

  it('with Settings → Adding to Wealthfolio set to straight in, creates it posted', async () => {
    expect(await addCostBaseChange('posted')).toEqual([[expect.objectContaining({ subtype: 'NOTIONAL_DISTRIBUTION', amount: 5 }), 'posted']]);
  });
});

describe('Settings saves, statement payments and switching taxpayer', () => {
  async function mount(setup: (store: AnnotationStore) => Promise<void>, portfolio: Omit<PortfolioData, 'drafts' | 'shapes' | 'timeZone' | 'fyStart'>) {
    const store = new AnnotationStore(new MemoryStore());
    await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
    await setup(store);
    const full: PortfolioData = {
      ...portfolio,
      drafts: [],
      shapes: { activityTypes: [], subtypes: [], currencies: [], samples: [] } as unknown as PortfolioData['shapes'],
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
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <App adapter={adapter} />
      </QueryClientProvider>,
    );
    return store;
  }
  const accounts = ['acc1', 'acc2'].map((id) => ({ id, name: `Account ${id}` }) as PortfolioData['accounts'][number]);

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
    fireEvent.change(await screen.findByLabelText('Taxpayer for Account acc1'), { target: { value: kid } });
    fireEvent.change(screen.getByLabelText('Taxpayer for Account acc2'), { target: { value: 'excluded' } });
    await waitFor(async () => {
      const saved = await store.loadSettings();
      expect(saved?.accounts.map((a) => [a.accountId, a.taxpayerId])).toEqual([
        ['acc1', kid],
        ['acc2', 'excluded'],
      ]);
    });
  });

  it('keeps newer name edits through a save and shows restored names when idle', async () => {
    const store = await mount((s) => s.saveSettings(defaultSettings(['acc1'])), { accounts, activities: [] });
    const originalSave = store.saveSettings.bind(store);
    let finishFirst!: () => void;
    let finishSecond!: () => void;
    const first = new Promise<void>((resolve) => { finishFirst = resolve; });
    const second = new Promise<void>((resolve) => { finishSecond = resolve; });
    store.saveSettings = async (settings) => {
      await (settings.taxpayers[0]?.name === 'First' ? first : second);
      await originalSave(settings);
    };
    fireEvent.click(await screen.findByRole('tab', { name: 'Settings' }));
    const input = await screen.findByLabelText<HTMLInputElement>('Taxpayer name');
    fireEvent.change(input, { target: { value: 'First' } });
    fireEvent.blur(input);
    fireEvent.change(input, { target: { value: 'Second' } });
    finishFirst();
    await screen.findAllByRole('option', { name: 'First' });
    expect(input.value).toBe('Second');
    fireEvent.blur(input);
    expect(input.value).toBe('Second');
    finishSecond();
    await screen.findAllByRole('option', { name: 'Second' });
    await waitFor(() => expect(input.value).toBe('Second'));

    const backup = await store.exportBackup();
    const restored = defaultSettings(['acc1']);
    restored.taxpayers[0]!.name = 'Restored';
    backup.values['au:v1:settings'] = restored;
    fireEvent.change(document.querySelector('input[type=file]')!, {
      target: { files: [{ name: 'backup.json', text: async () => JSON.stringify(backup) }] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Replace with backup' }));
    await waitFor(() => expect(input.value).toBe('Restored'));
  });

  it('a statement keeps a linked payment whose estimated year moved, and lists no cash returns of capital', async () => {
    const far = activity({ type: 'DIVIDEND', date: '2023-01-15', assetId: 'ETF', symbol: 'ETF', amount: 9 });
    const roc = activity({ type: 'DIVIDEND', subtype: 'RETURN_OF_CAPITAL', date: '2025-10-15', assetId: 'ETF', symbol: 'ETF', amount: 4 });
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
        await s.saveSettings(assignAccount(added.settings, 'acc2', kid));
      },
      {
        accounts,
        activities: [
          activity({ type: 'DIVIDEND', date: '2024-10-15', accountId: 'acc1', assetId: 'CO', symbol: 'CO', amount: 11 }),
          activity({ type: 'DIVIDEND', date: '2025-10-15', accountId: 'acc1', assetId: 'CO', symbol: 'CO', amount: 12 }),
          activity({ type: 'DIVIDEND', date: '2025-10-15', accountId: 'acc2', assetId: 'CO', symbol: 'CO', amount: 13 }),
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

describe('backup export', () => {
  it('a cancelled save dialog does not count as a backup', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
    await store.saveSettings(defaultSettings(['acc1']));
    let asked = 0;
    const adapter = {
      store,
      load: async () => ({
        accounts: [{ id: 'acc1', name: 'Broker' }],
        activities: [],
        drafts: [],
        shapes: { activityTypes: [], subtypes: [], currencies: [], samples: [] },
        timeZone: 'Australia/Sydney',
        fyStart: '07-01',
      }),
      onPortfolioUpdated: async () => () => undefined,
      saveFile: async () => {
        asked += 1;
        return false;
      },
      log: () => undefined,
    } as unknown as DataAdapter;
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <App adapter={adapter} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Settings' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Export backup' }));
    await waitFor(() => expect(asked).toBe(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(await store.loadLastBackup()).toBeUndefined();
  });
});

describe('toolbar: taxpayer, year, account, holding', () => {
  it('one toolbar above the tabs; All years where it makes sense; Reset filters restores the tab default', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
    await store.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
    const div = (date: string, amount: number) => activity({ type: 'DIVIDEND', date, assetId: 'ETF', symbol: 'ETF', amount });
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
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <App adapter={adapter} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Tax statements' }));
    // One toolbar: taxpayer, year, account and holding together, even with one of each.
    for (const name of ['Taxpayer', 'Financial year', 'Account', 'Holding']) expect(screen.getByLabelText(name)).toBeTruthy();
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

describe('input checks and saved details', () => {
  async function mountWith(setup: (store: AnnotationStore) => Promise<void>, activities: PortfolioData['activities']) {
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
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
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
    const div = activity({ type: 'DIVIDEND', date: '2025-10-15', assetId: 'CO', symbol: 'CO', amount: 100 });
    await mountWith(async (s) => s.saveAssetDefaults({ assetId: 'CO', structure: 'ordinary_share' }), [div]);
    fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.change(await screen.findByLabelText('Franked amount'), { target: { value: '-100' } });
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('re-saving dividend details keeps a TFN amount entered earlier', async () => {
    const div = activity({ type: 'DIVIDEND', date: '2025-10-15', assetId: 'CO', symbol: 'CO', amount: 100 });
    const store = await mountWith(async (s) => {
      await s.saveAssetDefaults({ assetId: 'CO', structure: 'ordinary_share' });
      await s.save({ ...divAnn(div.id), fingerprint: 'x', frankedAud: 100, tfnWithheldAud: 47 }, 2026);
    }, [div]);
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
    const pay = activity({ type: 'DIVIDEND', date: '2025-10-15', assetId: 'ETF', symbol: 'ETF', amount: 12 });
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
    fireEvent.click(await screen.findByRole('tab', { name: 'Tax statements' }));
    expect(await screen.findByText(/excess or shortfall, not both/)).toBeTruthy();
    expect(screen.queryByText(/approve it in Activities/)).toBeNull();
  });
});

describe('adding a taxpayer', () => {
  it('a failed save keeps the current taxpayer selected', async () => {
    class FailingStore extends AnnotationStore {
      fail = false;
      override async saveSettings(s: Parameters<AnnotationStore['saveSettings']>[0]) {
        if (this.fail) throw new Error('disk full');
        return super.saveSettings(s);
      }
    }
    const store = new FailingStore(new MemoryStore());
    await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
    await store.saveSettings(defaultSettings(['acc1']));
    store.fail = true;
    const adapter = {
      store,
      load: async () => ({
        accounts: [{ id: 'acc1', name: 'Broker' }],
        activities: [],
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
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <App adapter={adapter} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Settings' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add taxpayer' }));
    expect(await screen.findByText(/Could not save: disk full/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Summary' }));
    expect((screen.getByLabelText('Taxpayer') as HTMLSelectElement).value).toBe('default');
  });
});
