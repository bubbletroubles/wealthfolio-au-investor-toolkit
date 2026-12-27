// @vitest-environment jsdom
// Needs data lists what is needed for everyone, whichever taxpayer the other tabs are on, and a fix
// that opens another tab opens it on the item's taxpayer (design spec, "Needs data"). Synthetic data
// only (CLAUDE.md, "Data privacy").
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addTaxpayer,
  assignAccount,
  confirmAccounts,
  defaultSettings,
  EXCLUDED_TAXPAYER_ID,
  lockMatching,
  type Settings,
} from '../../engine';
import { act as activity, buy, divAnn, sell } from '../../engine/test-helpers';
import type { PortfolioData } from '../../sdk/adapter';
import type { View } from '../shared/sections';
import {
  openItems,
  openView,
  pickedIn,
  pickFilter,
  renderWith,
  select,
  selected,
} from '../shared/test-utils'; // also cleanup after each test

const accounts = [
  { id: 'acc1', name: 'Broker' },
  { id: 'acc2', name: 'Kid’s broker' },
] as PortfolioData['accounts'];
const added = addTaxpayer(defaultSettings(['acc1', 'acc2']), 'Kid');
const two = confirmAccounts(assignAccount(added.settings, 'acc2', added.id), ['acc1', 'acc2']);

const dividend = (accountId: string, assetId: string, date = '2025-10-15') =>
  activity({ type: 'DIVIDEND', date, accountId, assetId, symbol: assetId, amount: 12 });
const NO_FRANKING = 'Dividends without franking details';

const open = async (
  activities: PortfolioData['activities'],
  view: View = 'performance',
  settings: Settings = two,
) => {
  await renderWith(
    activities,
    async (s) => {
      await s.saveSettings(settings);
      for (const assetId of ['CO', 'KID'])
        await s.saveAssetDefaults({ assetId, structure: 'ordinary_share' });
      await s.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
    },
    {},
    view,
    { accounts },
  );
  await screen.findByLabelText('Taxpayer');
};
const count = () => screen.getByRole('button', { name: /^Needs data/ }).textContent;

afterEach(() => vi.useRealTimers());

describe('Needs data with several taxpayers', () => {
  const mine = [dividend('acc1', 'CO')];
  const kids = [dividend('acc2', 'KID')];

  it('counts everyone’s items on every tab, whoever is chosen', async () => {
    await open([...mine, ...kids]);
    const all = count();
    await select('Taxpayer', 'Kid');
    expect(count()).toBe(all);
    cleanup();
    // The other person's alone still shows.
    await open(kids);
    await select('Taxpayer', 'Me');
    expect(count()).toMatch(/^Needs data[1-9]/);
  });

  it('lists everyone’s, each saying whose it is, with no taxpayer to choose', async () => {
    await open([...mine, ...kids]);
    await select('Taxpayer', 'Kid');
    const sheet = await openItems(NO_FRANKING);
    const items = within(sheet)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(items).toHaveLength(2);
    expect(items.find((t) => t!.startsWith('CO'))).toContain('Me');
    expect(items.find((t) => t!.startsWith('KID'))).toContain('Kid');
    fireEvent.keyDown(sheet, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('combobox', { name: 'Taxpayer' })).toBeNull();
  });

  it('leaves out accounts in no tax return', async () => {
    await open([...mine, ...kids]);
    const all = count();
    cleanup();
    await open([...mine, ...kids], 'performance', assignAccount(two, 'acc2', EXCLUDED_TAXPAYER_ID));
    expect(count()).not.toBe(all);
    const sheet = await openItems(NO_FRANKING);
    expect(within(sheet).getAllByRole('listitem')).toHaveLength(1);
  });

  it('has its own filters: one chosen on another tab hides nothing here, nor the other way', async () => {
    await open([...mine, ...kids], 'income');
    await pickFilter('Account', 'Broker');
    await openView('Needs data');
    expect(pickedIn('Account')).toEqual([]);
    expect(screen.queryByText(/hidden by the filters/)).toBeNull();
    // Everyone's accounts are there to narrow it to.
    await pickFilter('Account', 'Kid’s broker');
    expect(await screen.findByText(/hidden by the filters/)).toBeTruthy();
    await openView('Income');
    expect(pickedIn('Account')).toEqual(['Broker']);
  });
});

