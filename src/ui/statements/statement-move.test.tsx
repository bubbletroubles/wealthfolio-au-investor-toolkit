// @vitest-environment jsdom
// A statement whose payments moved to another account, and moving it after them (design spec,
// "A statement whose payments moved"). Synthetic fixtures only.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  addTaxpayer,
  assignAccount,
  defaultSettings,
  EXCLUDED_TAXPAYER_ID,
  statementKey,
} from '../../engine';
import { act as activity, amma } from '../../engine/test-helpers';
import type { DataAdapter, PortfolioData } from '../../sdk/adapter';
import { openView, renderWith, select } from '../shared/test-utils';

const dividend = (date: string, amount: number) =>
  activity({ type: 'DIVIDEND', date, amount, assetId: 'ETF', symbol: 'ETF' });
const first = dividend('2026-01-16', 120);
const second = dividend('2026-07-16', 80);
const statement = amma([first, second], { assetId: 'ETF', amit: { excess: 10 } });
const buyIn = (accountId: string) =>
  activity({
    type: 'BUY',
    date: '2025-07-01',
    quantity: 10,
    unitPrice: 50,
    amount: 500,
    assetId: 'ETF',
    symbol: 'ETF',
    accountId,
  });
const movedActivities = [
  buyIn('acc2'),
  { ...first, accountId: 'acc2' },
  { ...second, accountId: 'acc2' },
];
const ACCOUNTS = [
  { id: 'acc1', name: 'Old broker' },
  { id: 'acc2', name: 'New broker' },
] as PortfolioData['accounts'];

const open = async (
  activities = movedActivities,
  extra: Partial<DataAdapter> = {},
  settings = defaultSettings(['acc1', 'acc2']),
  taxpayer?: string,
) => {
  const result = await renderWith(
    activities,
    async (s) => {
      await s.saveSettings(settings);
      await s.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
      await s.save(statement, 2026);
    },
    extra,
    'statements',
    { accounts: ACCOUNTS },
  );
  if (taxpayer) {
    await screen.findByRole('button', { name: /^Financial years:/ });
    await select('Taxpayer', taxpayer);
  }
  await screen.findByText('Saved under Old broker');
  const rows = screen.getAllByRole('button', { name: 'Open' });
  return { ...result, rows };
};
/** Open the statement from the row of the account its payments are now in. */
const openFromNewAccount = async (...args: Parameters<typeof open>) => {
  const result = await open(...args);
  const row = screen.getByText('Saved under Old broker').closest('tr')!;
  fireEvent.click(row.querySelector('button')!);
  await screen.findByText('Payments changed in Wealthfolio');
  return result;
};

