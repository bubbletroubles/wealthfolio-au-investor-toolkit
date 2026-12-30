// @vitest-environment jsdom
// Synthetic fixtures only (CLAUDE.md, "Data privacy").
// Needs data's list and sheet (design spec, "Needs data"): rows, severities, what it says when
// there is nothing to list, and coming back to the sheet after a fix.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Issue } from '../../engine';
import { act as activity, divAnn } from '../../engine/test-helpers';
import type { AnnotationStore } from '../../store/annotations';
import {
  atPhoneWidth,
  openItems,
  openView,
  pickFilter,
  renderWith,
  tickYears,
} from '../shared/test-utils';
import { rowMessage } from './items';

const NO_FRANKING = 'Dividends without franking details';
const GONE = 'Saved details for activities that no longer exist';

const dividend = (assetId: string, date = '2025-10-15') =>
  activity({ type: 'DIVIDEND', date, assetId, symbol: assetId, amount: 12 });
/** Two dividends with no franking details (a warning) and details with no activity (info). */
const open = (extra = {}) =>
  renderWith(
    [dividend('CO'), dividend('BHP')],
    async (s: AnnotationStore) => {
      for (const assetId of ['CO', 'BHP'])
        await s.saveAssetDefaults({ assetId, structure: 'ordinary_share' });
      await s.save(divAnn('gone'), 2026);
    },
    extra,
  );
