// @vitest-environment jsdom
// Settings → Taxpayers and Accounts: changing who an account belongs to, or a taxpayer's type,
// corrects the whole history (design spec, "Taxpayers and filters"). Synthetic fixtures only.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  addTaxpayer,
  assignAccount,
  confirmAccounts,
  defaultSettings,
  lockMatching,
} from '../../engine';
import type { Settings } from '../../engine';
import { buy, sell } from '../../engine/test-helpers';
import type { DataAdapter, PortfolioData } from '../../sdk/adapter';
import { openView, renderWith, select, selected, underRow } from '../shared/test-utils'; // also cleanup after each test

const activities = [
  buy('2020-01-10', 100, 4, { id: 'b1' }),
  sell('2024-03-01', 10, 10, { id: 's1' }),
  sell('2024-04-01', 10, 10, { id: 's2' }),
  sell('2025-03-01', 10, 10, { id: 's3' }),
];
const accounts = [
  { id: 'acc1', name: 'Broker' },
  { id: 'acc2', name: 'New broker' },
] as PortfolioData['accounts'];
const { settings: two, id: sam } = addTaxpayer(defaultSettings(['acc1', 'acc2']), 'Sam');
const SALES = '2 in FY 2023/24, 1 in FY 2024/25';

const open = async (
  settings: Settings = two,
  acts = activities,
  extra: Partial<DataAdapter> = {},
) => {
  const r = await renderWith(acts, (s) => s.saveSettings(settings), extra, 'summary', { accounts });
  await openView('Settings');
  await screen.findByLabelText('Taxpayer for Broker');
  const stored = async () => (await r.store.loadSettings())!;
  const owner = async (id: string) =>
    (await stored()).accounts.find((a) => a.accountId === id)?.taxpayerId;
  return { ...r, stored, owner };
};
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('changing who an account belongs to', () => {
  it('lists the past sales that move and saves once confirmed', async () => {
    const { owner } = await open();
    await select('Taxpayer for Broker', 'Sam');
    const ask = await screen.findByText(/^This moves Broker, with its whole history, to Sam’s/);
    expect(ask.textContent).toContain(`Past sales affected: ${SALES}.`);
    expect(await owner('acc1')).toBe('default');
    press('Move account');
    await waitFor(async () => expect(await owner('acc1')).toBe(sam));
    expect(screen.queryByText(/^This moves Broker/)).toBeNull();
  });

  it('changes nothing when cancelled', async () => {
    const { owner } = await open();
    await select('Taxpayer for Broker', 'Sam');
    await screen.findByText(/^This moves Broker/);
    press('Cancel');
    expect(screen.queryByText(/^This moves Broker/)).toBeNull();
    expect(selected('Taxpayer for Broker')).toBe('Me');
    expect(await owner('acc1')).toBe('default');
  });

  it('saves at once for an account with no past sales, as when setting up', async () => {
    const { owner } = await open();
    await select('Taxpayer for New broker', 'Sam');
    await waitFor(async () => expect(await owner('acc2')).toBe(sam));
    expect(screen.queryByRole('button', { name: 'Move account' })).toBeNull();
  });

  it('lists the past sales affected when the account is in no tax return', async () => {
    await open();
    await select('Taxpayer for Broker', 'Not included in any tax return');
    expect(await screen.findByText(/^This leaves Broker/)).toHaveProperty(
      'textContent',
      expect.stringContaining(`Past sales affected: ${SALES}.`),
    );
  });

  it('is refused while its taxpayer has locked sales', async () => {
    const lock = lockMatching(two, 'default', '2024-06-30', '2026-12-27T00:00:00Z', activities);
    const { owner } = await open(lock);
    await select('Taxpayer for Broker', 'Sam');
    await screen.findByText(/are locked\. Unlock them/);
    expect(underRow(screen.getByLabelText('Taxpayer for Broker'))).toMatch(
      /^Could not save: .*lock/,
    );
    await waitFor(() => expect(selected('Taxpayer for Broker')).toBe('Me'));
    expect(await owner('acc1')).toBe('default');
  });

  it('asks under the account’s row, whose box shows the new choice until cancelled', async () => {
    const { owner } = await open();
    await select('Taxpayer for Broker', 'Sam');
    await screen.findByText(/^This moves Broker/);
    expect(underRow(screen.getByLabelText('Taxpayer for Broker'))).toMatch(/^This moves Broker/);
    expect(underRow(screen.getByLabelText('Taxpayer for New broker'))).toBe('');
    expect(selected('Taxpayer for Broker')).toBe('Sam');
    press('Cancel');
    expect(selected('Taxpayer for Broker')).toBe('Me');
    // Choosing the saved one again is the same as Cancel, and saves nothing.
    await select('Taxpayer for Broker', 'Sam');
    await screen.findByText(/^This moves Broker/);
    await select('Taxpayer for Broker', 'Me');
    expect(screen.queryByText(/^This moves Broker/)).toBeNull();
    expect(selected('Taxpayer for Broker')).toBe('Me');
    expect(await owner('acc1')).toBe('default');
  });

  it('moves the question to the row changed last, and the first shows what is saved', async () => {
    const more = [...activities, sell('2025-04-01', 5, 10, { id: 's4', accountId: 'acc2' })];
    await open(two, more);
    await select('Taxpayer for Broker', 'Sam');
    await screen.findByText(/^This moves Broker/);
    await select('Taxpayer for New broker', 'Sam');
    await screen.findByText(/^This moves New broker/);
    expect(screen.getAllByRole('button', { name: 'Move account' })).toHaveLength(1);
    expect(underRow(screen.getByLabelText('Taxpayer for New broker'))).toMatch(/^This moves New/);
    expect(selected('Taxpayer for Broker')).toBe('Me');
  });

  it('shows the new choice until the screen has the saved one', async () => {
    const { store } = await open();
    await select('Taxpayer for Broker', 'Sam');
    await screen.findByText(/^This moves Broker/);
    const write = store.saveSettings.bind(store);
    let finish = () => {};
    const held = new Promise<void>((resolve) => (finish = resolve));
    vi.spyOn(store, 'saveSettings').mockImplementationOnce(async (s) => {
      await held;
      await write(s);
    });
    const seen = new Set<string | null>();
    const watch = new MutationObserver(() => seen.add(selected('Taxpayer for Broker')));
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    press('Move account');
    finish();
    await waitFor(() => expect(screen.queryByText(/^This moves Broker/)).toBeNull());
    await waitFor(async () =>
      expect((await store.loadSettings())!.accounts[0]!.taxpayerId).toBe(sam),
    );
    watch.disconnect();
    expect([...seen]).toEqual(['Sam']);
  });

  it('is refused if the new taxpayer was removed before it was confirmed', async () => {
    const { owner, stored } = await open();
    await select('Taxpayer for Broker', 'Sam');
    await screen.findByText(/^This moves Broker/);
    // Sam has no sales, so is removed at once.
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[1]!);
    expect(await screen.findByText('This change can no longer be saved.')).toBeTruthy();
    press('Move account');
    expect(await screen.findByText(/taxpayer no longer exists/)).toBeTruthy();
    expect((await stored()).taxpayers).toHaveLength(1);
    expect(await owner('acc1')).toBe('default');
  });

  it('is refused if the new taxpayer was removed and another added before it was confirmed', async () => {
    const { owner, stored } = await open();
    await select('Taxpayer for Broker', 'Sam');
    await screen.findByText(/^This moves Broker/);
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[1]!);
    await waitFor(async () => expect((await stored()).taxpayers).toHaveLength(1));
    press('Add taxpayer');
    await waitFor(async () => expect((await stored()).taxpayers).toHaveLength(2));
    press('Move account');
    expect(await screen.findByText(/taxpayer no longer exists/)).toBeTruthy();
    expect(await owner('acc1')).toBe('default');
  });

  it('works for someone being renamed, whether the name is still saving or the move waits', async () => {
    const { store, owner, stored } = await open();
    const rename = (to: string) => {
      const name = screen.getAllByLabelText('Taxpayer name')[1]!;
      fireEvent.change(name, { target: { value: to } });
      fireEvent.blur(name);
    };
    const write = store.saveSettings.bind(store);
    let finish = () => {};
    const held = new Promise<void>((resolve) => (finish = resolve));
    vi.spyOn(store, 'saveSettings').mockImplementationOnce(async (s) => {
      await held;
      await write(s);
    });
    rename('Alex');
    await select('Taxpayer for New broker', 'Sam');
    finish();
    await waitFor(async () => expect(await owner('acc2')).toBe(sam));
    await select('Taxpayer for Broker', 'Alex');
    await screen.findByText(/^This moves Broker/);
    rename('Alexis');
    await waitFor(async () => expect((await stored()).taxpayers[1]!.name).toBe('Alexis'));
    press('Move account');
    await waitFor(async () => expect(await owner('acc1')).toBe(sam));
  });

  it('asks again when a past sale arrives while the move is being saved', async () => {
    const acts = [...activities];
    let updated = () => {};
    const { store, owner } = await open(two, acts, {
      onPortfolioUpdated: async (cb) => {
        updated = cb;
        return () => undefined;
      },
    });
    await select('Taxpayer for Broker', 'Sam');
    await screen.findByText(/^This moves Broker/);
    const read = store.loadSettings.bind(store);
    let finish = () => {};
    const held = new Promise<void>((resolve) => (finish = resolve));
    const load = vi.spyOn(store, 'loadSettings').mockImplementationOnce(async () => {
      await held;
      return read();
    });
    press('Move account');
    await waitFor(() => expect(load).toHaveBeenCalled());
    acts.push(sell('2025-04-01', 5, 10, { id: 's9' }));
    updated();
    await screen.findByText(/2 in FY 2024\/25/);
    finish();
    expect(await screen.findByText(/past sales this changes are different now/)).toBeTruthy();
    expect(await owner('acc1')).toBe('default');
  });

  it('keeps the question about a second move when the first finishes saving', async () => {
    const more = [...activities, sell('2025-04-01', 5, 10, { id: 's4', accountId: 'acc2' })];
    const { store, owner } = await open(two, more);
    await select('Taxpayer for Broker', 'Sam');
    await screen.findByText(/^This moves Broker/);
    const write = store.saveSettings.bind(store);
    let finish = () => {};
    const held = new Promise<void>((resolve) => (finish = resolve));
    const save = vi.spyOn(store, 'saveSettings').mockImplementationOnce(async (s) => {
      await held;
      await write(s);
    });
    press('Move account');
    await waitFor(() => expect(save).toHaveBeenCalled());
    await select('Taxpayer for New broker', 'Sam');
    await screen.findByText(/^This moves New broker/);
    // Still being saved, so its box keeps the new choice.
    expect(selected('Taxpayer for Broker')).toBe('Sam');
    finish();
    await waitFor(() => expect(selected('Taxpayer for Broker')).toBe('Sam'));
    expect(screen.getByText(/^This moves New broker/)).toBeTruthy();
    press('Move account');
    await waitFor(async () => expect(await owner('acc2')).toBe(sam));
  });
});