describe('a statement whose payments moved to another account', () => {
  it('moves there with its figures, covering the same payments', async () => {
    const { store } = await openFromNewAccount();
    expect(screen.queryByText(/No payments from ETF/)).toBeNull();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Move statement to New broker' }));
    await waitFor(async () => {
      const saved = (await store.loadAll()).filter((a) => a.kind === 'distribution');
      expect(saved.map((a) => a.accountId)).toEqual(['acc2']);
    });
    const [moved] = (await store.loadAll()).filter((a) => a.kind === 'distribution');
    expect(moved).toMatchObject({ labels: statement.labels, amit: { excess: 10 } });
    expect(moved!.payments.map((p) => p.activityId)).toEqual([first.id, second.id]);
  });

  it('waits for the adjustment left in the old account to be moved', async () => {
    const left = activity({
      type: 'ADJUSTMENT',
      subtype: 'RETURN_OF_CAPITAL',
      date: '2026-06-30',
      amount: 10,
      assetId: 'ETF',
      symbol: 'ETF',
    });
    const openActivity = vi.fn(async () => undefined);
    const { store } = await openFromNewAccount([...movedActivities, left], { openActivity });
    const move = screen.getByRole('button', { name: 'Move statement to New broker' });
    expect((move as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Open in Wealthfolio' }));
    expect(openActivity).toHaveBeenCalledWith(left.id);
    expect((await store.loadAll()).map((a) => a.kind)).toEqual(['distribution']);
  });

  it('says the figures move to another tax return, when the accounts differ', async () => {
    const two = addTaxpayer(defaultSettings(['acc1', 'acc2']), 'Partner');
    const settings = assignAccount(two.settings, 'acc2', two.id);
    await openFromNewAccount(movedActivities, {}, settings, 'Partner');
    expect(screen.getByText(/New broker isn’t in the same tax return as Old broker/)).toBeTruthy();
  });

  it('says when the account they went to is in no tax return, and offers no move', async () => {
    const settings = assignAccount(defaultSettings(['acc1', 'acc2']), 'acc2', EXCLUDED_TAXPAYER_ID);
    await renderWith(
      movedActivities,
      async (s) => {
        await s.saveSettings(settings);
        await s.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
        await s.save(statement, 2026);
      },
      {},
      'statements',
      { accounts: ACCOUNTS },
    );
    const [open] = await screen.findAllByRole('button', { name: 'Open' });
    fireEvent.click(open!);
    const said = await screen.findByText(/payments it covers are/);
    expect(said.textContent).toBe(
      '2 payments it covers are now in New broker (in no tax return). Saving removes them from this statement.',
    );
    expect(screen.queryByRole('button', { name: /^Move statement/ })).toBeNull();
  });

  it('asks for the form to be reopened when the statement was saved after it opened', async () => {
    let changed = () => undefined as void;
    const { store, portfolio } = await renderWith(
      [buyIn('acc1'), first, second],
      async (s) => {
        await s.saveSettings(defaultSettings(['acc1', 'acc2']));
        await s.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
      },
      {
        onPortfolioUpdated: async (listener: () => void) => {
          changed = listener;
          return () => undefined;
        },
      },
      'statements',
      { accounts: ACCOUNTS },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Enter statement' }));
    await store.save(statement, 2026);
    portfolio.activities = movedActivities;
    changed();
    const move = await screen.findByRole('button', { name: 'Move statement to New broker' });
    expect((move as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Close it and open it again/)).toBeTruthy();
  });

  it('keeps an issuer chosen before moving', async () => {
    const { store } = await openFromNewAccount();
    await select('Issued by', 'Vanguard');
    fireEvent.click(screen.getByRole('button', { name: 'Move statement to New broker' }));
    await waitFor(async () => {
      expect(await store.loadAssetDefaults()).toMatchObject([{ issuer: 'vanguard' }]);
    });
  });

  it('never moves over figures changed elsewhere, however often it is pressed', async () => {
    const { store } = await openFromNewAccount();
    await store.save({ ...statement, notes: 'edited elsewhere' }, 2026);
    const move = () => screen.getByRole('button', { name: 'Move statement to New broker' });
    fireEvent.click(move());
    await screen.findByText(/changed elsewhere/);
    await waitFor(() => expect((move() as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(move());
    await screen.findByText(/changed elsewhere/);
    const [kept] = (await store.loadAll()).filter((a) => a.kind === 'distribution');
    expect(kept).toMatchObject({ accountId: 'acc1', notes: 'edited elsewhere' });
  });

  it('refuses to move onto a statement saved there since', async () => {
    const { store } = await openFromNewAccount();
    await store.save({ ...statement, accountId: 'acc2' }, 2026);
    fireEvent.click(screen.getByRole('button', { name: 'Move statement to New broker' }));
    expect(
      await screen.findByText(/already has a statement for this holding and year/),
    ).toBeTruthy();
    const keys = (await store.loadAll()).map((a) =>
      a.kind === 'distribution' ? statementKey(a.accountId, a.assetId, a.fy) : a.kind,
    );
    expect(keys).toHaveLength(2);
  });
});

describe('payments entered again in another account', () => {
  const again = [buyIn('acc2'), dividend(first.date, 120), dividend(second.date, 80)].map((a) => ({
    ...a,
    accountId: 'acc2',
  }));
  const render = async (activities = again) => {
    await renderWith(
      activities,
      async (s) => {
        await s.saveSettings(defaultSettings(['acc1', 'acc2']));
        await s.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
        await s.save(statement, 2026);
      },
      {},
      'income',
      { accounts: ACCOUNTS },
    );
  };

  it('Income opens the saved statement, not a blank one', async () => {
    await render();
    const [open] = await screen.findAllByRole('button', { name: 'Open saved statement' });
    fireEvent.click(open!);
    await screen.findByRole('button', { name: 'Move statement to New broker' });
  });

  it('Income offers it before the year has ended too', async () => {
    const early = amma([first], { assetId: 'ETF', fy: 2027 });
    await renderWith(
      [buyIn('acc2'), dividend('2026-10-16', 120)].map((a) => ({ ...a, accountId: 'acc2' })),
      async (s) => {
        await s.saveSettings(defaultSettings(['acc1', 'acc2']));
        await s.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
        await s.save(early, 2027);
      },
      {},
      'income',
      { accounts: ACCOUNTS },
    );
    expect(await screen.findByRole('button', { name: 'Open saved statement' })).toBeTruthy();
    // Neither the row nor the payment says to wait for it.
    expect(screen.queryByText(/not issued yet/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Payment details' }));
    expect(await screen.findByText(/move it here, rather than entering it again/)).toBeTruthy();
    expect(screen.queryByText(/The fund issues it after/)).toBeNull();
  });

  it('a later payment beside the moved ones points at the saved one too', async () => {
    const later = dividend('2026-06-20', 30);
    await renderWith(
      [buyIn('acc2'), first, second, later].map((a) => ({ ...a, accountId: 'acc2' })),
      async (s) => {
        await s.saveSettings(defaultSettings(['acc1', 'acc2']));
        await s.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
        await s.save(statement, 2026);
      },
      {},
      'income',
      { accounts: ACCOUNTS },
    );
    expect(await screen.findByRole('button', { name: 'Open saved statement' })).toBeTruthy();
    // Its details say the same, and nowhere asks for it to be entered.
    const edits = screen.getAllByRole('button', { name: 'Payment details' });
    const row = screen.getByRole('button', { name: 'Open saved statement' }).closest('tr')!;
    fireEvent.click(edits.find((b) => row.contains(b))!);
    expect(await screen.findByText(/move it here, rather than entering it again/)).toBeTruthy();
    expect(screen.queryByText(/Enter it in Tax statements/)).toBeNull();
    const sheet = screen.getByRole('dialog');
    fireEvent.click(within(sheet).getByRole('button', { name: /Needs review/ }));
    expect((await screen.findAllByText(/saved under Old broker covers/)).length).toBeGreaterThan(1);
    expect(screen.queryByText(/No FY 2025\/26 annual tax statement/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Enter' })).toBeNull();
  });

  it('so does Needs data', async () => {
    await render();
    await openView('Needs data');
    // The group's row opens its items, each with its fix.
    fireEvent.click(await screen.findByRole('button', { name: /AMMA\) not entered/ }));
    expect(screen.queryByRole('button', { name: 'Enter' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
    await screen.findByRole('button', { name: 'Move statement to New broker' });
  });

  it('one put under another holding is said as that', async () => {
    await renderWith(
      [buyIn('acc1'), { ...first, assetId: 'OTHER' }, second],
      async (s) => {
        await s.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
        await s.save(statement, 2026);
      },
      {},
      'statements',
    );
    const [open] = await screen.findAllByRole('button', { name: 'Open' });
    fireEvent.click(open!);
    expect(await screen.findByText(/payment it covers is now under/)).toBeTruthy();
  });
});