const row = (title: string) => screen.queryByRole('button', { name: new RegExp(`: ${title}`) });
const chip = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}: \\d+$`) });

describe('the list', () => {
  it('has one row per kind of item, with its severity, count, holdings and category', async () => {
    await open();
    await openView('Needs data');
    const text = row(NO_FRANKING)!.textContent!;
    expect(text).toMatch(/^Warning:/);
    expect(text).toContain(`${NO_FRANKING}2`);
    expect(text).toContain('Dividends and distributions');
    expect(row(GONE)!.textContent).toMatch(/^Info:.*Saved details$/);
  });

  it('narrows to a severity, and back', async () => {
    await open();
    await openView('Needs data');
    fireEvent.click(chip('Info'));
    expect(row(NO_FRANKING)).toBeNull();
    expect(row(GONE)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(row(NO_FRANKING)).toBeTruthy();
  });

  it('shows every row again once the severity chosen has none left', async () => {
    await open();
    await openView('Needs data');
    fireEvent.click(chip('Info'));
    fireEvent.click(row(GONE)!);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(row(NO_FRANKING)).toBeTruthy());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says how many items the toolbar hides beside those it leaves, whatever the severity', async () => {
    await open();
    await openView('Needs data');
    expect(screen.queryByText(/hidden by the filters/)).toBeNull();
    fireEvent.click(chip('Info'));
    expect(screen.queryByText(/hidden by the filters/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await pickFilter('Holding', 'CO');
    expect(row(NO_FRANKING)!.textContent).toContain(`${NO_FRANKING}1`);
    expect(screen.getByText('1 more item is hidden by the filters.')).toBeTruthy();
  });

  it('says what the items are about when their own words differ', () => {
    const item = (assetId: string, message: string): Issue => ({
      code: 'cost_adjustment_by_units',
      assetId,
      message,
    });
    expect(rowMessage([item('A', 'Same.'), item('B', 'Same.')], new Map())).toBe('Same.');
    expect(
      rowMessage(
        ['A', 'B', 'C', 'D', 'E'].map((x) => item(x, `About ${x}.`)),
        new Map(),
      ),
    ).toBe('A, B, C and 2 more');
  });
});

describe('with nothing to list', () => {
  it('says nothing needs data only when there are no items at all', async () => {
    await renderWith([]);
    await openView('Needs data');
    expect(await screen.findByText('Nothing needs data')).toBeTruthy();
  });

  it('says how many the filters hide, not that nothing needs data', async () => {
    const bought = activity({
      type: 'BUY',
      date: '2024-01-10',
      assetId: 'OK',
      symbol: 'OK',
      quantity: 1,
      unitPrice: 1,
      amount: 1,
    });
    await renderWith([dividend('CO'), bought], (s) =>
      s.saveAssetDefaults({ assetId: 'CO', structure: 'ordinary_share' }),
    );
    await openView('Needs data');
    await pickFilter('Holding', 'OK');
    expect(await screen.findByText(/hidden by them/)).toBeTruthy();
    expect(screen.queryByText('Nothing needs data')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    await tickYears('All years');
    expect(screen.getByText(/No years are chosen/)).toBeTruthy();
  });
});

describe('Updated and Refresh', () => {
  it('Refresh reads the transactions again', async () => {
    let activities = [dividend('CO')];
    const load = vi.fn(async () => ({
      accounts: [{ id: 'acc1', name: 'Broker' }],
      activities,
      drafts: [],
      timeZone: 'Australia/Sydney',
      fyStart: '07-01',
    }));
    await renderWith([], undefined, { load } as never);
    await openView('Needs data');
    expect(screen.getByText(/^Updated .*\d/)).toBeTruthy();
    activities = [];
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText('Nothing needs data')).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('the sheet of one kind', () => {
  it('waits behind the fix it opens, comes back on that item, and drops one that is fixed', async () => {
    await open();
    const sheet = await openItems(NO_FRANKING);
    expect(within(sheet).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(within(sheet).getAllByRole('button', { name: 'Fix' })[1]!);
    const editor = await screen.findByRole('dialog', { name: /· paid/ });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: NO_FRANKING })).toBeNull());
    fireEvent.click(within(editor).getByRole('button', { name: 'Cancel' }));
    const back = await screen.findByRole('dialog', { name: NO_FRANKING });
    expect(within(back).getAllByRole('listitem')[1]!.getAttribute('aria-current')).toBe('true');
    // Fixed this time.
    fireEvent.click(within(back).getAllByRole('button', { name: 'Fix' })[0]!);
    fireEvent.change(await screen.findByLabelText('Franked amount'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(
        within(screen.getByRole('dialog', { name: NO_FRANKING })).getAllByRole('listitem'),
      ).toHaveLength(1),
    );
  });

  it('is still open after the statement editor, which replaces the page', async () => {
    await renderWith([dividend('ETF')], (s) =>
      s.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' }),
    );
    const title = 'Annual tax statements (AMMA) not entered';
    const sheet = await openItems(title);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Enter' }));
    await screen.findByText(/annual tax statement · year ended/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('dialog', { name: title })).toBeTruthy();
  });

  it('still opens after a reload drops the payment whose editor was open', async () => {
    let activities = [dividend('CO'), dividend('BHP')];
    let updated = () => {};
    await renderWith(
      [],
      async (s) => {
        for (const assetId of ['CO', 'BHP'])
          await s.saveAssetDefaults({ assetId, structure: 'ordinary_share' });
      },
      {
        load: async () => ({
          accounts: [{ id: 'acc1', name: 'Broker' }],
          activities,
          drafts: [],
          timeZone: 'Australia/Sydney',
          fyStart: '07-01',
        }),
        onPortfolioUpdated: async (handler: () => void) => {
          updated = handler;
          return () => undefined;
        },
      } as never,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Edit' }))[0]!);
    const editor = await screen.findByRole('dialog', { name: /· paid/ });
    // Deleted in Wealthfolio while its editor is open here.
    const symbol = /CO/.test(editor.textContent!) ? 'CO' : 'BHP';
    activities = activities.filter((a) => a.symbol !== symbol);
    updated();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await openItems(NO_FRANKING)).toBeTruthy();
  });

  it('starts closed when Needs data is opened again', async () => {
    await renderWith([dividend('CO')]);
    const sheet = await openItems('Holdings without a type');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Set holding types in Settings' }));
    expect(await screen.findByRole('tabpanel', { name: 'Settings' })).toBeTruthy();
    await openView('Needs data');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('on a phone', () => {
  atPhoneWidth();

  it('opens the sheet from the bottom of the screen', async () => {
    await open();
    const sheet = await openItems(NO_FRANKING);
    expect(sheet.className).toContain('rounded-t-4xl');
    expect(within(sheet).getByText('Dividends and distributions')).toBeTruthy();
  });
});

describe('a sale waiting on a CPI figure (issue #40)', () => {
  it('names its account, as two accounts can have the same sale', async () => {
    const trade = (type: 'BUY' | 'SELL', date: string, unitPrice: number) =>
      activity({ type, date, quantity: 100, unitPrice, amount: 100 * unitPrice });
    // Far enough ahead that no published CPI figure is bundled for it.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2036-03-01T00:00:00Z') });
    try {
      await renderWith([trade('BUY', '2034-07-05', 10), trade('SELL', '2035-08-10', 20)]);
      await openView('Needs data');
      const items = await openItems('Sales waiting on a CPI figure');
      expect(items.textContent).toContain('Broker');
    } finally {
      vi.useRealTimers();
    }
  });
});
