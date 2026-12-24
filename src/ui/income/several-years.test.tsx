// @vitest-environment jsdom
// Payments with more than one year ticked (design spec, "Taxpayers and filters"). Made-up figures.
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { act as activity } from '../../engine/test-helpers';
import { atPhoneWidth, openView, pickFilter, renderWith, tickYears } from '../shared/test-utils';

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
