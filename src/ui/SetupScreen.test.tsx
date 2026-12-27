// @vitest-environment jsdom
// Whose accounts are these: each situation in the design spec's "Order of use" matrix. Synthetic
// fixtures only (CLAUDE.md, "Data privacy").
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  addTaxpayer,
  assignAccount,
  confirmAccounts,
  defaultSettings,
  lockMatching,
} from '../engine';
import type { Settings } from '../engine';
import { buy, sell } from '../engine/test-helpers';
import type { DataAdapter, PortfolioData } from '../sdk/adapter';
import { AnnotationStore, MemoryStore } from '../store/annotations';
import { DISCLAIMER_VERSION } from './shared/bits';
import { openView, renderWith, select, selected } from './shared/test-utils'; // also cleanup after each test

const BROKER = { id: 'acc1', name: 'Broker' };
const NEW = { id: 'acc2', name: 'New broker' };
const old = [buy('2024-01-10', 100, 10, { id: 'b1' }), sell('2025-08-01', 10, 15, { id: 's1' })];
const added = buy('2025-09-01', 10, 10, { id: 'b2', accountId: 'acc2' });
const { settings: withSam, id: sam } = addTaxpayer(defaultSettings(['acc1']), 'Sam');

/** Opens the add-on as saved: `accepted` when the notice was accepted before. */
const open = async (o: {
  accounts: { id: string; name: string }[];
  activities?: typeof old;
  settings?: Settings;
  accepted?: boolean;
  extra?: Partial<DataAdapter>;
}) => {
  const store = new AnnotationStore(new MemoryStore());
  if (o.accepted !== false)
    await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
  if (o.settings) await store.saveSettings(o.settings);
  await renderWith(o.activities ?? [], undefined, { store, ...o.extra }, 'summary', {
    accounts: o.accounts as PortfolioData['accounts'],
  });
  const saved = () => store.loadSettings();
  const owner = async (id: string) =>
    (await saved())?.accounts.find((a) => a.accountId === id)?.taxpayerId;
  return { store, saved, owner };
};
const asks = () => screen.findByText('Whose accounts are these?');
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('a new add-on', () => {
  it('on a new Wealthfolio with no accounts asks nothing', async () => {
    await open({ accounts: [], accepted: false });
    fireEvent.click(await screen.findByRole('button', { name: 'I agree' }));
    expect(await screen.findByRole('tabpanel', { name: 'Settings' })).toBeTruthy();
    expect(screen.queryByText('Whose accounts are these?')).toBeNull();
  });

  it('on a Wealthfolio in use asks after the notice, before any figure, and one click confirms', async () => {
    const { saved } = await open({ accounts: [BROKER], activities: old, accepted: false });
    fireEvent.click(await screen.findByRole('button', { name: 'I agree' }));
    await asks();
    expect(screen.queryByRole('tab', { name: 'Income' })).toBeNull();
    press('Confirm accounts');
    expect(await screen.findByRole('tabpanel', { name: 'Settings' })).toBeTruthy();
    expect((await saved())?.confirmedAccounts).toEqual(['acc1']);
  });

  it('takes someone else’s account: a person is added, given it, and the rest confirmed', async () => {
    const { saved, owner } = await open({
      accounts: [BROKER, NEW],
      activities: [...old, added],
    });
    await asks();
    press('Some are someone else’s');
    fireEvent.click(await screen.findByRole('button', { name: 'Add taxpayer' }));
    expect(await screen.findByText(/No accounts yet for Taxpayer 2\./)).toBeTruthy();
    await select('Taxpayer for New broker', 'Taxpayer 2');
    await waitFor(async () => expect(await owner('acc2')).not.toBe('default'));
    // Still on the setup screen until the whole list is confirmed.
    await asks();
    expect((await saved())?.confirmedAccounts).toBeUndefined();
    press('Confirm accounts');
    await waitFor(async () => expect((await saved())?.confirmedAccounts).toEqual(['acc1', 'acc2']));
  });

  it('can’t be confirmed while a move that affects past sales waits for an answer', async () => {
    await open({ accounts: [BROKER], activities: old, settings: withSam });
    await asks();
    await select('Taxpayer for Broker', 'Sam');
    await screen.findByText(/^This moves Broker/);
    const confirm = () =>
      screen.getByRole('button', { name: 'Confirm accounts' }) as HTMLButtonElement;
    expect(confirm().disabled).toBe(true);
    press('Cancel');
    await waitFor(() => expect(confirm().disabled).toBe(false));
  });

  it('can’t be confirmed while removing a person waits for an answer', async () => {
    const { saved } = await open({
      accounts: [BROKER],
      activities: old,
      settings: assignAccount(withSam, 'acc1', sam),
    });
    await asks();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[1]!);
    await screen.findByText(/^This moves Sam’s accounts/);
    const confirm = () =>
      screen.getByRole('button', { name: 'Confirm accounts' }) as HTMLButtonElement;
    expect(confirm().disabled).toBe(true);
    press('Remove taxpayer');
    await waitFor(async () => expect((await saved())?.taxpayers).toHaveLength(1));
    await waitFor(() => expect(confirm().disabled).toBe(false));
  });

  it('isn’t confirmed when a move still being saved then fails, which stays on screen', async () => {
    const { store, saved, owner } = await open({ accounts: [BROKER], settings: withSam });
    await asks();
    let fail = () => {};
    const held = new Promise<void>((_, reject) => (fail = () => reject(new Error('disk full'))));
    const write = vi.spyOn(store, 'saveSettings').mockImplementationOnce(() => held);
    await select('Taxpayer for Broker', 'Sam');
    await waitFor(() => expect(write).toHaveBeenCalled());
    press('Confirm accounts');
    fail();
    expect(await screen.findByText(/disk full/)).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(write).toHaveBeenCalledTimes(1);
    expect(await owner('acc1')).toBe('default');
    expect((await saved())?.confirmedAccounts).toBeUndefined();
  });

  const confirmButton = () =>
    screen.getByRole('button', { name: 'Confirm accounts' }) as HTMLButtonElement;
  const rename = (to: string) => {
    const name = screen.getAllByLabelText('Taxpayer name')[1]!;
    fireEvent.change(name, { target: { value: to } });
    fireEvent.blur(name);
  };

  it('can’t be confirmed after a change failed until the user says the list is right, whatever is saved next', async () => {
    const { store, saved } = await open({ accounts: [BROKER], settings: withSam });
    await asks();
    vi.spyOn(store, 'saveSettings').mockRejectedValueOnce(new Error('disk full'));
    await select('Taxpayer for Broker', 'Sam');
    expect(await screen.findByText(/A change below failed to save/)).toBeTruthy();
    expect(confirmButton().disabled).toBe(true);
    // Another change that saves doesn't make up for the one that didn't.
    rename('Alex');
    await waitFor(async () => expect((await saved())?.taxpayers[1]?.name).toBe('Alex'));
    expect(confirmButton().disabled).toBe(true);
    press('The list is right');
    expect(screen.queryByText(/A change below failed to save/)).toBeNull();
    press('Confirm accounts');
    await waitFor(async () => expect((await saved())?.confirmedAccounts).toEqual(['acc1']));
  });

  it('isn’t confirmed by a double press when the change being saved then fails', async () => {
    const { store, saved } = await open({ accounts: [BROKER], settings: withSam });
    await asks();
    let fail = () => {};
    const held = new Promise<void>((_, reject) => (fail = () => reject(new Error('disk full'))));
    const write = vi.spyOn(store, 'saveSettings').mockImplementationOnce(() => held);
    rename('Alex');
    await waitFor(() => expect(write).toHaveBeenCalled());
    press('Confirm accounts');
    press('Confirm accounts');
    fail();
    expect(await screen.findByText(/A change below failed to save/)).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(write).toHaveBeenCalledTimes(1);
    expect((await saved())?.confirmedAccounts).toBeUndefined();
  });

  it('isn’t confirmed by saying the list is right while an earlier press still waits', async () => {
    const { store, saved } = await open({ accounts: [BROKER], settings: withSam });
    await asks();
    let finish = () => {};
    const held = new Promise<void>((resolve) => (finish = resolve));
    const write = vi
      .spyOn(store, 'saveSettings')
      .mockRejectedValueOnce(new Error('disk full'))
      .mockImplementationOnce(() => held);
    rename('Alex');
    rename('Alexis');
    press('Confirm accounts');
    fireEvent.click(await screen.findByRole('button', { name: 'The list is right' }));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    finish();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(write).toHaveBeenCalledTimes(2);
    expect((await saved())?.confirmedAccounts).toBeUndefined();
  });

  it('shows the list as stored after a change fails, when it was written all the same', async () => {
    const { store } = await open({ accounts: [BROKER], settings: withSam });
    await asks();
    const write = store.saveSettings.bind(store);
    vi.spyOn(store, 'saveSettings').mockImplementationOnce(async (s) => {
      await write(s);
      throw new Error('timed out');
    });
    await select('Taxpayer for Broker', 'Sam');
    await screen.findByText(/A change below failed to save/);
    await waitFor(() =>
      expect(screen.getByLabelText('Taxpayer for Broker').textContent).toContain('Sam'),
    );
  });

  it('can’t be changed while it is being confirmed', async () => {
    const { store } = await open({ accounts: [BROKER], activities: old, settings: withSam });
    await asks();
    let fail = () => {};
    const held = new Promise<void>((_, reject) => (fail = () => reject(new Error('disk full'))));
    const write = vi.spyOn(store, 'saveSettings').mockImplementationOnce(() => held);
    press('Confirm accounts');
    await waitFor(() => expect(write).toHaveBeenCalled());
    const owner = screen.getByLabelText('Taxpayer for Broker');
    const name = screen.getAllByLabelText('Taxpayer name')[1]!;
    expect([owner, name, confirmButton()].map((x) => x.matches(':disabled'))).toEqual([
      true,
      true,
      true,
    ]);
    fail();
    await screen.findByText(/disk full/);
    expect(owner.matches(':disabled')).toBe(false);
  });

  it('can be used again if another device’s settings replace it as it is confirmed', async () => {
    const { store } = await open({ accounts: [BROKER], activities: old, settings: withSam });
    await asks();
    const write = store.saveSettings.bind(store);
    const save = vi.spyOn(store, 'saveSettings').mockImplementationOnce(async (s) => {
      await write(s);
      await write(withSam);
    });
    press('Confirm accounts');
    await waitFor(() => expect(save).toHaveBeenCalled());
    await waitFor(() => expect(confirmButton().matches(':disabled')).toBe(false));
    press('Confirm accounts');
    expect(await screen.findByRole('tab', { name: 'Capital gains' })).toBeTruthy();
  });

  it('isn’t confirmed with an owner another device changed, until the new list is seen', async () => {
    const { store, saved } = await open({ accounts: [BROKER], settings: withSam });
    await asks();
    await store.saveSettings(assignAccount(withSam, 'acc1', sam));
    press('Confirm accounts');
    expect(await screen.findByText(/The list changed meanwhile/)).toBeTruthy();
    expect((await saved())?.confirmedAccounts).toBeUndefined();
    await waitFor(() => expect(selected('Taxpayer for Broker')).toBe('Sam'));
    await waitFor(() => expect(confirmButton().matches(':disabled')).toBe(false));
    press('Confirm accounts');
    await waitFor(async () => expect((await saved())?.confirmedAccounts).toEqual(['acc1']));
  });

  it('can be confirmed only once a move just made is saved and shown', async () => {
    const { store, saved } = await open({ accounts: [BROKER], settings: withSam });
    await asks();
    let finish = () => {};
    const held = new Promise<void>((resolve) => (finish = resolve));
    const write = store.saveSettings.bind(store);
    vi.spyOn(store, 'saveSettings').mockImplementationOnce(async (s) => {
      await held;
      await write(s);
    });
    await select('Taxpayer for Broker', 'Sam');
    await waitFor(() => expect(confirmButton().disabled).toBe(true));
    finish();
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    expect(selected('Taxpayer for Broker')).toBe('Sam');
    press('Confirm accounts');
    await waitFor(async () => expect((await saved())?.confirmedAccounts).toEqual(['acc1']));
    expect(screen.queryByText(/The list changed meanwhile/)).toBeNull();
  });

  it('isn’t confirmed with an owner that another device changed after the press', async () => {
    let updated = () => {};
    const { store, saved } = await open({
      accounts: [BROKER],
      settings: withSam,
      extra: {
        onPortfolioUpdated: async (cb) => {
          updated = cb;
          return () => undefined;
        },
      },
    });
    await asks();
    let finish = () => {};
    const held = new Promise<void>((resolve) => (finish = resolve));
    const write = store.saveSettings.bind(store);
    const save = vi.spyOn(store, 'saveSettings').mockImplementationOnce(() => held);
    rename('Alex');
    await waitFor(() => expect(save).toHaveBeenCalled());
    press('Confirm accounts');
    // The new owner arrives, and is drawn, while the press waits for the name to save.
    await write(assignAccount(withSam, 'acc1', sam));
    updated();
    await waitFor(() => expect(selected('Taxpayer for Broker')).toBe('Sam'));
    finish();
    expect(await screen.findByText(/The list changed meanwhile/)).toBeTruthy();
    expect((await saved())?.confirmedAccounts).toBeUndefined();
  });

  it('isn’t confirmed while an unlock fails to save', async () => {
    const at = '2026-12-01T00:00:00Z';
    const { store, saved } = await open({
      accounts: [BROKER],
      activities: old,
      settings: lockMatching(withSam, 'default', '2026-06-30', at, old),
    });
    await asks();
    vi.spyOn(store, 'saveSettings').mockRejectedValueOnce(new Error('disk full'));
    press('Unlock');
    fireEvent.click((await screen.findAllByRole('button', { name: /^Unlock/ })).at(-1)!);
    press('Confirm accounts');
    expect(await screen.findByText(/A change below failed to save/)).toBeTruthy();
    expect(confirmButton().disabled).toBe(true);
    expect((await saved())?.confirmedAccounts).toBeUndefined();
  });

  it('isn’t confirmed when a move is asked about while an earlier change is still saving', async () => {
    const { store, saved } = await open({
      accounts: [BROKER],
      activities: old,
      settings: withSam,
    });
    await asks();
    let finish = () => {};
    const held = new Promise<void>((resolve) => (finish = resolve));
    const write = vi.spyOn(store, 'saveSettings').mockImplementationOnce(() => held);
    const name = screen.getAllByLabelText('Taxpayer name')[1]!;
    fireEvent.change(name, { target: { value: 'Alex' } });
    fireEvent.blur(name);
    await waitFor(() => expect(write).toHaveBeenCalled());
    press('Confirm accounts');
    await select('Taxpayer for Broker', 'Sam');
    await screen.findByText(/^This moves Broker/);
    finish();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(write).toHaveBeenCalledTimes(1);
    expect((await saved())?.confirmedAccounts).toBeUndefined();
    expect(screen.getByText(/^This moves Broker/)).toBeTruthy();
  });

  it('is confirmed in one press straight after typing a name, which is saved first', async () => {
    const { saved } = await open({ accounts: [BROKER], settings: withSam });
    await asks();
    const name = screen.getAllByLabelText('Taxpayer name')[1]!;
    fireEvent.change(name, { target: { value: 'Alex' } });
    // Pressing the button leaves the box first, which saves the name.
    fireEvent.blur(name);
    const confirm = screen.getByRole('button', { name: 'Confirm accounts' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(async () => expect((await saved())?.confirmedAccounts).toEqual(['acc1']));
    expect((await saved())?.taxpayers[1]?.name).toBe('Alex');
  });

  it('shows Locking past sales when a lock arrives from another device', async () => {
    let updated = () => {};
    const { store } = await open({
      accounts: [BROKER],
      activities: old,
      settings: withSam,
      extra: {
        onPortfolioUpdated: async (cb) => {
          updated = cb;
          return () => undefined;
        },
      },
    });
    await asks();
    expect(screen.queryByText('Locking past sales')).toBeNull();
    const at = '2026-12-01T00:00:00Z';
    await store.saveSettings(lockMatching(withSam, 'default', '2026-06-30', at, old));
    updated();
    expect(await screen.findByText('Locking past sales')).toBeTruthy();
  });
});

describe('an add-on already in use', () => {
  const inUse = confirmAccounts(defaultSettings(['acc1']), ['acc1']);

  it('from before it asked shows the choices already made once, then not again', async () => {
    const { store, owner } = await open({
      accounts: [BROKER],
      activities: old,
      settings: assignAccount(withSam, 'acc1', sam),
    });
    await asks();
    expect(selected('Taxpayer for Broker')).toBe('Sam');
    press('Confirm accounts');
    await screen.findByRole('tab', { name: 'Income' });
    expect(await owner('acc1')).toBe(sam);
    cleanup();
    await renderWith(old, undefined, { store });
    await screen.findByRole('tab', { name: 'Income' });
    expect(screen.queryByText('Whose accounts are these?')).toBeNull();
  });

  it('from before it asked, with a locked year, can unlock it there to correct the list', async () => {
    const at = '2026-12-01T00:00:00Z';
    const { owner, saved } = await open({
      accounts: [BROKER],
      activities: old,
      settings: lockMatching(withSam, 'default', '2026-06-30', at, old),
    });
    await asks();
    await select('Taxpayer for Broker', 'Sam');
    expect(await screen.findByText(/are locked\. Unlock them in Locking past sales/)).toBeTruthy();
    press('Unlock');
    // Confirmed first, as in Settings.
    fireEvent.click((await screen.findAllByRole('button', { name: /^Unlock/ })).at(-1)!);
    await screen.findByText('Nothing is locked.');
    await select('Taxpayer for Broker', 'Sam');
    fireEvent.click(await screen.findByRole('button', { name: 'Move account' }));
    await waitFor(async () => expect(await owner('acc1')).toBe(sam));
    // The refused move is a change that failed, so the list is checked first.
    press('The list is right');
    press('Confirm accounts');
    await waitFor(async () => expect((await saved())?.confirmedAccounts).toEqual(['acc1']));
  });

  it('asks about an account added later in Needs data, and confirming it in Settings settles it', async () => {
    const { saved } = await open({
      accounts: [BROKER, NEW],
      activities: [...old, added],
      settings: inUse,
    });
    await openView('Needs data');
    fireEvent.click(await screen.findByText('New accounts: say whose tax return they belong to'));
    expect(await screen.findByText('New broker')).toBeTruthy();
    press('Choose in Settings');
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm New broker' }));
    await waitFor(async () => expect((await saved())?.confirmedAccounts).toEqual(['acc1', 'acc2']));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Confirm New broker' })).toBeNull(),
    );
  });

  it('with several taxpayers, asks whichever one is shown, as it could be theirs', async () => {
    await open({
      accounts: [BROKER, NEW],
      activities: [...old, added],
      settings: confirmAccounts(withSam, ['acc1']),
    });
    await openView('Needs data');
    const title = 'Accounts that may be in the wrong person’s tax return';
    expect(await screen.findByText(title)).toBeTruthy();
    // Needs data is for everyone: whoever is chosen on the other tabs makes no difference.
    await openView('Summary');
    await select('Taxpayer', 'Sam');
    await openView('Needs data');
    expect(await screen.findByText(title)).toBeTruthy();
  });
});

