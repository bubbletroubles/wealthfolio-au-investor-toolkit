// @vitest-environment jsdom
// The toolbar's choices, shared by every tab and kept for the session (design spec, "Taxpayers and filters").
// Synthetic data only.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { addTaxpayer, assignAccount, defaultSettings } from '../../engine';
import { act as activity } from '../../engine/test-helpers';
import type { PortfolioData } from '../../sdk/adapter';
import type { AnnotationStore } from '../../store/annotations';
import type { View } from './sections';
import {
  openView,
  pickedIn,
  pickFilter,
  renderWith,
  select,
  selected,
  tickYears,
  yearTicks,
} from './test-utils';

const dividend = (accountId: string, assetId: string, date: string) =>
  activity({ type: 'DIVIDEND', date, accountId, assetId, symbol: assetId, amount: 10 });
const ACTIVITIES = [
  dividend('acc1', 'CO', '2024-10-15'),
  dividend('acc1', 'CO', '2025-10-15'),
  dividend('acc2', 'KID', '2023-10-16'),
  dividend('acc2', 'KID', '2024-10-15'),
  dividend('acc2', 'KID', '2025-10-15'),
];

const { settings, id: kid } = addTaxpayer(defaultSettings(['acc1', 'acc2']), 'Kid');

/** Open the add-on on a view; Wealthfolio mounts it afresh each time. */
async function open(view: View) {
  cleanup();
  const portfolio = {
    accounts: ['acc1', 'acc2'].map((id) => ({ id, name: id })),
    activities: ACTIVITIES,
    drafts: [],
    shapes: { activityTypes: [], subtypes: [], currencies: [], samples: [] },
    timeZone: 'Australia/Sydney',
    fyStart: '07-01',
  } as unknown as PortfolioData;
  const result = await renderWith(
    ACTIVITIES,
    async (s: AnnotationStore) => {
      await s.saveSettings(assignAccount(settings, 'acc2', kid));
      for (const assetId of ['CO', 'KID'])
        await s.saveAssetDefaults({ assetId, structure: 'ordinary_share' });
    },
    { load: async () => portfolio },
    view,
  );
  await screen.findByLabelText('Taxpayer');
  return result;
}

describe('the toolbar selection', () => {
  it('carries the taxpayer and year from the Summary to the files saved for a tax agent', async () => {
    await open('summary');
    await select('Taxpayer', 'Kid');
    await select('Financial year', 'FY 2023/24');
    const { saved } = await open('files');
    expect(selected('Taxpayer')).toBe('Kid');
    expect(selected('Financial year')).toBe('FY 2023/24');
    fireEvent.click(screen.getByRole('button', { name: 'CGT schedule' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.fileName).toBe('au-tax-kid-fy2024-cgt-schedule.csv');
  });

  it('carries the Account and Holding filters, and clears them for another taxpayer', async () => {
    await open('summary');
    fireEvent.click(screen.getByRole('tab', { name: 'Income' }));
    await pickFilter('Holding', 'CO');
    await pickFilter('Account', 'acc1');
    await open('performance');
    fireEvent.click(screen.getByRole('tab', { name: 'Taxable income' }));
    expect([pickedIn('Account'), pickedIn('Holding')]).toEqual([['acc1'], ['CO']]);
    await select('Taxpayer', 'Kid');
    expect([pickedIn('Account'), pickedIn('Holding')]).toEqual([[], []]);
  });

  it('forgets the years ticked when the taxpayer changes, so they don’t come back', async () => {
    await open('summary');
    const first = selected('Taxpayer')!;
    await openView('Income');
    const usual = yearTicks().textContent;
    await tickYears('FY 2024/25');
    expect(yearTicks().textContent).not.toBe(usual);
    await select('Taxpayer', 'Kid');
    expect(yearTicks().textContent).toBe(usual);
    await select('Taxpayer', first);
    expect(yearTicks().textContent).toBe(usual);
  });
});
