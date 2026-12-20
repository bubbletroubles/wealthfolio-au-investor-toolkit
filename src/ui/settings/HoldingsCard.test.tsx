// @vitest-environment jsdom
// Settings → Holdings leaves out accounts not in any tax return (design spec, "Taxpayers and
// filters"). Synthetic fixtures only.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { defaultSettings, EXCLUDED_TAXPAYER_ID } from '../../engine';
import { act as activity } from '../../engine/test-helpers';
import type { PortfolioData } from '../../sdk/adapter';
import { openView, renderWith } from '../shared/test-utils';

const HIDDEN = 'Holdings only in accounts not included in any tax return aren’t shown.';
const ACCOUNTS = [
  { id: 'acc1', name: 'Broker' },
  { id: 'acc2', name: 'Other broker' },
] as PortfolioData['accounts'];

const dividend = (accountId: string, assetId: string, date: string) =>
  activity({ type: 'DIVIDEND', date, accountId, assetId, symbol: assetId, amount: 10 });
/** MINE only in acc1, BOTH in each, THEIRS only in acc2. */
const ACTIVITIES = [
  dividend('acc1', 'MINE', '2025-10-15'),
  dividend('acc1', 'BOTH', '2025-10-15'),
  dividend('acc1', 'BOTH', '2026-04-15'),
  dividend('acc2', 'BOTH', '2025-10-15'),
  dividend('acc2', 'THEIRS', '2025-10-15'),
];

const render = async (excluded: string[], activities = ACTIVITIES) => {
  const result = await renderWith(
    activities,
    async (s) => {
      const settings = defaultSettings(['acc1', 'acc2']);
      await s.saveSettings({
        ...settings,
        accounts: settings.accounts.map((a) =>
          excluded.includes(a.accountId) ? { ...a, taxpayerId: EXCLUDED_TAXPAYER_ID } : a,
        ),
      });
      for (const assetId of ['MINE', 'BOTH', 'THEIRS'])
        await s.saveAssetDefaults({ assetId, structure: 'ordinary_share', registry: 'automic' });
    },
    {},
    'main',
    { accounts: ACCOUNTS },
  );
  await openView('Settings');
  await screen.findByText('Holdings');
  return result;
};
/** Each holding listed, with its count of payments. */
const listed = () => {
  const table = screen.queryByRole('columnheader', { name: 'Share registry' })?.closest('table');
  return [...(table?.tBodies[0]?.rows ?? [])].map((r) =>
    [...r.cells[0]!.children].map((line) => line.textContent),
  );
};
const include = (account: string, taxpayer: string) => {
  fireEvent.change(screen.getByLabelText(`Taxpayer for ${account}`), {
    target: { value: taxpayer },
  });
};

describe('the holdings listed', () => {
  it('are those in an included account, each once, counting only its payments', async () => {
    await render(['acc2']);
    expect(listed()).toEqual([
      ['BOTH', '2 payments'],
      ['MINE', '1 payment'],
    ]);
    expect(screen.getAllByText(HIDDEN)).toHaveLength(1);
  });

  it('are all of them, with nothing said to be hidden, when every account is included', async () => {
    await render([]);
    expect(listed()).toEqual([
      ['BOTH', '3 payments'],
      ['MINE', '1 payment'],
      ['THEIRS', '1 payment'],
    ]);
    expect(screen.queryByText(HIDDEN)).toBeNull();
  });

  it('don’t count as hidden when only some of their accounts are left out', async () => {
    await render(
      ['acc2'],
      ACTIVITIES.filter((a) => a.assetId !== 'THEIRS'),
    );
    expect(listed()).toHaveLength(2);
    expect(screen.queryByText(HIDDEN)).toBeNull();
  });

  it('say they are hidden when none are left, not that Wealthfolio has none', async () => {
    await render(['acc1', 'acc2']);
    expect(listed()).toEqual([]);
    expect(screen.getAllByText(HIDDEN)).toHaveLength(1);
    expect(screen.queryByText('No holdings in Wealthfolio yet.')).toBeNull();
  });

  it('say Wealthfolio has none when it has none', async () => {
    await render(['acc2'], []);
    expect(screen.getByText('No holdings in Wealthfolio yet.')).toBeTruthy();
    expect(screen.queryByText(HIDDEN)).toBeNull();
  });
});

describe('changing an account’s tax return', () => {
  it('updates the list at once, and keeps a hidden holding’s defaults for when it is back', async () => {
    const { store } = await render([]);
    include('Other broker', EXCLUDED_TAXPAYER_ID);
    await waitFor(() => expect(listed().map(([symbol]) => symbol)).toEqual(['BOTH', 'MINE']));
    expect(listed()[0]).toEqual(['BOTH', '2 payments']);
    expect((await store.loadAssetDefaults()).find((d) => d.assetId === 'THEIRS')).toMatchObject({
      structure: 'ordinary_share',
      registry: 'automic',
    });
    include('Other broker', defaultSettings([]).taxpayers[0]!.id);
    await waitFor(() => expect(listed()).toHaveLength(3));
    expect((screen.getByLabelText('THEIRS share registry') as HTMLSelectElement).value).toBe(
      'automic',
    );
    expect(screen.queryByText(HIDDEN)).toBeNull();
  });
});
