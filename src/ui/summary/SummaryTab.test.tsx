// @vitest-environment jsdom
// Synthetic fixtures only (CLAUDE.md, "Data privacy").
// The Summary: myTax labels for a year (design spec, "Tax return label summary (individual)").
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { activityFingerprint } from '../../engine';
import { act as activity, divAnn } from '../../engine/test-helpers';
import type { PortfolioData } from '../../sdk/adapter';
import { openView, pickFilter, renderWith } from '../shared/test-utils';

const trade = (type: 'BUY' | 'SELL', date: string, unitPrice: number) =>
  activity({ type, date, quantity: 10, unitPrice, amount: 10 * unitPrice, fee: 0 });

describe('the Summary from FY 2027/28', () => {
  it('says 18H and 18A are Estimated while the ATO has not published that year’s return', async () => {
    await renderWith([trade('BUY', '2020-01-10', 10), trade('SELL', '2027-08-01', 15)]);
    expect(await screen.findByText(/has not\s+published its tax return yet/)).toBeTruthy();
  });

  it('says nothing of it for an earlier year', async () => {
    await renderWith([trade('BUY', '2020-01-10', 10), trade('SELL', '2026-03-01', 15)]);
    await screen.findAllByText('18A');
    expect(screen.queryByText(/has not\s+published its tax return yet/)).toBeNull();
  });
});

describe('what makes up a label (design spec, "What makes up a label")', () => {
  const holding = (symbol: string, accountId = 'acc1') => ({ assetId: symbol, symbol, accountId });
  const dividend = (id: string, amount: number, h: object) =>
    activity({ id, type: 'DIVIDEND', date: '2025-10-01', amount, ...h });
  const dividends = [
    dividend('d1', 20, holding('CO')),
    dividend('d2', 7, holding('CO', 'acc2')),
    dividend('d3', 4, holding('OZ')),
  ];
  const show = () =>
    renderWith(
      [
        ...['acc1', 'acc2'].flatMap((account) =>
          ['CO', 'OZ'].map((s) =>
            activity({
              type: 'BUY',
              date: '2024-01-10',
              quantity: 10,
              unitPrice: 10,
              amount: 100,
              fee: 0,
              ...holding(s, account),
            }),
          ),
        ),
        activity({
          type: 'SELL',
          date: '2025-09-01',
          quantity: 5,
          unitPrice: 30,
          amount: 150,
          fee: 0,
          ...holding('CO'),
        }),
        ...dividends,
        activity({
          type: 'INTEREST',
          date: '2025-12-31',
          amount: 3,
          assetId: null,
          symbol: null,
        }),
      ],
      async (store) => {
        for (const assetId of ['CO', 'OZ'])
          await store.saveAssetDefaults({ assetId, structure: 'ordinary_share' });
        for (const d of dividends)
          await store.save(
            divAnn(d.id, {
              fingerprint: activityFingerprint(d),
              frankedAud: 0,
              unfrankedAud: d.amount!,
            }),
            2026,
          );
      },
      {},
      'main',
      { accounts: [account('acc1', 'Broker'), account('acc2', 'Super')] },
    );
  const account = (id: string, name: string) => ({ id, name }) as PortfolioData['accounts'][number];
  const label = (code: string) =>
    screen.findByRole('button', { name: `${code}: what makes it up` });
  /** The label's row and those opened under it, up to the next label. */
  const rowsOf = async (code: string) => {
    const button = await label(code);
    const rows = screen.getAllByRole('row');
    const at = rows.indexOf(button.closest('tr')!);
    const next = rows.findIndex(
      (r, i) => i > at && within(r).queryByRole('button', { name: /what makes it up/ }),
    );
    return rows.slice(at, next < 0 ? undefined : next).map((r) =>
      within(r)
        .getAllByRole('cell')
        .slice(1, 3)
        .map((c) => c.textContent),
    );
  };

  it('opens a label to the holdings behind it, and closes it again', async () => {
    await show();
    expect(await rowsOf('11S')).toEqual([['Unfranked amount', '$31.00']]);
    fireEvent.click(await label('11S'));
    expect((await label('11S')).getAttribute('aria-expanded')).toBe('true');
    expect(await rowsOf('11S')).toEqual([
      ['Unfranked amount', '$31.00'],
      ['CO', '$27.00'],
      ['OZ', '$4.00'],
    ]);
    fireEvent.click(screen.getByText('Unfranked amount'));
    expect(await rowsOf('11S')).toHaveLength(1);
  });

  it('opens interest to its accounts, 18A to its working, and says when there is nothing', async () => {
    await show();
    for (const code of ['10L', '18A', '11V']) fireEvent.click(await label(code));
    expect((await rowsOf('10L'))[1]).toEqual(['Broker', '$3.00']);
    expect(await rowsOf('18A')).toEqual([
      ['Net capital gain', '$50.00'],
      ['Capital gains (18H)', '$100.00'],
      ['This year’s capital losses used', '$0.00'],
      ['Earlier years’ capital losses used', '$0.00'],
      ['CGT discount (50%) on gains that get it', '-$50.00'],
    ]);
    expect((await rowsOf('11V'))[1]).toEqual(['Nothing for this label.']);
  });

  it('narrows the lists to the holding picked, with a total, and never the label', async () => {
    await show();
    await label('11S');
    await pickFilter('Holding', 'CO');
    expect(screen.getByText(/amount is for the whole return.*show only CO/)).toBeTruthy();
    expect(await rowsOf('11S')).toEqual([
      ['Unfranked amount', '$31.00'],
      ['CO', '$27.00'],
      ['Total from CO', '$27.00'],
    ]);
    // CO paid no interest: its label stays shut.
    expect(await rowsOf('10L')).toHaveLength(1);
    await pickFilter('Account', 'Super');
    expect((await rowsOf('11S')).at(-1)).toEqual(['Total from Super, CO', '$7.00']);
  });

  it('keeps the holding picked when moving to another tab and back', async () => {
    await show();
    await label('11S');
    await pickFilter('Holding', 'OZ');
    await openView('Income');
    await waitFor(() => expect(screen.queryByRole('cell', { name: 'CO' })).toBeNull());
    fireEvent.click(screen.getByRole('tab', { name: 'Summary' }));
    expect((await rowsOf('11S')).at(-1)).toEqual(['Total from OZ', '$4.00']);
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    expect(await rowsOf('11S')).toEqual([['Unfranked amount', '$31.00']]);
  });

  const byHolding = async () => {
    await label('11S');
    fireEvent.click(screen.getByRole('button', { name: 'By holding' }));
    await screen.findByRole('heading', { name: 'Dividends' });
  };
  const text = () => screen.getAllByRole('row').map((r) => r.textContent ?? '');

  it('switches to what myTax asks for by holding, and back (design spec, "By holding")', async () => {
    await show();
    await byHolding();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Interest',
      'Dividends',
      'Capital gains or losses',
    ]);
    const rows = text();
    const at = rows.findIndex((r) => r.startsWith('CO · Broker'));
    expect(rows[at + 1]).toMatch(/^11SUnfranked amount\$20\.00/);
    expect(rows.some((r) => r.startsWith('CO · Super'))).toBe(true);
    expect(rows.some((r) => r.startsWith('Whole return: enter this'))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'By label' }));
    expect(await label('11S')).toBeTruthy();
  });

  it('by holding, shows only the holding picked and keeps the choice between tabs', async () => {
    await show();
    await byHolding();
    await pickFilter('Holding', 'OZ');
    expect(screen.getByText(/Showing only OZ; .*still the whole return’s/)).toBeTruthy();
    expect(text().some((r) => r.startsWith('CO ·'))).toBe(false);
    await openView('Income');
    fireEvent.click(screen.getByRole('tab', { name: 'Summary' }));
    expect(await screen.findByRole('heading', { name: 'Dividends' })).toBeTruthy();
  });
});

