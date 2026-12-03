// @vitest-environment jsdom
// Synthetic fixtures only (CLAUDE.md, "Data privacy").
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { activityFingerprint, addTaxpayer, assignAccount, defaultSettings } from '../engine';
import { act as activity, divAnn } from '../engine/test-helpers';
import type { DataAdapter, PortfolioData } from '../sdk/adapter';
import { AnnotationStore, MemoryStore } from '../store/annotations';
import { DISCLAIMER_TITLE, DISCLAIMER_VERSION, DisclaimerParagraphs } from './bits';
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

describe('disclaimer banner (design spec, "Disclaimer placement"; CLAUDE.md, "Not tax advice")', () => {
  it('reads "Not tax or financial advice" and links to the full notice', async () => {
    await renderApp();
    expect(screen.getByText(/^Not tax or financial advice\. Check every figure against your statements and a registered tax agent before you lodge\./)).toBeTruthy();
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
    const date = new Date('2026-01-01T00:00:00Z').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
    expect(dialog.textContent).toContain(`You accepted this on ${date} (notice v${DISCLAIMER_VERSION}).`);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });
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

  it('a 20F left out is marked in red when the AMIT balance is off by it (ITAA 1997 s 220-25, s 104-107B)', async () => {
    await renderApp();
    const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    // Synthetic statement whose 20E (25) includes a 20F of 5; 20F left blank.
    type(/^13U/, '100');
    type(/^13C/, '300');
    type(/^13Q/, '90');
    type(/^18A/, '20');
    type(/^18H/, '40');
    type(/^20E/, '25');
    type(/^20O/, '3');
    type(/^Discounted capital gains/, '20');
    type(/^AMIT CGT gross up amount/, '20');
    type(/Cash Distribution column/, '330');
    type(/Attribution column/, '465');
    type(/shortfall/, '37');
    expect(screen.getByText(/Attribution total = /).textContent).toMatch(/^✓/);
    expect(screen.getByLabelText(/^20F/).getAttribute('aria-invalid')).toBe('true');
    type(/^20F/, '5');
    expect(screen.getByLabelText(/^20F/).getAttribute('aria-invalid')).toBeNull();
  });

  it('checks that could not run are listed, and the heading says only those checked add up', async () => {
    await renderApp();
    const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    // Synthetic statement matching the one 12.00 payment: 13U 10 + 20E 5 - 13Q 3 - cash 12 = 0.
    type(/^13U/, '10');
    type(/^13Q/, '3');
    type(/^20E/, '5');
    type(/Cash Distribution column/, '12');
    type(/shortfall/, '0');
    type(/^Net Cash Distribution/, '12');
    expect(screen.getByText('✓ The figures that could be checked add up')).toBeTruthy();
    expect(screen.getByText('Not checked')).toBeTruthy();
    expect(screen.getByText(/Attribution total: enter the attribution total if the statement shows one/)).toBeTruthy();
    type(/Attribution column/, '15');
    expect(screen.getByText('✓ The figures add up')).toBeTruthy();
    expect(screen.queryByText('Not checked')).toBeNull();
  });

  it('a blank field a skipped check needs turns amber only once a field below it is filled', async () => {
    await renderApp();
    const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    const amber = (label: RegExp) => screen.getByLabelText(label).className.includes('border-warning');
    type(/^13U/, '10');
    type(/^13Q/, '3');
    type(/^20E/, '5');
    // Gross cash not reached yet: the net cash and AMIT checks are skipped, but nothing is amber.
    expect(amber(/Cash Distribution column/)).toBe(false);
    type(/Attribution column/, '15');
    expect(amber(/Cash Distribution column/)).toBe(true);
    expect(amber(/Attribution column/)).toBe(false);
    // Excess and shortfall are a pair: one blank is fine once the other has a value (0 counts).
    expect(amber(/excess/)).toBe(false);
    type(/^Net Cash Distribution/, '12');
    expect(amber(/excess/)).toBe(true);
    expect(amber(/shortfall/)).toBe(true);
    type(/shortfall/, '0');
    expect(amber(/excess/)).toBe(false);
    type(/Cash Distribution column/, '12');
    expect(amber(/Cash Distribution column/)).toBe(false);
  });

  it('clicking a Not checked line goes to the field it needs', async () => {
    await renderApp();
    fireEvent.change(screen.getByLabelText(/^13U/), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: /^Attribution total: enter the attribution total/ }));
    expect(document.activeElement?.id).toBe('au-st-attributionTotal');
  });

  it('before any check can run, the Not checked list already explains every amber field', async () => {
    await renderApp();
    const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    // 13U, then a figure near the bottom: no check can run yet.
    type(/^13U/, '10');
    type(/^Less TFN amounts withheld/, '0');
    expect(screen.queryByText(/Fill in the figures and the cash section/)).toBeNull();
    expect(screen.getByText('Not checked')).toBeTruthy();
    const listed = screen.getAllByRole('button').map((b) => b.textContent ?? '');
    for (const [field, line] of [
      [/Cash Distribution column/, /enter the gross cash/],
      [/Attribution column/, /enter the attribution total/],
      [/excess/, /AMIT excess or shortfall/],
    ] as const) {
      expect(screen.getByLabelText(field).className).toContain('border-warning');
      expect(listed.some((t) => line.test(t))).toBe(true);
    }
  });

  it('a Part B figure entered first starts the checks: the Not checked list shows', async () => {
    await renderApp();
    fireEvent.change(screen.getByLabelText(/Cash Distribution column/), { target: { value: '12' } });
    expect(screen.queryByText(/Fill in the figures and the cash section/)).toBeNull();
    expect(screen.getByText('Not checked')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Net cash = gross cash .*: enter the net cash/ })).toBeTruthy();
  });

  it('a statement with only Part B figures can be saved (a distribution that is all return of capital)', async () => {
    await renderApp();
    const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    type(/^Non-assessable non-exempt amount/, '12');
    type(/Cash Distribution column/, '12');
    type(/excess/, '12');
    type(/^Net Cash Distribution/, '12');
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(await screen.findByRole('button', { name: 'Open' })).toBeTruthy();
  });

  it('a saved statement reopened shows its blank needed fields amber straight away', async () => {
    await renderApp();
    fireEvent.change(screen.getByLabelText(/^13U/), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
    await screen.findByText(/annual tax statement · year ended 30 June 2026/);
    expect(screen.getByLabelText(/Cash Distribution column/).className).toContain('border-warning');
    expect(screen.getByLabelText(/^Net Cash Distribution/).className).toContain('border-warning');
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
    await store.saveSettings(assignAccount(assignAccount(withKid, 'acc2', id, '2026-12-02'), 'acc3', 'excluded', '2026-12-02'));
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
        await s.saveSettings(assignAccount(added.settings, 'acc2', kid, '2026-12-02'));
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

/** Render the app with given activities; returns the store and what was saved through the save dialog. */
async function renderWith(activities: PortfolioData['activities'], setup: (store: AnnotationStore) => Promise<void> = async () => undefined, extra: Partial<DataAdapter> = {}) {
  const store = new AnnotationStore(new MemoryStore());
  await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
  await setup(store);
  const saved: { content: string; fileName: string }[] = [];
  const portfolio: PortfolioData = {
    accounts: [{ id: 'acc1', name: 'Broker' } as PortfolioData['accounts'][number]],
    activities,
    drafts: [],
    shapes: { activityTypes: [], subtypes: [], currencies: [], samples: [] } as unknown as PortfolioData['shapes'],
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

describe('Reports (design spec, "Reports and exports")', () => {
  it('saves the CGT schedule as CSV through the save dialog, with the disclaimer footer', async () => {
    const { saved } = await renderWith([
      activity({ type: 'BUY', date: '2024-01-10', quantity: 10, unitPrice: 10, amount: 100, fee: 0 }),
      activity({ type: 'SELL', date: '2025-03-01', quantity: 10, unitPrice: 20, amount: 200, fee: 0 }),
    ]);
    fireEvent.click(await screen.findByRole('tab', { name: 'Reports' }));
    fireEvent.click(await screen.findByRole('button', { name: 'CGT schedule' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.fileName).toBe('au-tax-me-fy2025-cgt-schedule.csv');
    expect(saved[0]!.content).toContain('Not tax or financial advice.');
    expect(await screen.findByText('Saved au-tax-me-fy2025-cgt-schedule.csv.')).toBeTruthy();
  });
});

describe('Opening parcels (design spec, "Onboarding existing holdings")', () => {
  it('a transfer in with no history is fixed from Needs data, and the parcel is saved against it', async () => {
    const transfer = activity({ type: 'TRANSFER_IN', date: '2025-08-01', quantity: 100, id: 'tin' });
    const { store } = await renderWith([transfer]);
    fireEvent.click(await screen.findByRole('tab', { name: /Needs data/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add parcels' }));
    fireEvent.change(await screen.findByLabelText('Bought on'), { target: { value: '2020-05-04' } });
    fireEvent.change(screen.getByLabelText('Cost base (AUD)'), { target: { value: '1234.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => {
      const all = await store.loadAll();
      expect(all).toContainEqual(expect.objectContaining({ kind: 'opening_parcel', activityId: 'tin', acquired: '2020-05-04', units: 100, costBaseAud: 1234.5, status: 'confirmed' }));
    });
  });

  it('a date after the transfer cannot be saved', async () => {
    await renderWith([activity({ type: 'TRANSFER_IN', date: '2025-08-01', quantity: 100 })]);
    fireEvent.click(await screen.findByRole('tab', { name: /Needs data/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add parcels' }));
    fireEvent.change(await screen.findByLabelText('Bought on'), { target: { value: '2025-09-01' } });
    fireEvent.change(screen.getByLabelText('Cost base (AUD)'), { target: { value: '100' } });
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
  });
});

describe('the related payments question is asked where the franking credits are (s 207-145; design spec, "45-day holding period rule")', () => {
  it('Needs data asks it in place; answering it clears the item', async () => {
    const d = activity({ type: 'DIVIDEND', date: '2026-03-01', amount: 700, id: 'd1' });
    await renderWith([d], async (store) => {
      await store.saveAssetDefaults({ assetId: 'VAS', structure: 'ordinary_share' });
      await store.save(divAnn('d1', { frankedAud: 700, unfrankedAud: 0, frankingCreditAud: 300 }), 2026);
    });
    fireEvent.click(await screen.findByRole('tab', { name: /Needs data/ }));
    expect(await screen.findByText('Years with no answer on related payments (franking credits)')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'No related payments were made in FY 2025/26' }));
    await waitFor(() => expect(screen.queryByText('Years with no answer on related payments (franking credits)')).toBeNull());
  });

  it('the Summary asks it for a year with franking credits, and Settings no longer does', async () => {
    const d = activity({ type: 'DIVIDEND', date: '2026-03-01', amount: 700, id: 'd1' });
    await renderWith([d], async (store) => {
      await store.saveAssetDefaults({ assetId: 'VAS', structure: 'ordinary_share' });
      await store.save(divAnn('d1', { frankedAud: 700, unfrankedAud: 0, frankingCreditAud: 300 }), 2026);
    });
    expect(await screen.findByRole('checkbox', { name: 'No related payments were made in FY 2025/26' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
    await screen.findByText('Taxpayers');
    expect(screen.queryByText('Related payments')).toBeNull();
  });
});

describe('choosing a sale’s parcels from Capital gains (design spec, "Parcel management")', () => {
  it('a save that finishes after its sheet was cancelled doesn’t close the sheet opened again for the same sale', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    await renderWith(
      [
        activity({ type: 'BUY', date: '2024-03-20', quantity: 100, unitPrice: 10, amount: 1000, fee: 0 }),
        activity({ type: 'BUY', date: '2025-01-20', quantity: 100, unitPrice: 12, amount: 1200, fee: 0 }),
        activity({ type: 'SELL', date: '2026-03-01', quantity: 100, unitPrice: 15, amount: 1500, fee: 0, id: 's1' }),
      ],
      async (store) => {
        const save = store.save.bind(store);
        store.save = async (...args: Parameters<AnnotationStore['save']>) => {
          await gate;
          return save(...args);
        };
      },
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Capital gains' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Parcels sold' }));
    fireEvent.change(await screen.findByLabelText('Parcels for this sale'), { target: { value: 'lifo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByLabelText('Parcels for this sale')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Parcels sold' }));
    expect(await screen.findByLabelText('Parcels for this sale')).toBeTruthy();
    release();
    // The old save is stored and reloaded (its close was dispatched before this shows).
    expect(await screen.findByText('This sale')).toBeTruthy();
    expect(screen.getByLabelText('Parcels for this sale')).toBeTruthy();
  });
});

describe('Parcels page explains each parcel (design spec, "Parcel management")', () => {
  it('a parcel is Estimated because of its cost base change, and selecting it says why', async () => {
    await renderWith([
      activity({ type: 'BUY', date: '2024-03-20', quantity: 100, unitPrice: 10, amount: 1000, id: 'b1' }),
      activity({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2025-07-15', amount: 50, quantity: null, id: 'roc' }),
    ]);
    fireEvent.click(await screen.findByRole('tab', { name: 'Parcels' }));
    expect(screen.getByText('Cost base changes')).toBeTruthy();
    const row = await screen.findByRole('row', { name: 'VAS bought 2024-03-20: details' });
    expect(row.textContent).toContain('-$50.00');
    expect(row.textContent).toContain('Estimated');
    fireEvent.click(row);
    expect(await screen.findByText(/Bought on 2024-03-20 in Broker/)).toBeTruthy();
    expect(screen.getByText(/From Wealthfolio, in Australian dollars, with nothing missing/)).toBeTruthy();
    expect(screen.getByText('2025-07-15: lowered by')).toBeTruthy();
    expect(screen.getByText(/spread across parcels by units held on the activity date/)).toBeTruthy();
  });

  it('links to the purchase and the adjustment in Wealthfolio, and to the annual tax statement the adjustment matches', async () => {
    const opened: string[] = [];
    const pay = activity({ type: 'DIVIDEND', date: '2025-10-15', assetId: 'ETF', symbol: 'ETF', amount: 12, id: 'pay' });
    await renderWith(
      [
        activity({ type: 'BUY', date: '2025-01-10', assetId: 'ETF', symbol: 'ETF', quantity: 10, unitPrice: 50, amount: 500, fee: 0, id: 'b1' }),
        pay,
        activity({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2026-06-30', assetId: 'ETF', symbol: 'ETF', amount: 3, quantity: null, id: 'adj' }),
      ],
      async (store) => {
        await store.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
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
            amit: { excess: 3 },
            payments: [{ activityId: pay.id, fingerprint: activityFingerprint(pay) }],
          },
          2026,
        );
      },
      { openActivity: async (id: string) => void opened.push(id) } as Partial<DataAdapter>,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Parcels' }));
    fireEvent.click(await screen.findByRole('row', { name: 'ETF bought 2025-01-10: details' }));
    expect(await screen.findByText(/AMIT cost base decrease, from the adjustment of 2026-06-30/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open the purchase in Wealthfolio' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open the adjustment in Wealthfolio' }));
    expect(opened).toEqual(['b1', 'adj']);
    fireEvent.click(screen.getByRole('button', { name: 'Open the annual tax statement' }));
    expect(await screen.findByText('Part A: tax return items')).toBeTruthy();
  });

  it('a return of capital that found the cost base already nil shows as lowered by $0.00, all of it a capital gain', async () => {
    await renderWith([
      activity({ type: 'BUY', date: '2024-03-20', quantity: 10, unitPrice: 1, amount: 10, fee: 0, id: 'b1' }),
      activity({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2025-07-15', amount: 10, quantity: null, id: 'roc1' }),
      activity({ type: 'ADJUSTMENT', subtype: 'RETURN_OF_CAPITAL', date: '2025-09-15', amount: 5, quantity: null, id: 'roc2' }),
    ]);
    fireEvent.click(await screen.findByRole('tab', { name: 'Parcels' }));
    fireEvent.click(await screen.findByRole('row', { name: 'VAS bought 2024-03-20: details' }));
    expect(await screen.findByText('2025-09-15: lowered by')).toBeTruthy();
    expect(screen.queryByText(/raised by/)).toBeNull();
    expect(screen.queryByText(/AMIT cost base increase/)).toBeNull();
    expect(screen.getByText(/The cost base was already nil, so all of it was a capital gain/)).toBeTruthy();
  });

  it('a transfer in with no history says so, and its button opens the opening parcel form', async () => {
    await renderWith([activity({ type: 'TRANSFER_IN', date: '2025-08-01', quantity: 100, id: 'tin' })]);
    fireEvent.click(await screen.findByRole('tab', { name: 'Parcels' }));
    const row = await screen.findByRole('row', { name: 'VAS bought 2025-08-01: details' });
    expect(row.textContent).toContain('Needs review');
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(await screen.findByText(/Transferred in on 2025-08-01 with no purchase history/)).toBeTruthy();
    expect(screen.getByText(/Transfer in with no history: add an opening parcel/)).toBeTruthy();
    expect(screen.getByText('None since it was bought.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add opening parcels' }));
    expect(await screen.findByLabelText('Bought on')).toBeTruthy();
  });
});

describe('saved opening parcels can be reopened from Parcels', () => {
  it('an estimated opening parcel has Edit, which opens its form with the saved figures', async () => {
    const transfer = activity({ type: 'TRANSFER_IN', date: '2025-08-01', quantity: 100, id: 'tin' });
    await renderWith([transfer], async (store) => {
      await store.save(
        {
          kind: 'opening_parcel',
          activityId: 'tin',
          fingerprint: activityFingerprint(transfer),
          parcelId: 'op_tin_1',
          acquired: '2020-05-04',
          units: 100,
          costBaseAud: 1000,
          status: 'estimated',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        2026,
      );
    });
    fireEvent.click(await screen.findByRole('tab', { name: 'Parcels' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(((await screen.findByLabelText('Bought on')) as HTMLInputElement).value).toBe('2020-05-04');
    expect((screen.getByLabelText('Cost base (AUD)') as HTMLInputElement).value).toBe('1000');
  });

  it('a saved set whose transfer changed in Wealthfolio shows Needs review, not its saved status', async () => {
    const transfer = activity({ type: 'TRANSFER_IN', date: '2025-08-01', quantity: 120, id: 'tin' });
    await renderWith([transfer], async (store) => {
      await store.save(
        {
          kind: 'opening_parcel',
          activityId: 'tin',
          fingerprint: activityFingerprint({ ...transfer, quantity: 100 }),
          parcelId: 'op_tin_1',
          acquired: '2020-05-04',
          units: 100,
          costBaseAud: 1000,
          status: 'confirmed',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        2026,
      );
    });
    fireEvent.click(await screen.findByRole('tab', { name: 'Parcels' }));
    const row = (await screen.findByRole('button', { name: 'Edit' })).closest('tr')!;
    expect(row.textContent).toContain('Needs review');
    expect(row.textContent).not.toContain('Confirmed');
  });

  it('a transfer from an excluded account doesn’t pair, as in the engine, so the set keeps its status', async () => {
    const out = activity({ type: 'TRANSFER_OUT', date: '2025-08-01', quantity: 100, accountId: 'acc9' });
    const transfer = activity({ type: 'TRANSFER_IN', date: '2025-08-01', quantity: 100, id: 'tin' });
    await renderWith([out, transfer], async (store) => {
      await store.saveSettings(assignAccount(defaultSettings(['acc1', 'acc9']), 'acc9', 'excluded', '2026-12-02'));
      await store.save(
        {
          kind: 'opening_parcel',
          activityId: 'tin',
          fingerprint: activityFingerprint(transfer),
          parcelId: 'op_tin_1',
          acquired: '2020-05-04',
          units: 100,
          costBaseAud: 1000,
          status: 'confirmed',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        2026,
      );
    });
    fireEvent.click(await screen.findByRole('tab', { name: 'Parcels' }));
    const row = (await screen.findByRole('button', { name: 'Edit' })).closest('tr')!;
    expect(row.textContent).toContain('Confirmed');
  });

  it('opening parcels whose units are all sold can still be edited (the sale uses their dates and cost bases)', async () => {
    const transfer = activity({ type: 'TRANSFER_IN', date: '2025-08-01', quantity: 100, id: 'tin' });
    const sale = activity({ type: 'SELL', date: '2025-10-01', quantity: 100, unitPrice: 12, amount: 1200, id: 's1' });
    await renderWith([transfer, sale], async (store) => {
      await store.save(
        {
          kind: 'opening_parcel',
          activityId: 'tin',
          fingerprint: activityFingerprint(transfer),
          parcelId: 'op_tin_1',
          acquired: '2020-05-04',
          units: 100,
          costBaseAud: 1000,
          status: 'estimated',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        2026,
      );
    });
    fireEvent.click(await screen.findByRole('tab', { name: 'Parcels' }));
    expect(await screen.findByText('No open parcels.')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(((await screen.findByLabelText('Bought on')) as HTMLInputElement).value).toBe('2020-05-04');
  });
});
