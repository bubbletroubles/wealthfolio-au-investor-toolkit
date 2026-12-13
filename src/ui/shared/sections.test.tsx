// @vitest-environment jsdom
// How the screens are reached (design spec, "UI and screens"). Synthetic data only.
import manifest from '../../../manifest.json';
import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { act as activity } from '../../engine/test-helpers';
import { openView, renderApp, renderWith } from './test-utils';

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
  it('opens on the reports, headed AU Reports, with no main tabs', async () => {
    await renderWith(etf, undefined, {}, 'reports');
    expect(await screen.findByRole('button', { name: 'Files for your tax agent' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'AU Reports' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Summary' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back to reports' })).toBeNull();
  });

  it('opens Needs data and Settings from the header, with a button back to the reports', async () => {
    await renderWith(etf, undefined, {}, 'reports');
    await screen.findByRole('button', { name: 'Files for your tax agent' });
    await openView('Needs data');
    expect(screen.queryByRole('button', { name: 'Files for your tax agent' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to reports' }));
    expect(await screen.findByRole('button', { name: 'Files for your tax agent' })).toBeTruthy();
    await openView('Settings');
    fireEvent.click(screen.getByRole('button', { name: 'Back to reports' }));
    expect(await screen.findByRole('button', { name: 'Files for your tax agent' })).toBeTruthy();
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
