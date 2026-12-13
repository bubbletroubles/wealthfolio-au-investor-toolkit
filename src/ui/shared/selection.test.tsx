// @vitest-environment jsdom
// The toolbar's choices, shared by both sidebar entries (design spec, "Taxpayers and filters").
// Synthetic data only.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { addTaxpayer, assignAccount, defaultSettings } from '../../engine';
import { act as activity } from '../../engine/test-helpers';
import type { PortfolioData } from '../../sdk/adapter';
import type { AnnotationStore } from '../../store/annotations';
import type { AddonPage } from './sections';
import { renderWith } from './test-utils';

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

/** Open a sidebar entry; Wealthfolio mounts each on its own, with the other gone. */
async function open(page: AddonPage) {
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
      await s.saveSettings(assignAccount(settings, 'acc2', kid, '2026-12-02'));
      for (const assetId of ['CO', 'KID'])
        await s.saveAssetDefaults({ assetId, structure: 'ordinary_share' });
    },
    { load: async () => portfolio },
    page,
  );
  await screen.findByLabelText('Taxpayer');
  return result;
}
const value = (label: string) => (screen.getByLabelText(label) as HTMLSelectElement).value;
const choose = (label: string, to: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value: to } });

describe('the toolbar selection', () => {
  it('carries the taxpayer and year from AU Investor to the files saved in AU Reports', async () => {
    await open('main');
    choose('Taxpayer', kid);
    choose('Financial year', '2024');
    const { saved } = await open('reports');
    fireEvent.click(screen.getByRole('button', { name: 'Tax agent files' }));
    expect(value('Taxpayer')).toBe(kid);
    expect(value('Financial year')).toBe('2024');
    fireEvent.click(screen.getByRole('button', { name: 'CGT schedule' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.fileName).toBe('au-tax-kid-fy2024-cgt-schedule.csv');
  });

  it('carries the Account and Holding filters, and clears them for another taxpayer', async () => {
    await open('main');
    fireEvent.click(screen.getByRole('tab', { name: 'Income' }));
    choose('Holding', 'CO');
    choose('Account', 'acc1');
    await open('reports');
    fireEvent.click(screen.getByRole('button', { name: 'Taxable income' }));
    expect([value('Account'), value('Holding')]).toEqual(['acc1', 'CO']);
    choose('Taxpayer', kid);
    expect([value('Account'), value('Holding')]).toEqual(['', '']);
  });
});
