// @vitest-environment jsdom
// The toolbar's controls (design spec, "Taxpayers and filters"). Synthetic data only.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { act as activity, divAnn } from '../../engine/test-helpers';
import type { PortfolioData } from '../../sdk/adapter';
import {
  filterPicker,
  openView,
  pickedIn,
  pickFilter,
  renderWith,
  select,
  selected,
  tickYears,
  yearTicks,
  dateBox,
  setDate,
} from './test-utils';

const etf = (date: string, over = {}) =>
  activity({ type: 'DIVIDEND', date, assetId: 'ETF', symbol: 'ETF', amount: 10, ...over });
const THREE_YEARS = [etf('2023-10-15'), etf('2024-10-15'), etf('2025-10-15')];
const years = () =>
  screen.queryAllByRole('cell', { name: /^FY \d{4}\/\d\d$/ }).map((c) => c.textContent);
const paid = () =>
  screen.queryAllByRole('cell', { name: /^\d{4}-\d\d-\d\d$/ }).map((c) => c.textContent);
const openTicks = (activities = THREE_YEARS) =>
  renderWith(activities, (s) => s.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' }));

describe('ticking years on Income and Needs data', () => {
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

  it('shares the years between Payments and Tax statements, and Reset filters goes back to one', async () => {
    await openTicks();
    await openView('Income');
    expect(yearTicks().textContent).toBe('FY 2025/26');
    expect(screen.queryByRole('button', { name: 'Reset filters' })).toBeNull();
    await tickYears('All years');
    expect(paid()).toEqual(['2023-10-15', '2024-10-15', '2025-10-15']);
    await openView('Tax statements');
    expect(yearTicks().textContent).toBe('All years');
    expect(years()).toHaveLength(3);
    await tickYears('FY 2024/25');
    fireEvent.click(screen.getByRole('tab', { name: 'Payments' }));
    expect(paid()).toEqual(['2023-10-15', '2025-10-15']);
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    expect(yearTicks().textContent).toBe('FY 2025/26');
    expect(paid()).toEqual(['2025-10-15']);
    expect(screen.queryByRole('button', { name: 'Reset filters' })).toBeNull();
  });

  it('leaves the other tabs’ year alone with several ticked or none; one alone is theirs too', async () => {
    await openTicks();
    await openView('Income');
    const elsewhere = async () => {
      await openView('Summary');
      const year = selected('Financial year');
      await openView('Income');
      return year;
    };
    await tickYears('All years');
    expect(await elsewhere()).toBe('FY 2025/26');
    await tickYears('All years');
    expect(yearTicks().textContent).toBe('No years');
    expect(screen.getByText(/No years are chosen/)).toBeTruthy();
    expect(await elsewhere()).toBe('FY 2025/26');
    await tickYears('FY 2023/24');
    expect(await elsewhere()).toBe('FY 2023/24');
    // Needs data's never are.
    await openView('Needs data');
    expect(yearTicks().textContent).toBe('All years');
    await tickYears('All years', 'FY 2024/25');
    await openView('Income');
    expect(yearTicks().textContent).toBe('FY 2023/24');
  });

  it('doesn’t take a year ticked alone on the way to several as the other tabs’ year', async () => {
    await openTicks();
    await openView('Income');
    await tickYears('FY 2024/25');
    // 2024/25 is alone for a moment.
    await tickYears('FY 2025/26', 'FY 2023/24');
    expect(yearTicks().textContent).toBe('2 years');
    await openView('Summary');
    expect(selected('Financial year')).toBe('FY 2025/26');
    // Nor one shown by a link, when the menu is only looked at.
    await openView('Income');
    const row = screen.getByRole('cell', { name: '2023-10-15' }).closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Payment details' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Go to Tax statements' }));
    await waitFor(() => expect(years()).toEqual(['FY 2023/24']));
    await tickYears();
    await openView('Summary');
    expect(selected('Financial year')).toBe('FY 2025/26');
  });

  it('puts Income back on one year when it is chosen on another tab, which has no All years', async () => {
    await openTicks();
    await openView('Income');
    await tickYears('All years');
    await openView('Capital gains');
    expect(await select('Financial year')).not.toContain('All years');
    await select('Financial year', 'FY 2024/25');
    await openView('Income');
    expect(yearTicks().textContent).toBe('FY 2024/25');
    expect(paid()).toEqual(['2024-10-15']);
  });

  it('keeps a Needs data item with no year whatever is ticked, and says when none is', async () => {
    // Details saved for a payment since deleted: nothing says which year it was in.
    await renderWith(THREE_YEARS, async (s) => {
      await s.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
      await s.save(divAnn('gone'), 2026);
    });
    await openView('Needs data');
    const rows = () =>
      screen
        .queryAllByRole('button', { name: /^(Warning|Info): .+/ })
        .filter((b) => !b.hasAttribute('aria-pressed'))
        .map((r) => r.textContent ?? '');
    const all = rows().length;
    expect(all).toBeGreaterThan(1);
    await tickYears('All years');
    expect(yearTicks().textContent).toBe('No years');
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain('no longer exist');
    cleanup();
    await openTicks();
    await openView('Needs data');
    await tickYears('All years');
    expect(rows()).toHaveLength(0);
    expect(screen.getByText(/No years are chosen/)).toBeTruthy();
  });

  it('opens Tax statements on a payment’s own year, whatever was ticked, the other tabs staying on theirs', async () => {
    await openTicks();
    await openView('Income');
    await tickYears('All years');
    const row = screen.getByRole('cell', { name: '2023-10-15' }).closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Payment details' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Go to Tax statements' }));
    await waitFor(() => expect(years()).toEqual(['FY 2023/24']));
    await openView('Summary');
    expect(selected('Financial year')).toBe('FY 2025/26');
  });

  it('opens Tax statements on the year the payment is being moved to, before it is saved', async () => {
    await openTicks();
    await openView('Income');
    await tickYears('All years');
    const row = screen.getByRole('cell', { name: '2023-10-15' }).closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Payment details' }));
    const sheet = await screen.findByRole('dialog');
    await setDate(dateBox(/^Distribution period end/, sheet), '2025-06-30');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Go to Tax statements' }));
    await waitFor(() => expect(years()).not.toContain('FY 2023/24'));
    expect(yearTicks().textContent).toBe('FY 2024/25');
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
    expect(screen.queryByText('Nothing needs data')).toBeNull();
    await openView('Tax statements');
    expect(years()).toEqual(['FY 2025/26']);
    // Dropped, not only hidden: the year coming back doesn't bring the old choice back.
    change(THREE_YEARS);
    await openView('Needs data');
    fireEvent.click(yearTicks());
    await screen.findByRole('menuitemcheckbox', { name: 'FY 2023/24' });
    expect(yearTicks().textContent).toBe('All years');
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
  const open = () => renderWith(activities, undefined, {}, 'summary', { accounts });

  it('lists only the holdings the chosen accounts have, sold ones included', async () => {
    await open();
    await openView('Parcels');
    expect(await pickFilter('Holding')).toEqual(['A200', 'SOLD', 'XAU']);
    await pickFilter('Account', 'Gold');
    expect(await pickFilter('Holding')).toEqual(['XAU']);
    // Both accounts: what either has.
    await pickFilter('Account', 'Shares');
    expect(await pickFilter('Holding', 'SOLD')).toEqual(['A200', 'SOLD', 'XAU']);
    expect(screen.getByText('SOLD has no open parcels.')).toBeTruthy();
  });

  it('shows every account and holding picked, and all of them when none is', async () => {
    await open();
    await openView('Parcels');
    const symbols = () =>
      screen.getAllByRole('button', { name: /: details$/ }).map((b) => b.textContent);
    expect(symbols()).toEqual(['A200', 'XAU', 'XAU']);
    await pickFilter('Holding', 'A200', 'SOLD');
    expect(pickedIn('Holding')).toEqual(['A200', 'SOLD']);
    expect(symbols()).toEqual(['A200']);
    await pickFilter('Holding', 'A200', 'SOLD', 'XAU');
    expect(symbols()).toEqual(['XAU', 'XAU']);
    await pickFilter('Account', 'Gold');
    expect(symbols()).toEqual(['XAU']);
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    expect(symbols()).toEqual(['A200', 'XAU', 'XAU']);
  });

  it('leaves out holdings the chosen accounts don’t have, and loses none while accounts are ticked one at a time', async () => {
    await open();
    await openView('Parcels');
    await pickFilter('Holding', 'XAU', 'A200');
    await pickFilter('Account', 'Gold');
    expect(pickedIn('Holding')).toEqual(['XAU']);
    expect(within(screen.getByRole('table')).getByText('XAU')).toBeTruthy();
    // A200 is in Shares: back as soon as that is ticked too.
    await pickFilter('Account', 'Shares');
    expect(pickedIn('Holding')).toEqual(['A200', 'XAU']);
    // Once the holdings themselves are changed, only what the picker showed is kept.
    await pickFilter('Account', 'Shares');
    await pickFilter('Holding', 'XAU');
    await pickFilter('Account', 'Shares');
    expect(pickedIn('Holding')).toEqual([]);
  });

  it('can’t show an impossible pair on another tab or a report, whose file names still name the holding', async () => {
    await open();
    await openView('Parcels');
    await pickFilter('Holding', 'A200');
    await pickFilter('Account', 'Gold');
    fireEvent.click(screen.getByRole('tab', { name: 'Gains' }));
    expect([pickedIn('Account'), pickedIn('Holding')]).toEqual([['Gold'], []]);
    await pickFilter('Holding', 'XAU');
    cleanup();
    const { saved } = await renderWith(
      activities,
      undefined,
      { quoteHistory: async () => [] },
      'performance',
      { accounts },
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Unrealised CGT' }));
    expect([pickedIn('Account'), pickedIn('Holding')]).toEqual([['Gold'], ['XAU']]);
    fireEvent.click(await screen.findByRole('button', { name: 'Save as CSV' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.fileName).toContain('gold-xau');
  });

  it('names up to three picks in a report’s file name, then how many more', async () => {
    const { saved } = await renderWith(
      [...activities, buy('shares', 'IOZ'), buy('shares', 'VAS')],
      undefined,
      { quoteHistory: async () => [] },
      'performance',
      { accounts },
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Unrealised CGT' }));
    await pickFilter('Holding', 'A200', 'IOZ', 'SOLD', 'VAS', 'XAU');
    fireEvent.click(await screen.findByRole('button', { name: 'Save as CSV' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.fileName).toContain('a200-ioz-sold-and-2-more');
  });

  it('drops a chosen holding that is no longer in the data', async () => {
    await open();
    await openView('Parcels');
    await pickFilter('Holding', 'A200');
    cleanup();
    await renderWith([buy('gold', 'XAU')], undefined, {}, 'summary', { accounts });
    await openView('Parcels');
    expect(pickedIn('Holding')).toEqual([]);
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

  it('puts the filters straight after a tab’s toggle, on the reports as on the rest', async () => {
    await renderWith(THREE_YEARS, undefined, {}, 'performance');
    const picker = (await screen.findByRole('tab', { name: 'Performance' })).closest(
      '[role="toolbar"] > *',
    )!;
    // An auto margin would push what follows to the far edge.
    expect(picker.className).not.toMatch(/\bm[ex]-auto\b/);
    expect(picker.nextElementSibling).toBe(filterPicker('Account'));
  });
});
