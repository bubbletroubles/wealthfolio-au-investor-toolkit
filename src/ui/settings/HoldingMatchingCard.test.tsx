// @vitest-environment jsdom
// Settings: a default parcel method for one holding (design spec, "Matching sales to parcels"; TD
// 33). Synthetic fixtures only (CLAUDE.md, "Data privacy").
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { confirmAccounts, defaultSettings, lockMatching, type Settings } from '../../engine';
import { buy, sell } from '../../engine/test-helpers';
import type { DataAdapter } from '../../sdk/adapter';
import {
  dateBox,
  openView,
  renderWith,
  select,
  selected,
  setDate,
  underRow,
} from '../shared/test-utils'; // also cleanup after each test

const activities = [
  buy('2020-01-10', 100, 4, { id: 'b1' }),
  buy('2023-01-10', 100, 12, { id: 'b2' }),
  sell('2024-03-01', 50, 10, { id: 's1' }),
];
const saved: Settings = {
  ...defaultSettings(['acc1']),
  holdingMatching: [
    { taxpayerId: 'default', assetId: 'VAS', method: 'lifo', from: '2023-07-01' },
    {
      taxpayerId: 'default',
      assetId: 'VAS',
      accountId: 'acc1',
      method: 'fifo',
      from: '2025-07-01',
    },
  ],
};
const open = async (
  settings: Settings = defaultSettings(['acc1']),
  held = activities,
  extra: Partial<DataAdapter> = {},
) => {
  const r = await renderWith(held, (s) => s.saveSettings(settings), extra);
  await openView('Settings');
  const card = (await screen.findByText('Different method for a holding')).closest<HTMLElement>(
    '[data-slot="card"]',
  )!;
  return { ...r, card, methods: async () => (await r.store.loadSettings())?.holdingMatching ?? [] };
};
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('a method for one holding (TD 33 para 4)', () => {
  it('a change to a saved one asks under its row, whose box shows it until cancelled', async () => {
    const { methods, card } = await open(saved);
    const name = /^Method: VAS, .*from 2023-07-01$/;
    await select(name, 'First in, first out', card);
    await screen.findByRole('button', { name: 'Change them' });
    expect(underRow(screen.getByLabelText(name))).toMatch(/^This changes the parcels used by/);
    expect(selected(name)).toBe('First in, first out');
    press('Cancel');
    expect(selected(name)).toBe('Last in, first out');
    expect(await methods()).toEqual(saved.holdingMatching);
  });

  it('is saved for all accounts, after confirming the past sales it re-matches', async () => {
    const { methods } = await open();
    const add = screen.getByRole('button', { name: 'Add method' }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    await select('Holding', 'VAS');
    await setDate(dateBox('Applies from'), '2023-07-01');
    await select('Holding’s method', 'Last in, first out');
    press('Add method');
    expect(await screen.findByText(/1 in FY 2023\/24/)).toBeTruthy();
    expect(await methods()).toEqual([]);
    press('Change them');
    await waitFor(async () => expect(await methods()).toEqual([saved.holdingMatching![0]]));
    // Capital gains then says the sale's method is the holding's.
    await openView('Capital gains');
    expect(await screen.findByText('This holding, all accounts')).toBeTruthy();
  });

  it('can be for one account, and end by going back to the default', async () => {
    const { methods, card } = await open();
    await select('Holding', 'VAS');
    const accounts = await select('Account', undefined, card);
    expect(accounts).toEqual(['All accounts', 'Broker']);
    await select('Account', 'Broker', card);
    await select('Holding’s method', 'Back to the default');
    press('Add method');
    await waitFor(async () =>
      expect(await methods()).toMatchObject([
        { assetId: 'VAS', accountId: 'acc1', method: 'default' },
      ]),
    );
  });

  it('lists each one, which can be removed on its own', async () => {
    const { card, methods } = await open(saved);
    expect(within(card).getAllByText('VAS')).toHaveLength(2);
    press('Remove: VAS, Broker, from 2025-07-01');
    await waitFor(async () => expect(await methods()).toEqual([saved.holdingMatching![0]]));
  });

  it('can’t be changed while locked, and one from a locked date is refused', async () => {
    const { card, methods } = await open(
      lockMatching(saved, 'default', '2024-06-30', '2026-12-01T00:00:00Z', activities),
    );
    expect(within(card).getByText('Locked')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Remove: VAS, All accounts/ })).toBeNull();
    await select('Holding', 'VAS');
    await setDate(dateBox('Applies from'), '2024-06-30');
    press('Add method');
    expect(await within(card).findByText(/Sales up to 2024-06-30 are locked/)).toBeTruthy();
    expect(await methods()).toEqual(saved.holdingMatching);
  });

  it('the past sales listed follow a change made in the other card before it is confirmed', async () => {
    const own = { ...saved.holdingMatching![0]!, method: 'fifo' as const };
    const cba = [
      buy('2020-01-10', 100, 4, { id: 'c1', assetId: 'CBA', symbol: 'CBA' }),
      sell('2025-03-01', 50, 10, { id: 'c2', assetId: 'CBA', symbol: 'CBA' }),
    ];
    const { store } = await open({ ...saved, holdingMatching: [own] }, [...activities, ...cba]);
    // The portfolio default doesn't reach VAS, which has its own method.
    await setDate(dateBox('From'), '2023-07-01');
    await select('Method', 'Last in, first out');
    press('Add change');
    expect(await screen.findByText(/past sales: 1 in FY 2024\/25\./)).toBeTruthy();
    press('Remove: VAS, All accounts, from 2023-07-01');
    expect(
      await screen.findByText(/past sales: 1 in FY 2023\/24, 1 in FY 2024\/25\./),
    ).toBeTruthy();
    press('Change them');
    await waitFor(async () =>
      expect((await store.loadSettings())?.matchingDefaults).toMatchObject([{ method: 'lifo' }]),
    );
  });

  it('is refused when the past sales it changes differ from those listed (saved on another device)', async () => {
    const { store, methods } = await open();
    await select('Holding', 'VAS');
    await setDate(dateBox('Applies from'), '2023-07-01');
    await select('Holding’s method', 'Last in, first out');
    press('Add method');
    await screen.findByText(/1 in FY 2023\/24/);
    await store.saveSettings({
      ...defaultSettings(['acc1']),
      matchingDefaults: [{ taxpayerId: 'default', method: 'lifo', from: '2020-01-01' }],
    });
    press('Change them');
    expect(await screen.findByText(/different now/)).toBeTruthy();
    expect(await methods()).toEqual([]);
  });

  it('asks when the past sales it changes only show in the settings saved on another device', async () => {
    // On screen LIFO is already the default, so LIFO for VAS changes nothing.
    const lifo = { taxpayerId: 'default', method: 'lifo' as const, from: '2020-01-01' };
    const { store, methods } = await open({
      ...defaultSettings(['acc1']),
      matchingDefaults: [lifo],
    });
    await store.saveSettings(confirmAccounts(defaultSettings(['acc1']), ['acc1']));
    await select('Holding', 'VAS');
    await setDate(dateBox('Applies from'), '2023-07-01');
    await select('Holding’s method', 'Last in, first out');
    press('Add method');
    expect(await screen.findByText(/past sales: 1 in FY 2023\/24\./)).toBeTruthy();
    expect(await methods()).toEqual([]);
    press('Change them');
    await waitFor(async () => expect(await methods()).toHaveLength(1));
  });

  it('lists a sale that arrives from Wealthfolio while the change waits', async () => {
    let updated = () => {};
    const { portfolio } = await open(undefined, activities, {
      onPortfolioUpdated: async (cb) => {
        updated = cb;
        return () => undefined;
      },
    });
    await select('Holding', 'VAS');
    await setDate(dateBox('Applies from'), '2023-07-01');
    await select('Holding’s method', 'Last in, first out');
    press('Add method');
    await screen.findByText(/past sales: 1 in FY 2023\/24\./);
    portfolio.activities = [...activities, sell('2025-03-01', 10, 10, { id: 's2' })];
    updated();
    expect(
      await screen.findByText(/past sales: 1 in FY 2023\/24, 1 in FY 2024\/25\./),
    ).toBeTruthy();
  });
});
