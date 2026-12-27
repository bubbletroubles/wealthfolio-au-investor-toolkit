// @vitest-environment jsdom
// How the screens are reached (design spec, "UI and screens"). Synthetic data only.
import manifest from '../../../manifest.json';
import { act, cleanup, fireEvent, renderHook, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { act as activity } from '../../engine/test-helpers';
import { AnnotationStore, MemoryStore } from '../../store/annotations';
import { forgetSelection } from './selection';
import { finishSetup, openView, renderApp, renderWith } from './test-utils';

type Setup = Parameters<typeof renderWith>[1];

const etf = [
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
  // A dividend with no franking details: one Needs data item.
  activity({ type: 'DIVIDEND', date: '2025-10-15', assetId: 'ETF', symbol: 'ETF', amount: 12 }),
];

const selected = (name: string) =>
  screen.getByRole('tab', { name }).getAttribute('aria-selected') === 'true';

import { useNavigation } from './sections';

describe('navigation (design spec, "UI and screens")', () => {
  it('has four main tabs, what is used all year first, with Needs data and Settings beside them', async () => {
    await renderWith(etf);
    const main = (await screen.findByRole('tab', { name: 'Reports' })).closest('[role="tablist"]')!;
    expect(
      within(main as HTMLElement)
        .getAllByRole('tab')
        .map((t) => t.textContent),
    ).toEqual(['Reports', 'Capital gains', 'Income', 'Yearly summary']);
    expect(screen.getByRole('button', { name: 'Settings' })).toBeTruthy();
    // The count is on the button, so a missing figure is in sight on every screen.
    expect(screen.getByRole('button', { name: /^Needs data\s*\d+$/ })).toBeTruthy();
  });

  it('reaches every view, each under its tab and with the disclaimer in sight (CLAUDE.md, "Not tax advice")', async () => {
    await renderWith(etf, undefined, {}, null);
    await screen.findByRole('tab', { name: 'Reports' });
    for (const [tab, views] of [
      ['Reports', ['Performance', 'Taxable income', 'Sold securities', 'Unrealised CGT']],
      ['Capital gains', ['Gains', 'Parcels']],
      ['Income', ['Payments', 'Tax statements']],
      ['Yearly summary', ['Summary', 'Tax agent files']],
    ] as const) {
      fireEvent.click(screen.getByRole('tab', { name: tab }));
      const toggle = screen.getByRole('tab', { name: views[0] }).closest('[role="tablist"]')!;
      expect(
        within(toggle as HTMLElement)
          .getAllByRole('tab')
          .map((t) => t.textContent),
      ).toEqual(views);
      for (const view of views) {
        fireEvent.click(screen.getByRole('tab', { name: view }));
        expect([selected(tab), selected(view)]).toEqual([true, true]);
        expect(screen.getByRole('tabpanel', { name: tab })).toBeTruthy();
        expect(
          screen.getAllByText(/^Not tax or financial advice\. Check every figure/),
        ).toHaveLength(1);
      }
    }
    for (const name of ['Needs data', 'Settings'] as const) {
      await openView(name);
      expect(screen.getByRole('tabpanel', { name })).toBeTruthy();
      expect(screen.getByText(/^Not tax or financial advice\. Check every figure/)).toBeTruthy();
    }
  });

  it('gives no tab a name that says the add-on does a tax return', async () => {
    await renderWith(etf);
    await screen.findByRole('tab', { name: 'Reports' });
    for (const t of screen.getAllByRole('tab')) expect(t.textContent).not.toMatch(/tax return/i);
  });

  it('Capital gains holds Gains and Parcels, and remembers which was open', async () => {
    await renderWith(etf);
    fireEvent.click(await screen.findByRole('tab', { name: 'Capital gains' }));
    expect(selected('Gains')).toBe(true);
    fireEvent.click(screen.getByRole('tab', { name: 'Parcels' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Yearly summary' }));
    expect(screen.queryByRole('tab', { name: 'Parcels' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Capital gains' }));
    expect(selected('Parcels')).toBe(true);
    expect(selected('Capital gains')).toBe(true);
  });

  it('Income holds Payments and Tax statements', async () => {
    await renderWith(etf);
    await openView('Tax statements');
    expect(selected('Income')).toBe(true);
    expect(screen.getByRole('tab', { name: 'Payments' })).toBeTruthy();
  });

  it('Needs data and Settings, opened beside the tabs, leave no main tab selected, and Settings holds Diagnostics', async () => {
    await renderWith(etf);
    await openView('Needs data');
    expect(screen.getByRole('button', { name: /^Needs data/ }).getAttribute('aria-current')).toBe(
      'page',
    );
    for (const name of ['Reports', 'Capital gains', 'Income', 'Yearly summary'])
      expect(selected(name)).toBe(false);
    await openView('Settings');
    expect(selected('Settings')).toBe(true);
    fireEvent.click(screen.getByRole('tab', { name: 'Diagnostics' }));
    expect(await screen.findByText('Type / subtype')).toBeTruthy();
  });

  it('Settings reopens on Diagnostics if that was open, as the main tabs remember their view', async () => {
    await renderWith(etf);
    await openView('Settings');
    fireEvent.click(screen.getByRole('tab', { name: 'Diagnostics' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Yearly summary' }));
    await openView('Settings');
    expect(selected('Diagnostics')).toBe(true);
  });

  it('hides Needs data and Settings while the statement editor replaces the tabs, so they cannot change a hidden screen', async () => {
    await renderApp(); // opens the statement editor
    expect(screen.queryByRole('button', { name: /^Needs data/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: /^Needs data/ })).toBeTruthy();
  });

  it('points each toggle at what it shows, keeps the main tab pointing at its panel, and names the panels opened beside the tabs', async () => {
    await renderWith(etf);
    const target = (tab: HTMLElement) =>
      document.getElementById(tab.getAttribute('aria-controls')!);
    fireEvent.click(await screen.findByRole('tab', { name: 'Capital gains' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Parcels' }));
    const panel = target(screen.getByRole('tab', { name: 'Capital gains' }))!;
    expect(panel.getAttribute('role')).toBe('tabpanel');
    expect(panel.contains(target(screen.getByRole('tab', { name: 'Parcels' })))).toBe(true);
    await openView('Settings');
    expect(screen.getByRole('tabpanel', { name: 'Settings' })).toBeTruthy();
    await openView('Needs data');
    expect(screen.getByRole('tabpanel', { name: 'Needs data' })).toBeTruthy();
  });
});

describe('where the add-on opens (design spec, "Navigation")', () => {
  /** Wealthfolio mounts the page afresh each time it is opened: null leaves the view to the add-on. */
  const open = (extra: Parameters<typeof renderWith>[2] = {}, setup?: Setup) =>
    renderWith(etf, setup, extra, null);

  it('opens on Performance the first time, with the report’s filters on the row of its toggle', async () => {
    await open();
    expect(await screen.findByRole('region', { name: 'Performance chart' })).toBeTruthy();
    expect([selected('Reports'), selected('Performance')]).toEqual([true, true]);
    const toolbar = screen.getByRole('toolbar');
    expect(within(toolbar).getByRole('tab', { name: 'Performance' })).toBeTruthy();
    expect(within(toolbar).getByRole('button', { name: 'Account' })).toBeTruthy();
  });

  it('opens where it was left when the user comes back in the same session, each tab on its own last view', async () => {
    await open();
    await openView('Parcels');
    fireEvent.click(screen.getByRole('tab', { name: 'Yearly summary' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Tax agent files' }));
    cleanup();
    await open();
    expect(await screen.findByRole('button', { name: 'CGT schedule' })).toBeTruthy();
    expect([selected('Yearly summary'), selected('Tax agent files')]).toEqual([true, true]);
    fireEvent.click(screen.getByRole('tab', { name: 'Capital gains' }));
    expect(selected('Parcels')).toBe(true);
  });

  it('comes back to Needs data and to Settings too, as after fixing a transaction in Wealthfolio', async () => {
    for (const name of ['Needs data', 'Settings'] as const) {
      await open();
      await openView(name);
      cleanup();
      await open();
      expect(await screen.findByRole('tabpanel', { name })).toBeTruthy();
      cleanup();
    }
  });

  it('is not moved by a page left before its first-run notice finished saving', () => {
    const left = renderHook(() => useNavigation());
    const { go } = left.result.current;
    left.unmount();
    const now = renderHook(() => useNavigation());
    act(() => now.result.current.go('income'));
    act(() => go('settings'));
    expect(now.result.current.view).toBe('income');
  });

  it('starts on Performance again once the session is over', async () => {
    await open();
    await openView('Income');
    cleanup();
    forgetSelection();
    await open();
    expect(await screen.findByRole('region', { name: 'Performance chart' })).toBeTruthy();
  });

  it('goes on to Settings after a first run: the notice, then whose the accounts are', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await open({ store });
    fireEvent.click(await screen.findByRole('button', { name: 'I agree' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm accounts' }));
    expect(await screen.findByRole('tabpanel', { name: 'Settings' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'I agree' })).toBeNull();
  });

  it('stays where it was after a new notice is accepted when settings are already saved', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await finishSetup(store);
    await open({ store });
    fireEvent.click(await screen.findByRole('button', { name: 'I agree' }));
    expect(await screen.findByRole('region', { name: 'Performance chart' })).toBeTruthy();
  });

  it('has one sidebar entry, with the route id the add-on registers', () => {
    const { routes, links } = manifest.contributes;
    expect(routes).toEqual([{ id: 'au-investor-toolkit', path: 'investor' }]);
    expect(links.sidebar.map((l) => [l.label, l.route])).toEqual([
      ['AU Investor', 'au-investor-toolkit'],
    ]);
    // Wealthfolio keeps a pinned entry by its id, so changing it would unpin the add-on.
    expect(links.sidebar[0]!.id).toBe('au-investor-toolkit');
  });
});