describe('a restore while Accounts is open', () => {
  it('drops a move that waits, whose taxpayer’s id can be someone else’s in the backup', async () => {
    const { store, owner } = await open();
    const other = {
      ...two,
      taxpayers: two.taxpayers.map((t) => (t.id === sam ? { ...t, name: 'Kim' } : t)),
    };
    await store.saveSettings(other);
    const backup = JSON.stringify(await store.exportBackup());
    await store.saveSettings(two);
    await select('Taxpayer for Broker', 'Sam');
    await screen.findByText(/^This moves Broker/);
    const file = new File([backup], 'backup.json', { type: 'application/json' });
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [file] } });
    let finish = () => {};
    const held = new Promise<void>((resolve) => (finish = resolve));
    const read = store.importBackup.bind(store);
    vi.spyOn(store, 'importBackup').mockImplementationOnce(async (text) => {
      await held;
      return read(text);
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Replace with backup' }));
    // Nor can another be started until what was restored is shown.
    await waitFor(() =>
      expect(screen.getByLabelText('Taxpayer for Broker').matches(':disabled')).toBe(true),
    );
    // The restore can't be asked for twice.
    expect(screen.queryByRole('button', { name: 'Replace with backup' })).toBeNull();
    const again = screen.getByRole('button', { name: /^Restore from file/ });
    expect(again.matches(':disabled')).toBe(true);
    finish();
    await screen.findByText(/Restored \d+ saved items/);
    expect(screen.queryByText(/^This moves Broker/)).toBeNull();
    expect(await owner('acc1')).toBe('default');
    await waitFor(() =>
      expect(screen.getByLabelText('Taxpayer for Broker').matches(':disabled')).toBe(false),
    );
    expect((screen.getAllByLabelText('Taxpayer name')[1] as HTMLInputElement).value).toBe('Kim');
  });

  it('confirms a new account straight after its taxpayer is renamed', async () => {
    const { stored } = await open(confirmAccounts(two, ['acc1']));
    const name = screen.getAllByLabelText('Taxpayer name')[0]!;
    fireEvent.change(name, { target: { value: 'Alex' } });
    fireEvent.blur(name);
    press('Confirm New broker');
    await waitFor(async () => expect((await stored()).confirmedAccounts).toEqual(['acc1', 'acc2']));
    expect((await stored()).taxpayers[0]!.name).toBe('Alex');
  });

  it('refuses to confirm one account if setup is no longer done, or its owner isn’t the one shown', async () => {
    const asked = confirmAccounts(two, ['acc1']);
    for (const stored of [two, assignAccount(asked, 'acc2', sam)]) {
      const { store } = await open(asked);
      // Settings replaced without the screen knowing yet.
      const load = vi.spyOn(store, 'loadSettings').mockResolvedValueOnce({
        ...stored,
        ...(stored !== two && { confirmedAccounts: ['acc1'] }),
      });
      press('Confirm New broker');
      expect(await screen.findByText(/accounts changed meanwhile/)).toBeTruthy();
      load.mockRestore();
      expect((await store.loadSettings())?.confirmedAccounts).toEqual(['acc1']);
      cleanup();
    }
  });
});

