// @vitest-environment jsdom
// The toolbar's controls (design spec, "Taxpayers and filters"). Synthetic data only.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { act as activity, divAnn } from '../../engine/test-helpers';
import type { PortfolioData } from '../../sdk/adapter';
import { openView, renderWith, tickYears, yearTicks } from './test-utils';

const etf = (date: string, over = {}) =>
  activity({ type: 'DIVIDEND', date, assetId: 'ETF', symbol: 'ETF', amount: 10, ...over });
const THREE_YEARS = [etf('2023-10-15'), etf('2024-10-15'), etf('2025-10-15')];
const years = () =>
  screen.queryAllByRole('cell', { name: /^FY \d{4}\/\d\d$/ }).map((c) => c.textContent);
const openTicks = (activities = THREE_YEARS) =>
  renderWith(activities, (s) => s.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' }));

describe('ticking years on Tax statements and Needs data', () => {
  it('starts Tax statements on the toolbar’s year, and shows the years ticked', async () => {
    await openTicks();
    await openView('Tax statements');
    expect(yearTicks().textContent).toBe('FY 2025/26');
    expect(years()).toEqual(['FY 2025/26']);
    await tickYears('FY 2023/24');
    expect(yearTicks().getAttribute('aria-label')).toBe('Financial years: 2 years');
    expect(years()).toEqual(['FY 2025/26', 'FY 2023/24']);
    // Every year ticked is All years.
    await tickYears('FY 2024/25');
    expect(yearTicks().textContent).toBe('All years');
    expect(years()).toHaveLength(3);
  });

  it('has an All years box that unticks and ticks every year, with nothing listed when none is ticked', async () => {
    await openTicks();
    await openView('Tax statements');
    await tickYears('All years');
    expect(years()).toHaveLength(3);
    await tickYears('All years');
    expect(yearTicks().textContent).toBe('No years');
    expect(years()).toEqual([]);
    expect(screen.getByText(/No years are chosen/)).toBeTruthy();
    await tickYears('All years');
    expect(years()).toHaveLength(3);
  });

  it('keeps the menu open while years are ticked, each box saying whether it is ticked', async () => {
    await openTicks();
    await openView('Needs data');
    fireEvent.click(yearTicks());
    const box = (name: string) => screen.getByRole('menuitemcheckbox', { name });
    await screen.findByRole('menuitemcheckbox', { name: 'All years' });
    fireEvent.click(box('FY 2023/24'));
    expect(box('FY 2023/24').getAttribute('aria-checked')).toBe('false');
    expect(box('All years').getAttribute('aria-checked')).toBe('false');
    expect(box('FY 2024/25').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(box('FY 2023/24'));
    expect(box('All years').getAttribute('aria-checked')).toBe('true');
  });

  it('leaves the year of the other tabs alone, and Reset filters goes back to each tab’s default', async () => {
    await openTicks();
    await openView('Tax statements');
    await tickYears('FY 2025/26', 'FY 2023/24');
    expect(years()).toEqual(['FY 2023/24']);
    fireEvent.click(screen.getByRole('tab', { name: 'Payments' }));
    const single = () => screen.getByLabelText('Financial year') as HTMLSelectElement;
    expect(single().value).toBe('2026');
    await openView('Needs data');
    expect(yearTicks().textContent).toBe('All years');
    await openView('Tax statements');
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    expect(yearTicks().textContent).toBe('FY 2025/26');
    expect(screen.queryByRole('button', { name: 'Reset filters' })).toBeNull();
    // Until years are ticked again, it follows the year chosen on the other tabs.
    fireEvent.click(screen.getByRole('tab', { name: 'Payments' }));
    fireEvent.change(single(), { target: { value: '2025' } });
    await openView('Tax statements');
    expect(yearTicks().textContent).toBe('FY 2024/25');
  });

  it('keeps a Needs data item with no year whatever is ticked, and says when none is', async () => {
    // Details saved for a payment since deleted: nothing says which year it was in.
    await renderWith(THREE_YEARS, async (s) => {
      await s.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
      await s.save(divAnn('gone'), 2026);
    });
    await openView('Needs data');
    const rows = () => screen.queryAllByRole('row').map((r) => r.textContent ?? '');
    const all = rows().length;
    expect(all).toBeGreaterThan(1);
    await tickYears('All years');
    expect(yearTicks().textContent).toBe('No years');
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain('gone');
    cleanup();
    await openTicks();
    await openView('Needs data');
    await tickYears('All years');
    expect(rows()).toHaveLength(0);
    expect(screen.getByText(/No years are chosen/)).toBeTruthy();
  });

  it('opens Tax statements on a payment’s own year, whatever was ticked there', async () => {
    await openTicks();
    await openView('Tax statements');
    await tickYears('FY 2025/26', 'FY 2023/24');
    expect(years()).toEqual(['FY 2023/24']);
    fireEvent.click(screen.getByRole('tab', { name: 'Payments' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Edit' }))[0]!);
    fireEvent.click(await screen.findByRole('button', { name: 'Go to Tax statements' }));
    await waitFor(() => expect(years()).toEqual(['FY 2025/26']));
  });

  /** The app with transactions that can change while it is open. */
  async function openChanging() {
    let activities = THREE_YEARS;
    let updated = () => {};
    await renderWith(
      activities,
      (s) => s.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' }),
      {
        load: async () =>
          ({
            accounts: [{ id: 'acc1', name: 'Broker' }],
            activities,
            drafts: [],
            shapes: {},
            timeZone: 'Australia/Sydney',
            fyStart: '07-01',
          }) as unknown as PortfolioData,
        onPortfolioUpdated: async (listener) => {
          updated = listener as () => void;
          return () => undefined;
        },
      },
    );
    return (next: typeof activities) => {
      activities = next;
      updated();
    };
  }

  it('includes a year that appears later while All years is ticked', async () => {
    const change = await openChanging();
    await openView('Tax statements');
    await tickYears('All years');
    change([...THREE_YEARS, etf('2022-10-15')]);
    await waitFor(() => expect(years()).toContain('FY 2022/23'));
    expect(yearTicks().textContent).toBe('All years');
  });

  it('goes back to the default when the only year ticked is no longer in the data, so nothing is hidden', async () => {
    const change = await openChanging();
    await openView('Tax statements');
    await tickYears('FY 2025/26', 'FY 2023/24');
    await openView('Needs data');
    await tickYears('All years', 'FY 2023/24');
    expect(yearTicks().textContent).toBe('FY 2023/24');
    change(THREE_YEARS.slice(1));
    await waitFor(() => expect(yearTicks().textContent).toBe('All years'));
    expect(screen.queryByText('Nothing needs attention.')).toBeNull();
    await openView('Tax statements');
    expect(years()).toEqual(['FY 2025/26']);
  });
});

describe('the Holding filter', () => {
  const accounts = [
    { id: 'gold', name: 'Gold' },
    { id: 'shares', name: 'Shares' },
  ] as PortfolioData['accounts'];
  const buy = (accountId: string, assetId: string, type: 'BUY' | 'SELL' = 'BUY') =>
    activity({
      type,
      date: type === 'BUY' ? '2025-01-10' : '2025-09-10',
      accountId,
      assetId,
      symbol: assetId,
      quantity: 10,
      unitPrice: 10,
      amount: 100,
      fee: 0,
    });
  const activities = [
    buy('gold', 'XAU'),
    buy('shares', 'XAU'),
    buy('shares', 'A200'),
    buy('shares', 'SOLD'),
    buy('shares', 'SOLD', 'SELL'),
  ];
  const open = () => renderWith(activities, undefined, {}, 'main', { accounts });
  const choose = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const select = (label: string) => screen.getByLabelText(label) as HTMLSelectElement;
  const offered = () => [...select('Holding').options].map((o) => o.text);

  it('lists only the holdings the chosen account has, sold ones included', async () => {
    await open();
    await openView('Parcels');
    expect(offered()).toEqual(['All holdings', 'A200', 'SOLD', 'XAU']);
    choose('Account', 'gold');
    expect(offered()).toEqual(['All holdings', 'XAU']);
    choose('Account', 'shares');
    expect(offered()).toEqual(['All holdings', 'A200', 'SOLD', 'XAU']);
    choose('Holding', 'SOLD');
    expect(screen.getByText('SOLD has no open parcels.')).toBeTruthy();
  });

  it('keeps the holding when the new account has it, else goes back to All holdings', async () => {
    await open();
    await openView('Parcels');
    choose('Account', 'shares');
    choose('Holding', 'XAU');
    choose('Account', 'gold');
    expect(select('Holding').value).toBe('XAU');
    choose('Account', '');
    choose('Holding', 'A200');
    choose('Account', 'gold');
    expect(select('Holding').value).toBe('');
    expect(within(screen.getByRole('table')).getByText('XAU')).toBeTruthy();
    // It was cleared, not hidden: it doesn't come back with the old account.
    choose('Account', 'shares');
    expect(select('Holding').value).toBe('');
  });

  it('can’t show an impossible pair on another tab or AU Reports, whose file names still name the holding', async () => {
    await open();
    await openView('Parcels');
    choose('Holding', 'A200');
    choose('Account', 'gold');
    fireEvent.click(screen.getByRole('tab', { name: 'Gains' }));
    expect([select('Account').value, select('Holding').value]).toEqual(['gold', '']);
    choose('Holding', 'XAU');
    cleanup();
    const { saved } = await renderWith(
      activities,
      undefined,
      { quoteHistory: async () => [] },
      'reports',
      { accounts },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Unrealised CGT' }));
    expect([select('Account').value, select('Holding').value]).toEqual(['gold', 'XAU']);
    fireEvent.click(await screen.findByRole('button', { name: 'Save as CSV' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.fileName).toContain('gold-xau');
  });

  it('drops a chosen holding that is no longer in the data', async () => {
    await open();
    await openView('Parcels');
    choose('Holding', 'A200');
    cleanup();
    await renderWith([buy('gold', 'XAU')], undefined, {}, 'main', { accounts });
    await openView('Parcels');
    expect(select('Holding').value).toBe('');
    expect(screen.queryByText(/no open parcels/i)).toBeNull();
  });
});

describe('the toolbar’s layout', () => {
  it('shows Held now as plain text on Parcels, with no control to open', async () => {
    await openTicks();
    await openView('Parcels');
    expect(screen.getByText('Held now').tagName).toBe('SPAN');
    const toolbar = screen.getByRole('toolbar');
    expect(toolbar.querySelector('[disabled]')).toBeNull();
    expect(within(toolbar).queryByLabelText(/Financial year/)).toBeNull();
  });

  it('puts the filters straight after the report tabs on AU Reports, as on AU Investor', async () => {
    await renderWith(THREE_YEARS, undefined, {}, 'reports');
    const picker = (await screen.findByRole('button', { name: 'Performance' })).closest(
      '[role="toolbar"] > *',
    )!;
    // An auto margin would push what follows to the far edge.
    expect(picker.className).not.toMatch(/\bm[ex]-auto\b/);
    expect(picker.nextElementSibling).toBe(screen.getByLabelText('Account'));
  });
});