describe('a sale of an account added later, with several taxpayers', () => {
  it('is Needs review in the preview of its parcels, as in Capital gains', async () => {
    const inNew = { accountId: 'acc2' };
    const trades = [
      buy('2024-01-10', 100, 10, { id: 'n1', ...inNew }),
      sell('2025-08-01', 10, 15, { id: 'n2', ...inNew }),
    ];
    const preview = async (confirmed: string[], base = withSam) => {
      await open({
        accounts: [BROKER, NEW],
        activities: trades,
        settings: confirmAccounts(base, confirmed),
      });
      fireEvent.click(await screen.findByRole('tab', { name: 'Capital gains' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Parcels sold' }));
      await screen.findByLabelText('Parcels for this sale');
      return within(screen.getByRole('dialog')).queryAllByText('Needs review');
    };
    const [chip] = await preview(['acc1']);
    // Going to the fix closes the sheet, so not while a choice in it isn't saved.
    fireEvent.click(chip!);
    expect(await screen.findByRole('button', { name: 'Choose in Settings' })).toBeTruthy();
    fireEvent.click(chip!);
    await select('Parcels for this sale', 'Last in, first out');
    fireEvent.click(within(screen.getByRole('dialog')).getAllByText('Needs review')[0]!);
    expect(await screen.findByText(/Save the parcels first/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Choose in Settings' })).toBeNull();
    cleanup();
    // A locked sale can't be saved, so trying another method there loses nothing.
    const at = '2026-12-01T00:00:00Z';
    await preview(['acc1'], lockMatching(withSam, 'default', '2026-06-30', at, trades));
    await select('Parcels for this sale', 'Last in, first out');
    fireEvent.click(within(screen.getByRole('dialog')).getAllByText('Needs review')[0]!);
    expect(await screen.findByRole('button', { name: 'Choose in Settings' })).toBeTruthy();
    cleanup();
    expect(await preview(['acc1', 'acc2'])).toHaveLength(0);
  });
});