describe('changing or removing a taxpayer', () => {
  it('a new type is for every year, so its past sales are listed first (s 115-100)', async () => {
    const { stored } = await open(defaultSettings(['acc1', 'acc2']));
    await select('Entity type', 'Company (not yet supported)');
    const ask = await screen.findByText(/for every year, not from today/);
    expect(ask.textContent).toContain(SALES);
    expect(underRow(screen.getByLabelText('Entity type'))).toMatch(/^This changes Me/);
    expect(selected('Entity type')).toBe('Company (not yet supported)');
    expect((await stored()).taxpayers[0]!.entity).toBe('individual');
    press('Change type');
    await waitFor(async () => expect((await stored()).taxpayers[0]!.entity).toBe('company'));
  });

  it('removing one with past sales says whose they become and is confirmed first', async () => {
    const { stored, owner } = await open(assignAccount(two, 'acc1', sam));
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[1]!);
    const ask = await screen.findByText(/^This moves Sam’s accounts.* to Me’s tax returns/);
    expect(ask.textContent).toContain(SALES);
    expect(underRow(screen.getAllByLabelText('Taxpayer name')[1]!)).toMatch(/^This moves Sam/);
    expect((await stored()).taxpayers).toHaveLength(2);
    press('Remove taxpayer');
    await waitFor(async () => expect((await stored()).taxpayers).toHaveLength(1));
    expect(await owner('acc1')).toBe('default');
  });
});
