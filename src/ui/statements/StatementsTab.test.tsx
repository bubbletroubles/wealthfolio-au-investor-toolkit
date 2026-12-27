// @vitest-environment jsdom
// Synthetic fixtures only (CLAUDE.md, "Data privacy").
// Tax statements: the statement editor and the AMIT cost base draft.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { defaultSettings } from '../../engine';
import { act as activity, amma, etf } from '../../engine/test-helpers';
import type { DataAdapter, PortfolioData } from '../../sdk/adapter';
import { AnnotationStore, MemoryStore } from '../../store/annotations';
import { DISCLAIMER_VERSION } from '../shared/bits';
import { App } from '../App';
import { finishSetup, renderApp, openView, renderWith } from '../shared/test-utils';

describe('Statement editor navigation', () => {
  it('Cancel goes back to the Tax statements tab', async () => {
    await renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Enter statement' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Tax statements' }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  it('a mistyped figure is marked in red (s 104-107B balance check fails)', async () => {
    await renderApp();
    const type = (label: RegExp, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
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
    const type = (label: RegExp, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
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
    const type = (label: RegExp, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    // Synthetic statement matching the one 12.00 payment: 13U 10 + 20E 5 - 13Q 3 - cash 12 = 0.
    type(/^13U/, '10');
    type(/^13Q/, '3');
    type(/^20E/, '5');
    type(/Cash Distribution column/, '12');
    type(/shortfall/, '0');
    type(/^Net Cash Distribution/, '12');
    expect(screen.getByText('✓ The figures that could be checked add up')).toBeTruthy();
    expect(screen.getByText('Not checked')).toBeTruthy();
    expect(
      screen.getByText(/Attribution total: enter the attribution total if the statement shows one/),
    ).toBeTruthy();
    type(/Attribution column/, '15');
    expect(screen.getByText('✓ The figures add up')).toBeTruthy();
    expect(screen.queryByText('Not checked')).toBeNull();
  });

  it('a blank field a skipped check needs turns amber only once a field below it is filled', async () => {
    await renderApp();
    const type = (label: RegExp, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    const amber = (label: RegExp) =>
      screen.getByLabelText(label).className.includes('border-warning');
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
    fireEvent.click(
      screen.getByRole('button', { name: /^Attribution total: enter the attribution total/ }),
    );
    expect(document.activeElement?.id).toBe('au-st-attributionTotal');
  });

  it('before any check can run, the Not checked list already explains every amber field', async () => {
    await renderApp();
    const type = (label: RegExp, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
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
    fireEvent.change(screen.getByLabelText(/Cash Distribution column/), {
      target: { value: '12' },
    });
    expect(screen.queryByText(/Fill in the figures and the cash section/)).toBeNull();
    expect(screen.getByText('Not checked')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /^Net cash = gross cash .*: enter the net cash/ }),
    ).toBeTruthy();
  });

  it('a statement with only Part B figures can be saved (a distribution that is all return of capital)', async () => {
    await renderApp();
    const type = (label: RegExp, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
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
    expect(screen.getByRole('tab', { name: 'Tax statements' }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });
});

describe('AMIT cost base draft (design spec, "AMMA statements")', () => {
  async function addCostBaseChange(mode: 'draft' | 'posted') {
    const store = new AnnotationStore(new MemoryStore());
    await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
    await store.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
    const pay = activity({
      type: 'DIVIDEND',
      date: '2025-10-15',
      assetId: 'ETF',
      symbol: 'ETF',
      amount: 12,
    });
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
    if (mode === 'posted')
      await store.saveSettings({ ...defaultSettings(['acc1']), coreActivityStatus: 'posted' });
    const created: unknown[][] = [];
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
        pay,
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
      createAmitDraft: async (...args: unknown[]) => void created.push(args),
      log: () => undefined,
    } as unknown as DataAdapter;
    await finishSetup(store);
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <App adapter={adapter} />
      </QueryClientProvider>,
    );
    await openView('Tax statements');
    fireEvent.click(
      await screen.findByRole('button', {
        name: mode === 'posted' ? 'Add cost base change' : 'Draft cost base change',
      }),
    );
    expect(created).toHaveLength(0); // nothing until confirmed
    fireEvent.click(
      await screen.findByRole('button', { name: mode === 'posted' ? 'Add' : 'Add draft' }),
    );
    await screen.findByRole('tab', { name: 'Tax statements' });
    await new Promise((r) => setTimeout(r, 0));
    return created;
  }

  it('confirms, then creates one DRAFT adjustment for the shortfall', async () => {
    expect(await addCostBaseChange('draft')).toEqual([
      [
        expect.objectContaining({
          subtype: 'NOTIONAL_DISTRIBUTION',
          amount: 5,
          date: '2026-06-30',
          accountId: 'acc1',
          assetId: 'ETF',
        }),
        'draft',
      ],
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
    expect(await addCostBaseChange('posted')).toEqual([
      [expect.objectContaining({ subtype: 'NOTIONAL_DISTRIBUTION', amount: 5 }), 'posted'],
    ]);
  });
});

describe('a payment on two statements, as a restored backup can have', () => {
  const pay = activity({ id: 'twice', type: 'DIVIDEND', date: '2025-07-16', amount: 70 });
  const openFromIncome = async () => {
    const { store } = await renderWith([pay], async (s) => {
      await s.saveAssetDefaults(etf);
      await s.save(amma([pay], { fy: 2025 }), 2025);
      await s.save(amma([pay], { fy: 2026 }), 2026);
    });
    fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
    fireEvent.click(await screen.findByRole('button', { name: 'View statement' }));
    await screen.findByText('Payments this statement covers');
    return store;
  };
  const coveredBy = async (store: AnnotationStore) =>
    (await store.loadAll()).flatMap((a) =>
      a.kind === 'distribution' && a.payments.length > 0 ? [a.fy] : [],
    );
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

  it('stays on the one opened when something else on it is saved', async () => {
    const store = await openFromIncome();
    fireEvent.change(screen.getByLabelText(/^13U/), { target: { value: '20' } });
    save();
    await waitFor(() => expect(screen.queryByText('Payments this statement covers')).toBeNull());
    expect((await coveredBy(store)).sort()).toEqual([2025, 2026]);
  });

  it('can be unticked on the wrong one, leaving it on the other', async () => {
    const store = await openFromIncome();
    fireEvent.click(screen.getByRole('checkbox', { name: /Paid 2025-07-16/ }));
    save();
    await waitFor(async () => expect(await coveredBy(store)).toHaveLength(1));
  });
});

describe('the ticked payments against the statement’s net cash', () => {
  const pays = [
    activity({ type: 'DIVIDEND', date: '2025-10-15', amount: 30 }),
    activity({ type: 'DIVIDEND', date: '2026-01-16', amount: 50 }),
  ];
  const open = async () => {
    await renderWith(pays, async (s) => {
      await s.saveAssetDefaults(etf);
      await s.save(amma(pays), 2026);
    });
    await openView('Tax statements');
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
    await screen.findByText('Payments this statement covers');
  };
  const netCash = (value: string) =>
    fireEvent.change(screen.getByLabelText(/^Net Cash Distribution/i), { target: { value } });
  const box = () => screen.getByRole<HTMLElement>('checkbox', { name: /Paid 2026-01-16/ });

  it('says they add up, are short, are over, or can’t be checked', async () => {
    await open();
    expect(screen.getByText(/The ticked payments add up to the statement’s net cash/)).toBeTruthy();
    netCash('100');
    expect(screen.getByText(/The ticked payments add up to/).textContent).toBe(
      'The ticked payments add up to $80.00, $20.00 less than the statement’s net cash. One it covers may not be ticked, or not be in Wealthfolio yet. Each payment advice says the period it is for.',
    );
    netCash('30');
    expect(screen.getByText(/The ticked payments add up to/).textContent).toContain(
      '$50.00 more than the statement’s net cash. One may belong to another year’s statement.',
    );
    netCash('');
    expect(screen.getByText(/Enter the statement’s net cash/).textContent).toContain(
      'Until then it stays Needs review',
    );
  });

  it('never ticks or unticks any itself', async () => {
    await open();
    fireEvent.click(box());
    expect(box().getAttribute('aria-checked')).toBe('false');
    netCash('30');
    netCash('80');
    expect(box().getAttribute('aria-checked')).toBe('false');
  });
});