describe('a fix for another taxpayer than the one chosen', () => {
  it('opens Tax statements on theirs, for the payment’s year', async () => {
    await open([
      dividend('acc1', 'ETF', '2024-10-15'),
      dividend('acc1', 'ETF'),
      // Put in the year before, though bought after it ended, so its period end is asked for.
      buy('2023-07-12', 10, 10, { accountId: 'acc2', assetId: 'ETF', symbol: 'ETF' }),
      dividend('acc2', 'ETF', '2023-07-28'),
      dividend('acc2', 'ETF'),
    ]);
    await select('Taxpayer', 'Me');
    await openView('Needs data');
    const sheet = await openItems('Trust distributions that may belong to the year before');
    const item = within(sheet)
      .getAllByRole('listitem')
      .find((li) => li.textContent!.includes('2023-07-28'))!;
    fireEvent.click(within(item).getByRole('button', { name: 'Fix' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Go to Tax statements' }));
    await waitFor(() => expect(selected('Taxpayer')).toBe('Kid'));
    expect(screen.getByRole('button', { name: /^Financial years:/ }).textContent).toBe(
      'FY 2022/23',
    );
  });

  it('filtered to an account, leaves out what is about another person or a holding it never had', async () => {
    vi.useFakeTimers({ now: new Date('2027-08-15T02:00:00Z'), toFake: ['Date'] });
    const franked = (accountId: string, assetId: string) => {
      const a = dividend(accountId, assetId);
      return { a, ann: divAnn(a.id, { frankedAud: 12, unfrankedAud: 0, frankingCreditAud: 5.14 }) };
    };
    const held = (accountId: string, assetId: string) =>
      buy('2025-01-10', 10, 10, { id: `b-${accountId}`, accountId, assetId, symbol: assetId });
    const both = [franked('acc1', 'CO'), franked('acc2', 'KID')];
    await renderWith(
      [held('acc1', 'CO'), held('acc2', 'KID'), ...both.map((x) => x.a)],
      async (s) => {
        await s.saveSettings(two);
        for (const assetId of ['CO', 'KID'])
          await s.saveAssetDefaults({ assetId, structure: 'ordinary_share' });
        for (const x of both) await s.save(x.ann, 2026);
      },
      {},
      'inbox',
      { accounts },
    );
    const listed = async (kind: string) => {
      const sheet = await openItems(kind);
      const items = within(sheet)
        .getAllByRole('listitem')
        .map((li) => li.textContent!);
      fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      return items;
    };
    const RELATED = 'Years with no answer on related payments';
    const VALUES = '30 June 2027 values not recorded';
    expect(await listed(RELATED)).toHaveLength(2);
    expect(await listed(VALUES)).toHaveLength(2);
    await pickFilter('Account', 'Kid’s broker');
    const related = await listed(RELATED);
    expect(related).toHaveLength(1);
    expect(related[0]).toContain('Kid');
    const values = await listed(VALUES);
    expect(values).toHaveLength(1);
    expect(values[0]).toContain('KID');
  });

  it('opens each person’s own lock card, with a changed lock for both', async () => {
    const trades = (accountId: string, assetId: string) => [
      buy('2020-01-10', 100, 4, { id: `b-${accountId}`, accountId, assetId, symbol: assetId }),
      sell('2024-03-01', 10, 10, { id: `s-${accountId}`, accountId, assetId, symbol: assetId }),
    ];
    const old = [...trades('acc1', 'CO'), ...trades('acc2', 'KID')];
    const at = '2026-12-01T00:00:00Z';
    const locked = lockMatching(
      lockMatching(two, 'default', '2024-05-31', at, old),
      added.id,
      '2024-06-30',
      at,
      old,
    );
    const later = (accountId: string, assetId: string) =>
      sell('2024-04-01', 10, 10, { id: `n-${accountId}`, accountId, assetId, symbol: assetId });
    await open([...old, later('acc1', 'CO'), later('acc2', 'KID')], 'performance', locked);
    for (const [symbol, through] of [
      ['KID', '2024-06-30'],
      ['CO', '2024-05-31'],
      ['KID', '2024-06-30'],
    ] as const) {
      await openView('Needs data');
      const sheet = await openItems('Locked sales whose transactions changed');
      const item = within(sheet)
        .getAllByRole('listitem')
        .find((li) => li.textContent!.startsWith(symbol))!;
      fireEvent.click(within(item).getByRole('button', { name: 'Open Settings' }));
      expect(await screen.findByText(new RegExp(`^Locked up to ${through}`))).toBeTruthy();
    }
  });

  it('opens Parcels on theirs for a 30 June 2027 value (s 112-155)', async () => {
    vi.useFakeTimers({ now: new Date('2027-08-15T02:00:00Z'), toFake: ['Date'] });
    await open([
      buy('2025-01-10', 10, 10, { accountId: 'acc1', assetId: 'CO', symbol: 'CO' }),
      sell('2026-01-10', 10, 10, { accountId: 'acc1', assetId: 'CO', symbol: 'CO' }),
      buy('2025-01-10', 10, 10, { accountId: 'acc2', assetId: 'KID', symbol: 'KID' }),
    ]);
    await select('Taxpayer', 'Me');
    await openView('Needs data');
    const sheet = await openItems('30 June 2027 values not recorded');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Open Parcels' }));
    expect(await screen.findByLabelText('30 June 2027 price for KID')).toBeTruthy();
    expect(selected('Taxpayer')).toBe('Kid');
  });
});
