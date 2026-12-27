// @vitest-environment jsdom
// How the screens are reached (design spec, "UI and screens"). Synthetic data only.
import manifest from '../../../manifest.json';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '../../engine';
import { act as activity } from '../../engine/test-helpers';
import { AnnotationStore, MemoryStore } from '../../store/annotations';
import { finishSetup, openView, renderApp, renderWith } from './test-utils';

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

describe('navigation (design spec, "UI and screens")', () => {
  it('has three main tabs, few enough to fit a phone, with Needs data and Settings in the page header', async () => {
    await renderWith(etf);
    const main = (await screen.findByRole('tab', { name: 'Summary' })).closest('[role="tablist"]')!;
    expect(
      within(main as HTMLElement)
        .getAllByRole('tab')
        .map((t) => t.textContent),
    ).toEqual(['Summary', 'Capital gains', 'Income']);
    expect(screen.getByRole('button', { name: 'Settings' })).toBeTruthy();
    // The count is on the header button, so a missing figure is in sight on every screen.
    expect(screen.getByRole('button', { name: /^Needs data\s*\d+$/ })).toBeTruthy();
  });

  it('Capital gains holds Gains and Parcels, and remembers which was open', async () => {
    await renderWith(etf);
    fireEvent.click(await screen.findByRole('tab', { name: 'Capital gains' }));
    expect(selected('Gains')).toBe(true);
    fireEvent.click(screen.getByRole('tab', { name: 'Parcels' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Summary' }));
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

  it('Needs data and Settings, opened from the header, leave no main tab selected, and Settings holds Diagnostics', async () => {
    await renderWith(etf);
    await openView('Needs data');
    expect(screen.getByRole('button', { name: /^Needs data/ }).getAttribute('aria-current')).toBe(
      'page',
    );
    for (const name of ['Summary', 'Capital gains', 'Income']) expect(selected(name)).toBe(false);
    await openView('Settings');
    expect(selected('Settings')).toBe(true);
    fireEvent.click(screen.getByRole('tab', { name: 'Diagnostics' }));
    expect(await screen.findByText('Type / subtype')).toBeTruthy();
  });

  it('Settings reopens on Diagnostics if that was open, as the main tabs remember their view', async () => {
    await renderWith(etf);
    await openView('Settings');
    fireEvent.click(screen.getByRole('tab', { name: 'Diagnostics' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Summary' }));
    await openView('Settings');
    expect(selected('Diagnostics')).toBe(true);
  });

  it('hides the header buttons while the statement editor replaces the tabs, so they cannot change a hidden screen', async () => {
    await renderApp(); // opens the statement editor
    expect(screen.queryByRole('button', { name: /^Needs data/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: /^Needs data/ })).toBeTruthy();
  });

  it('points each toggle at what it shows, keeps the main tab pointing at its panel, and names the panels opened from the header', async () => {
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

describe('the AU Reports page, its own sidebar entry (design spec, "UI and screens")', () => {
  it('opens on a report, with the reports and filters at the top in place of a page header', async () => {
    await renderWith(etf, undefined, {}, 'reports');
    const performance = await screen.findByRole('button', { name: 'Performance' });
    expect(performance.getAttribute('aria-pressed')).toBe('true');
    // No tab names the panel here, so it carries its own name for screen readers.
    expect(screen.getByRole('tabpanel', { name: 'Reports' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Performance chart' })).toBeTruthy();
    expect(screen.queryByText(/Reports on your holdings and income/)).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Summary' })).toBeNull();
    // One row holds both: which report, then what it covers.
    const toolbar = screen.getByRole('toolbar');
    expect(within(toolbar).getByRole('button', { name: 'Performance' })).toBeTruthy();
    expect(within(toolbar).getByRole('button', { name: 'Account' })).toBeTruthy();
    // A single taxpayer is not a choice, so it takes no room here.
    expect(screen.queryByLabelText('Taxpayer')).toBeNull();
  });

  it('only reports: no Settings or Needs data, and no fields to fill in on any report', async () => {
    await renderWith(etf, undefined, {}, 'reports');
    for (const name of [
      'Performance',
      'Taxable income',
      'Sold securities',
      'Unrealised CGT',
      'Tax agent files',
    ]) {
      fireEvent.click(await screen.findByRole('button', { name }));
      expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull();
      expect(screen.queryByRole('button', { name: /^Needs data/ })).toBeNull();
      expect(screen.queryAllByRole('textbox')).toEqual([]);
      expect(screen.queryAllByRole('checkbox')).toEqual([]);
      // The disclaimer stays on every report (CLAUDE.md, "Not tax advice").
      expect(screen.getByText(/^Not tax or financial advice\. Check every figure/)).toBeTruthy();
    }
  });

  it('says how many items need data, and opens them in AU Investor', async () => {
    const opened: string[] = [];
    await renderWith(
      etf,
      undefined,
      { openInvestor: async () => void opened.push('investor') },
      'reports',
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Open in AU Investor' }));
    expect(opened).toEqual(['investor']);
    // Wealthfolio then shows AU Investor, which opens on Needs data this once.
    cleanup();
    await renderWith(etf);
    expect(await screen.findByRole('tabpanel', { name: 'Needs data' })).toBeTruthy();
    cleanup();
    await renderWith(etf);
    expect(await screen.findByRole('tabpanel', { name: 'Summary' })).toBeTruthy();
  });

  it('goes on to AU Investor after a first run: whose the accounts are, then Settings, without asking to accept twice', async () => {
    const kept = new MemoryStore();
    const store = new AnnotationStore(kept);
    let acceptedWhenOpened: unknown;
    const opened = vi.fn(async () => {
      acceptedWhenOpened = await store.loadAck();
    });
    await renderWith(etf, undefined, { store, openInvestor: opened }, 'reports');
    fireEvent.click(await screen.findByRole('button', { name: 'I agree' }));
    await waitFor(() => expect(opened).toHaveBeenCalledTimes(1));
    expect(acceptedWhenOpened).toBeTruthy();
    cleanup();
    await renderWith(etf, undefined, { store });
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm accounts' }));
    expect(await screen.findByRole('tabpanel', { name: 'Settings' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'I agree' })).toBeNull();
  });

  it('does not open Settings after a first run once the user has left the page', async () => {
    const store = new AnnotationStore(new MemoryStore());
    const opened = vi.fn(async () => undefined);
    await renderWith(etf, undefined, { store, openInvestor: opened }, 'reports');
    // Hold up the reload that follows accepting the notice.
    const agree = await screen.findByRole('button', { name: 'I agree' });
    const loadAck = store.loadAck.bind(store);
    let finish = () => {};
    const held = new Promise<void>((resolve) => (finish = resolve));
    const reload = vi.spyOn(store, 'loadAck').mockImplementation(async () => {
      await held;
      return loadAck();
    });
    fireEvent.click(agree);
    await waitFor(() => expect(reload).toHaveBeenCalled());
    cleanup();
    finish();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(opened).not.toHaveBeenCalled();
  });

  it('stays on the reports after a new notice is accepted when settings are already saved', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await finishSetup(store);
    const opened = vi.fn(async () => undefined);
    await renderWith(etf, undefined, { store, openInvestor: opened }, 'reports');
    fireEvent.click(await screen.findByRole('button', { name: 'I agree' }));
    expect(await screen.findByRole('button', { name: 'Performance' })).toBeTruthy();
    expect(opened).not.toHaveBeenCalled();
  });

  it('has an address no other entry starts with, so Wealthfolio highlights one entry at a time', () => {
    const paths = manifest.contributes.routes.map((r) => `${r.path}/`);
    expect(paths.every((p) => p !== '/' && p !== 'undefined/')).toBe(true);
    for (const a of paths) for (const b of paths) if (a !== b) expect(a.startsWith(b)).toBe(false);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('is declared in the manifest with the route id the add-on registers', () => {
    const route = manifest.contributes.routes.find((r) => r.id === 'au-investor-reports');
    expect(route?.path).toBe('reports');
    expect(manifest.contributes.links.sidebar.map((l) => [l.label, l.route])).toEqual([
      ['AU Investor', 'au-investor-toolkit'],
      ['AU Reports', 'au-investor-reports'],
    ]);
  });
});
