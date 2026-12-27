// @vitest-environment jsdom
// Payments with more than one year ticked (design spec, "Taxpayers and filters"). Made-up figures.
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { act as activity, settings } from '../../engine/test-helpers';
import type { PortfolioData } from '../../sdk/adapter';
import {
  atPhoneWidth,
  openView,
  pickFilter,
  renderWith,
  select,
  tickYears,
} from '../shared/test-utils';

const etf = (date: string, assetId = 'ETF') =>
  activity({ type: 'DIVIDEND', date, assetId, symbol: assetId, amount: 10 });
// Paid in July 2025 for the June period, so its year is the one before.
const PAYMENTS = [etf('2025-07-02'), etf('2025-10-15'), etf('2025-10-16', 'NEW')];
const open = async () => {
  await renderWith(PAYMENTS, async (s) => {
    for (const assetId of ['ETF', 'NEW'])
      await s.saveAssetDefaults({ assetId, structure: 'etf_amit' });
  });
  await openView('Income');
};

describe('payments of several years', () => {
  it('say which year each is in, as the date paid may not; one year alone needs no column', async () => {
    await open();
    expect(screen.queryByRole('columnheader', { name: 'Year' })).toBeNull();
    await tickYears('All years');
    expect(screen.getByRole('columnheader', { name: 'Year' })).toBeTruthy();
    const row = screen.getByRole('cell', { name: '2025-07-02' }).closest('tr')!;
    expect(row.textContent).toContain('FY 2024/25');
  });

  it('say so when none of them has any', async () => {
    await renderWith(
      [...PAYMENTS, activity({ type: 'BUY', date: '2025-01-10', assetId: 'CO', symbol: 'CO' })],
      async (s) => {
        for (const assetId of ['ETF', 'NEW'])
          await s.saveAssetDefaults({ assetId, structure: 'etf_amit' });
      },
    );
    await openView('Income');
    await tickYears('All years');
    await pickFilter('Holding', 'CO');
    expect(screen.getByText('No payments in these years.')).toBeTruthy();
  });
});

describe('on a phone', () => {
  atPhoneWidth();

  it('each row says its year', async () => {
    await open();
    expect(screen.queryByText(/Paid 2025-10-15 · FY/)).toBeNull();
    await tickYears('All years');
    expect(screen.getByText(/Paid 2025-07-02 · FY 2024\/25/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    expect(screen.queryByText(/ · FY 2025/)).toBeNull();
  });
});

it('another taxpayer’s payments aren’t hidden by the Status filter set for the first', async () => {
  const accounts = ['acc1', 'acc2'].map((id) => ({ id, name: id })) as PortfolioData['accounts'];
  const share = (accountId: string, amount: number) =>
    activity({
      type: 'DIVIDEND',
      date: '2025-10-15',
      assetId: 'CO',
      symbol: 'CO',
      accountId,
      amount,
    });
  await renderWith(
    [share('acc1', 11), share('acc2', 13)],
    async (s) => {
      await s.saveAssetDefaults({ assetId: 'CO', structure: 'ordinary_share' });
      await s.saveSettings(
        settings({
          taxpayers: [
            { id: 'me', name: 'Me', entity: 'individual' },
            { id: 'kid', name: 'Kid', entity: 'individual' },
          ],
          accounts: [
            { accountId: 'acc1', taxpayerId: 'me', ownershipPct: 100 },
            { accountId: 'acc2', taxpayerId: 'kid', ownershipPct: 100 },
          ],
        }),
      );
    },
    {},
    'summary',
    { accounts },
  );
  await openView('Income');
  expect((await screen.findAllByRole('cell', { name: '$11.00' })).length).toBeGreaterThan(0);
  await pickFilter('Status', 'Confirmed');
  expect(screen.queryAllByRole('cell', { name: '$11.00' })).toHaveLength(0);
  await select('Taxpayer', 'Kid');
  expect((await screen.findAllByRole('cell', { name: '$13.00' })).length).toBeGreaterThan(0);
});
