// @vitest-environment jsdom
// The long tables, on Wealthfolio's DataTable (design spec, "Long tables" and "Narrow screens").
// Synthetic data only.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Status } from '../../engine';
import { act as activity } from '../../engine/test-helpers';
import { Figure, RecordTable } from './RecordTable';
import { atPhoneWidth, pickFilter, renderWith } from './test-utils';

interface Row {
  name: string;
  cash: number;
  foreign: number;
  status: Status;
}
const ROWS: Row[] = [
  { name: 'BBB', cash: 20, foreign: 0, status: 'confirmed' },
  { name: 'AAA', cash: 100, foreign: 0, status: 'estimated' },
  { name: 'CCC', cash: 3, foreign: 0, status: 'confirmed' },
];
const sum = (rows: Row[], k: 'cash' | 'foreign') => rows.reduce((t, r) => t + r[k], 0);

const table = (rows: Row[]) => (
  <RecordTable
    rows={rows}
    rowKey={(r) => r.name}
    review={(r) => r}
    totals={(shown) => ({
      cash: sum(shown, 'cash'),
      foreign: sum(shown, 'foreign'),
      status: shown.some((r) => r.status === 'estimated')
        ? ('estimated' as const)
        : ('confirmed' as const),
    })}
    phone={{ amount: 'cash', meta: () => 'Cash received' }}
    columns={[
      { id: 'name', label: 'Holding', sort: (r) => r.name, cell: (r) => r.name },
      {
        id: 'cash',
        label: 'Cash',
        right: true,
        sort: (r) => r.cash,
        cell: (r) => <Figure value={r.cash} />,
        total: (t) => <Figure value={t.cash} />,
      },
      {
        id: 'foreign',
        label: 'Foreign',
        right: true,
        hidden: sum(rows, 'foreign') === 0,
        sort: (r) => r.foreign,
        cell: (r) => <Figure value={r.foreign} />,
        total: (t) => <Figure value={t.foreign} />,
      },
    ]}
  />
);

/** Each row's cells, headings left out. */
const cells = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((r) =>
      within(r)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    );
const sortBy = async (heading: string, way: 'Asc' | 'Desc') => {
  fireEvent.click(screen.getByRole('button', { name: heading }));
  fireEvent.click(await screen.findByRole('menuitem', { name: way }));
};

describe('long tables (design spec, "Long tables")', () => {
  it('sorts by a heading, with the total staying first', async () => {
    render(table(ROWS));
    expect(cells().map((r) => r[0])).toEqual(['Total', 'BBB', 'AAA', 'CCC']);
    await sortBy('Cash', 'Desc');
    expect(cells().map((r) => r[0])).toEqual(['Total', 'AAA', 'BBB', 'CCC']);
    await sortBy('Cash', 'Asc');
    expect(cells().map((r) => r[0])).toEqual(['Total', 'CCC', 'BBB', 'AAA']);
  });

  it('filters by status, with a total of the rows shown that says so', async () => {
    render(table(ROWS));
    expect(cells()[0]).toEqual(['Total', '$123.00', 'Estimated']);
    expect(await pickFilter('Status', 'Confirmed')).toEqual([
      'Confirmed2',
      'Estimated1',
      'Needs review',
    ]);
    expect(cells()).toEqual([
      ['Total of 2 shown', '$23.00', 'Confirmed'],
      ['BBB', '$20.00', 'Confirmed'],
      ['CCC', '$3.00', 'Confirmed'],
    ]);
  });

  it('has a Columns menu for the figures, never the name or the status', async () => {
    render(table(ROWS));
    expect(screen.queryByRole('columnheader', { name: 'Foreign' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    const offered = await screen.findAllByRole('menuitemcheckbox');
    expect(offered.map((o) => o.textContent)).toEqual(['Cash', 'Foreign']);
    fireEvent.click(offered[1]!);
    await waitFor(() => expect(cells()[0]).toEqual(['Total', '$123.00', '$0.00', 'Estimated']));
  });

  it('brings a column that starts hidden into view once it holds an amount', () => {
    const { rerender } = render(table(ROWS));
    expect(cells()[1]).toHaveLength(3);
    rerender(table([{ ...ROWS[0]!, foreign: 5 }]));
    expect(cells()[0]).toEqual(['Total', '$20.00', '$5.00', 'Confirmed']);
  });

  it('keeps the CSV whole whatever the table shows', async () => {
    const buy = (assetId: string) =>
      activity({ type: 'BUY', date: '2024-01-10', assetId, symbol: assetId, quantity: 1 });
    const { saved } = await renderWith(
      [buy('AAA'), buy('BBB')],
      undefined,
      { quoteHistory: async () => [] },
      'reports',
    );
    const save = async (n: number) => {
      fireEvent.click(screen.getByRole('button', { name: 'Save as CSV' }));
      await waitFor(() => expect(saved).toHaveLength(n));
    };
    await screen.findByText('Total');
    await save(1);
    await pickFilter('Status', 'Confirmed');
    expect(screen.getByText('Total of 0 shown')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Purchases' }));
    await save(2);
    expect(saved[1]!.content).toBe(saved[0]!.content);
  });
});

describe('on a phone (design spec, "Narrow screens")', () => {
  atPhoneWidth();

  it('lists a card per row and one for the total, each opening to every figure', () => {
    render(table(ROWS));
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: /AAA.*Cash received/ }));
    // Hidden in the table to save width, but a card has room for it.
    expect(screen.getByText('Foreign')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Total.*3 items/ })).toBeTruthy();
  });
});