describe('two accounts with the same name', () => {
  it('each keep their own line under a label, whichever is filtered', async () => {
    const paid = (accountId: string, amount: number) =>
      activity({
        type: 'INTEREST',
        date: '2025-12-31',
        amount,
        assetId: null,
        symbol: null,
        accountId,
      });
    const errors = vi.spyOn(console, 'error');
    await renderWith([paid('acc1', 3), paid('acc2', 5)], undefined, {}, 'main', {
      accounts: ['acc1', 'acc2'].map((id) => ({
        id,
        name: 'Savings',
      })) as PortfolioData['accounts'],
    });
    fireEvent.click(await screen.findByRole('button', { name: '10L: what makes it up' }));
    expect(screen.getAllByRole('cell', { name: 'Savings' })).toHaveLength(2);
    expect(errors.mock.calls.filter(([m]) => String(m).includes('same key'))).toEqual([]);
    errors.mockRestore();
  });
});

describe('by holding, a fund with no annual tax statement', () => {
  it('says where to add it, and why it needs review', async () => {
    await renderWith(
      [
        activity({
          type: 'BUY',
          date: '2024-01-10',
          quantity: 10,
          unitPrice: 10,
          amount: 100,
          fee: 0,
        }),
        activity({ type: 'DIVIDEND', date: '2026-01-16', amount: 50 }),
      ],
      (store) => store.saveAssetDefaults({ assetId: 'VAS', structure: 'etf_amit' }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'By holding' }));
    const row = (await screen.findByText(/No annual tax statement entered/)).closest('tr')!;
    expect(within(row).getByRole('button', { name: /Needs review/ })).toBeTruthy();
    // No amount to copy, not even $0.
    expect(row.textContent).not.toContain('$');
  });
});
