// @vitest-environment jsdom
// The long tables, on Wealthfolio's DataTable (design spec, "Long tables" and "Narrow screens").
// Synthetic data only.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ReviewReason, Status } from '../../engine';
import { act as activity } from '../../engine/test-helpers';
import { Figure, RecordTable } from './RecordTable';
import { atPhoneWidth, pickFilter, renderWith, withFixes } from './test-utils';

interface Row {
  name: string;
  cash: number | null;
  foreign: number;
  status: Status;
  reasons?: ReviewReason[];
}
const ROWS: Row[] = [
  { name: 'BBB', cash: 20, foreign: 0, status: 'confirmed' },
  { name: 'AAA', cash: 100, foreign: 0, status: 'estimated' },
  { name: 'CCC', cash: 3, foreign: 0, status: 'confirmed' },
];
const sum = (rows: Row[], k: 'cash' | 'foreign') => rows.reduce((t, r) => t + (r[k] ?? 0), 0);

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
        cell: (r) => <Figure value={r.cash ?? 0} />,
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

  it('brings a column that starts hidden into view once it holds an amount', async () => {
    const { rerender } = render(table(ROWS));
    expect(cells()[1]).toHaveLength(3);
    // The filter chosen before stays on.
    await pickFilter('Status', 'Confirmed');
    rerender(table([{ ...ROWS[0]!, foreign: 5 }, ROWS[1]!]));
    expect(cells()).toEqual([
      ['Total of 1 shown', '$20.00', '$5.00', 'Confirmed'],
      ['BBB', '$20.00', '$5.00', 'Confirmed'],
    ]);
  });

  it('lists rows with nothing in the column last, whichever way it is sorted', async () => {
    render(table([{ ...ROWS[0]!, cash: null }, ROWS[1]!, ROWS[2]!]));
    await sortBy('Cash', 'Desc');
    expect(cells().map((r) => r[0])).toEqual(['Total', 'AAA', 'CCC', 'BBB']);
    await sortBy('Cash', 'Asc');
    expect(cells().map((r) => r[0])).toEqual(['Total', 'CCC', 'AAA', 'BBB']);
  });

  it('closes an open Needs review panel rather than move it to another row when rows change', async () => {
    const row = (name: string): Row => ({
      name,
      cash: 1,
      foreign: 0,
      status: 'needs_review',
      reasons: [{ kind: 'no_fix', message: `Why ${name}` }],
    });
    let drop = () => {};
    function Changing() {
      const [rows, setRows] = useState([row('AAA'), row('BBB')]);
      drop = () => setRows([row('BBB')]);
      return table(rows);
    }
    withFixes(<Changing />);
    const first = screen.getByText('AAA').closest('tr')!;
    fireEvent.click(within(first).getByRole('button', { name: 'Needs review' }));
    expect(await screen.findByText('Why this needs review')).toBeTruthy();
    act(() => drop());
    await waitFor(() => expect(screen.queryByText('Why this needs review')).toBeNull());
  });

  it('keeps the CSV whole whatever the table shows', async () => {
    const buy = (assetId: string) =>
      activity({ type: 'BUY', date: '2024-01-10', assetId, symbol: assetId, quantity: 1 });
    const { saved } = await renderWith(
      [buy('AAA'), buy('BBB')],
      undefined,
      { quoteHistory: async () => [] },
      'performance',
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

describe('columns that don’t fit (design spec, "Long tables")', () => {
  // jsdom lays nothing out: every column is 100 wide, in a box as wide as the test says. The real
  // widths are checked in a browser (e2e/folding.spec.ts).
  let box = 0;
  const widths = {
    offsetWidth(this: HTMLElement) {
      // A folded column's cells are there but hidden, and take no room.
      const shown = [...this.querySelectorAll('th')].filter((h) => h.style.display !== 'none');
      const heads = shown.length * 100;
      return this.tagName === 'TABLE' ? Math.max(heads, box) : this.tagName === 'TH' ? 100 : box;
    },
    clientWidth: () => box,
  };
  const offsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')!;
  beforeEach(() => {
    for (const [k, get] of Object.entries(widths))
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get });
  });
  afterEach(() => {
    delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', offsetWidth);
  });
  const withForeign = ROWS.map((r, i) => ({ ...r, foreign: i + 1 }));
  const more = (name: string) => screen.getByRole('button', { name: `More figures for ${name}` });
  const heads = () => screen.getAllByRole('columnheader').map((h) => h.textContent);

  it('stay in the table while there is room', () => {
    box = 400;
    render(table(withForeign));
    expect(heads()).toEqual(['Holding', 'Cash', 'Foreign', 'Status']);
    expect(screen.queryByRole('button', { name: /^More figures/ })).toBeNull();
  });

  it('fold into the row from the right, never the name or status, and open under it', () => {
    box = 300;
    render(table(withForeign));
    expect(heads()).toEqual(['Holding', 'Cash', 'Status']);
    fireEvent.click(more('AAA'));
    expect(more('AAA').getAttribute('aria-expanded')).toBe('true');
    expect(cells().map((r) => r[0])).toEqual(['Total', 'BBB', 'AAA', 'Foreign$2.00', 'CCC']);
    fireEvent.click(more('AAA'));
    expect(cells()).toHaveLength(4);
  });

  it('stay under their row when it is sorted, and count for neither the filter nor the total', async () => {
    box = 300;
    render(table(withForeign));
    for (const name of ['AAA', 'BBB', 'the total']) fireEvent.click(more(name));
    expect(cells()[1]![0]).toBe('Foreign$6.00');
    for (const [way, order] of [
      ['Desc', ['Total', 'Foreign$6.00', 'AAA', 'Foreign$2.00', 'BBB', 'Foreign$1.00', 'CCC']],
      ['Asc', ['Total', 'Foreign$6.00', 'CCC', 'BBB', 'Foreign$1.00', 'AAA', 'Foreign$2.00']],
    ] as const) {
      await sortBy('Cash', way);
      expect(cells().map((r) => r[0])).toEqual(order);
    }
    // The Status filter has the same name as the heading.
    const heading = screen.getByRole('columnheader', { name: 'Status' });
    fireEvent.click(within(heading).getByRole('button', { name: 'Status' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Desc' }));
    const names = cells().map((r) => r[0]);
    expect(names[names.indexOf('AAA') + 1]).toBe('Foreign$2.00');
    expect(names[names.indexOf('BBB') + 1]).toBe('Foreign$1.00');
    expect(await pickFilter('Status', 'Confirmed')).toEqual([
      'Confirmed2',
      'Estimated1',
      'Needs review',
    ]);
    expect(cells().map((r) => r[0])).toEqual(
      expect.arrayContaining(['Total of 2 shown', 'Foreign$4.00', 'BBB', 'Foreign$1.00', 'CCC']),
    );
    expect(cells()).toHaveLength(5);
  });

  it('fold by hiding their cells, so nothing open or focused is replaced as a screen is drawn again', () => {
    box = 300;
    const { rerender } = render(table(withForeign));
    const before = screen.getAllByRole('row').map((r) => r.firstElementChild!.firstElementChild);
    more('AAA').focus();
    rerender(table([...withForeign]));
    expect(document.activeElement).toBe(more('AAA'));
    box = 400;
    rerender(table([...withForeign]));
    expect(heads()).toContain('Foreign');
    const after = screen.getAllByRole('row').map((r) => r.firstElementChild!.firstElementChild);
    expect(after.every((el, i) => el === before[i])).toBe(true);
  });

  it('stay in the Columns menu, where they can be unticked, and keep the table sorted', async () => {
    box = 400;
    const { rerender } = render(table(withForeign));
    await sortBy('Foreign', 'Desc');
    const order = cells().map((r) => r[0]);
    box = 300;
    rerender(table([...withForeign]));
    expect(heads()).not.toContain('Foreign');
    expect(cells().map((r) => r[0])).toEqual(order);
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Foreign' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /^More figures/, hidden: true })).toBeNull(),
    );
  });

  it('fold headings and figures alike after a phone is turned upright and back', () => {
    const listeners = new Set<() => void>();
    const { matchMedia, innerWidth } = window;
    window.matchMedia = ((query: string) => ({
      ...matchMedia(query),
      addEventListener: (_: string, l: () => void) => listeners.add(l),
      removeEventListener: (_: string, l: () => void) => listeners.delete(l),
    })) as unknown as typeof window.matchMedia;
    const turn = (width: number) =>
      act(() => {
        window.innerWidth = width;
        listeners.forEach((l) => l());
      });
    try {
      box = 300;
      render(table(withForeign));
      expect(heads()).toEqual(['Holding', 'Cash', 'Status']);
      turn(390);
      expect(screen.queryByRole('table')).toBeNull();
      turn(innerWidth);
      expect(heads()).toEqual(['Holding', 'Cash', 'Status']);
      expect(cells()[1]).toHaveLength(3);
    } finally {
      window.matchMedia = matchMedia;
      window.innerWidth = innerWidth;
    }
  });

  it('are fitted again when the Status filter leaves other rows', async () => {
    box = 300;
    render(table(withForeign));
    expect(heads()).not.toContain('Foreign');
    // Narrower with only the Confirmed rows in it.
    box = 400;
    await pickFilter('Status', 'Confirmed');
    await waitFor(() => expect(heads()).toContain('Foreign'));
  });

  it('come back when another is unticked in the Columns menu', async () => {
    box = 300;
    render(table(withForeign));
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Cash' }));
    await waitFor(() => expect(heads()).toEqual(['Holding', 'Foreign', 'Status']));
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
