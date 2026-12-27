// @vitest-environment jsdom
// The Performance chart on the Reports tab (design spec, "Performance report", Chart).
// Synthetic data only.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  addTaxpayer,
  assignAccount,
  confirmAccounts,
  defaultSettings,
  type PerformanceChange,
  type PerformancePoint,
  type Settings,
} from '../../engine';
import { act as activity } from '../../engine/test-helpers';
import { renderWith, select } from '../shared/test-utils';
import { axisLabel, barsDomain } from './PerformanceBars';
import { drawnDomain, LineLabel, withGap } from './PerformancePlot';

// A fixed day, so the ranges are the same whenever the tests run. Only Date is faked.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-03-15T02:00:00Z'));
});
afterAll(() => {
  vi.useRealTimers();
});

/** A close of $10 every day until 1 January 2026, then $12. */
function closes() {
  const out: { date: string; close: number; currency: string }[] = [];
  for (let d = new Date('2023-12-01T00:00:00Z'); d <= new Date('2026-03-15T00:00:00Z');) {
    const date = d.toISOString().slice(0, 10);
    out.push({ date, close: date < '2026-01-01' ? 10 : 12, currency: 'AUD' });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

async function openPerformance(
  quotes = closes(),
  others: ReturnType<typeof activity>[] = [],
  waitFor = () => screen.findByLabelText('Figures for the range'),
  settings?: Settings,
) {
  await renderWith(
    [
      ...others,
      activity({
        type: 'BUY',
        date: '2024-01-10',
        quantity: 10,
        unitPrice: 10,
        amount: 100,
        fee: 0,
      }),
    ],
    async (store) => {
      await store.saveAssetDefaults({ assetId: 'VAS', structure: 'ordinary_share' });
      if (settings) await store.saveSettings(settings);
    },
    {
      quoteHistory: async (id: string) => (id === 'VAS' ? quotes : []),
      audRates: async () => ({}),
    },
    'reports',
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Performance' }));
  return waitFor();
}

/** A view of the chart; the table below has headings of the same names. */
const viewButton = (name: string) =>
  within(screen.getByRole('region', { name: 'Performance chart' })).getByRole('button', { name });

const figure = (panel: HTMLElement, name: string) =>
  within(panel).getByText(name).parentElement!.querySelector('dd')!.textContent;

describe('the Performance chart', () => {
  it('shows the return over the past year by default, with the figures it ends on', async () => {
    const panel = await openPerformance();
    expect(screen.getByRole('button', { name: 'Return' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByRole('button', { name: '1Y' }).getAttribute('aria-pressed')).toBe('true');
    // Held 10 units all year: worth $100 a year ago, $120 now.
    expect(figure(panel, 'Market value')).toBe('$120.00');
    expect(figure(panel, 'Money put in')).toBe('$100.00');
    expect(figure(panel, 'Capital gain')).toBe('$20.00');
    expect(figure(panel, 'Total return')).toBe('$20.00');
  });

  it('since the first purchase, counts the money put in from the purchase', async () => {
    const panel = await openPerformance();
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true');
    expect(figure(panel, 'Money put in')).toBe('$100.00');
    expect(figure(panel, 'Capital gain')).toBe('$20.00');
  });

  it('a range since the rise starts from the higher value, so it shows no gain', async () => {
    const panel = await openPerformance();
    fireEvent.click(screen.getByRole('button', { name: '1M' }));
    expect(figure(panel, 'Money put in')).toBe('$120.00');
    expect(figure(panel, 'Capital gain')).toBe('$0.00');
  });

  it('switches to the value view and back', async () => {
    await openPerformance();
    fireEvent.click(viewButton('Value'));
    expect(viewButton('Value').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Return' }));
    expect(screen.getByRole('button', { name: 'Return' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('leads with the figure the view is about, with its return, like the dashboard', async () => {
    await openPerformance();
    expect(screen.getByText(/Total return · past year/)).toBeTruthy();
    expect(screen.getByLabelText('Total return figure').textContent).toBe('$20.00');
    expect(screen.getByText('+20.00%')).toBeTruthy();
    fireEvent.click(viewButton('Value'));
    expect(screen.getByText(/Market value · past year/)).toBeTruthy();
    expect(screen.getByLabelText('Market value figure').textContent).toBe('$120.00');
    expect(screen.getByText('+$20.00 total return')).toBeTruthy();
  });

  it('names the series of each view, each keyed by its line colour from the theme', async () => {
    await openPerformance();
    const keys = () =>
      [...screen.getByLabelText('Legend').querySelectorAll('li')].flatMap((li) => {
        const line = li.querySelector('line');
        return line
          ? [[li.textContent, line.style.stroke, line.getAttribute('stroke-dasharray') != null]]
          : [];
      });
    expect(keys()).toEqual([['Total return', 'var(--gain)', false]]);
    expect(screen.queryByText(/The gap between them/)).toBeNull();
    fireEvent.click(viewButton('Value'));
    expect(keys()).toEqual([
      ['Market value', 'var(--investments, var(--gain))', false],
      ['Value plus income', 'var(--chart-7)', false],
      ['Money put in', 'var(--muted-foreground)', true],
    ]);
  });

  it('sets the period for the chart and the table, and both name it', async () => {
    await openPerformance();
    expect(screen.getByText('Performance - past year')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByText(/Total return · since first purchase/)).toBeTruthy();
    expect(screen.getByText('Performance - since first purchase')).toBeTruthy();
  });
});

describe('the Performance chart, "Where it came from"', () => {
  const rows = () =>
    within(screen.getByRole('table', { name: 'Where the return came from' }))
      .getAllByRole('row')
      .slice(1)
      .map((r) => [...r.children].map((c) => c.textContent!));
  const cents = (text: string) => Math.round(Number(text.replace(/[$,]/g, '')) * 100);

  it('splits the total return into a bar a month, adding up to the total above the chart', async () => {
    await openPerformance();
    fireEvent.click(screen.getByRole('button', { name: 'Where it came from' }));
    expect(screen.getByLabelText('Total return figure').textContent).toBe('$20.00');
    // The past year is 13 months on the calendar, the first and last in part.
    expect(rows()).toHaveLength(13);
    expect(rows()[0]![0]).toBe('Mar 25, 15 Mar 2025 to 31 Mar 2025 (part month)');
    expect(rows().at(-1)![0]).toBe('Mar 26, 1 Mar 2026 to 15 Mar 2026 (part month)');
    // The price rose on 1 January 2026.
    expect(rows().filter((r) => r[1] !== '$0.00')).toEqual([
      ['Jan 26', '$20.00', '$0.00', '$0.00', '$20.00', 'Confirmed'],
    ]);
    expect(rows().reduce((sum, r) => sum + cents(r[4]!), 0)).toBe(2000);
    expect(
      [...screen.getByLabelText('Legend').querySelectorAll('li')].map((li) => li.textContent),
    ).toEqual(['Capital gain', 'Dividends', 'Tax credits']);
  });

  it('has a bar a financial year for a longer range', async () => {
    await openPerformance();
    fireEvent.click(screen.getByRole('button', { name: 'Where it came from' }));
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(rows().map((r) => r[0])).toEqual([
      'FY 2023/24, 10 Jan 2024 to 30 June 2024 (part year)',
      'FY 2024/25',
      'FY 2025/26, 1 July 2025 to 15 Mar 2026 (part year)',
    ]);
  });

  const change = (start: string, end: string): PerformanceChange => ({
    start,
    end,
    by: 'month',
    fys: [2026, 2026],
    whole: true,
    capitalGain: -100,
    dividends: 30,
    taxCredits: 10,
    totalReturn: -60,
    status: 'confirmed',
  });

  it('names each bar by its own months, however many labels a narrow screen leaves out', () => {
    const changes = [
      change('2026-01-01', '2026-01-31'),
      change('2026-02-01', '2026-03-31'),
      change('2026-04-01', '2026-04-30'),
    ];
    expect(axisLabel(changes, '2026-04-30')).toBe('Apr 26');
    expect(axisLabel(changes, '2026-03-31')).toBe('Feb 26 to Mar 26');
  });

  it('stacks losses below zero, with room on the axis for both', () => {
    const [low, high] = barsDomain([change('2026-01-01', '2026-01-31')]);
    expect(low).toBeLessThan(-100);
    expect(high).toBeGreaterThan(40);
  });
});

describe('the Performance chart with missing prices', () => {
  it('has no gaps when prices stop for a while: the last one is used', async () => {
    const all = closes();
    await openPerformance(all.filter((c) => c.date < '2025-08-01' || c.date > '2025-10-01'));
    expect(screen.queryByText(/The chart has gaps/)).toBeNull();
    expect(screen.getByLabelText('Legend')).toBeTruthy();
  });

  it('says the chart has gaps, as Needs review, when some dates have no exchange rate', async () => {
    const all = closes();
    await openPerformance(
      all.map((c) =>
        c.date < '2025-08-01' || c.date > '2025-10-01' ? c : { ...c, currency: 'USD' },
      ),
    );
    const note = screen.getByText(
      /The chart has gaps on dates with no price or exchange rate for VAS/,
    );
    expect(within(note).getByText('Needs review')).toBeTruthy();
    expect(screen.getByLabelText('Legend')).toBeTruthy();
  });

  it('says why there is no chart when no date has a price', async () => {
    const note = await openPerformance([], [], () => screen.findByText(/The chart can't be drawn/));
    expect(note.textContent).toContain('VAS');
    expect(screen.queryByLabelText('Figures for the range')).toBeNull();
    expect(screen.queryByLabelText('Legend')).toBeNull();
  });

  it('says a rate may be missing when the prices are foreign and there are no exchange rates', async () => {
    const usd = closes().map((c) => ({ ...c, currency: 'USD' }));
    const note = await openPerformance(usd, [], () =>
      screen.findByText(/The chart can't be drawn/),
    );
    expect(note.textContent).toContain('too few prices or exchange rates in Wealthfolio for VAS');
  });

  it('draws the rest of the portfolio without a holding that has no prices, and names it', async () => {
    const gold = activity({
      type: 'BUY',
      date: '2024-01-10',
      assetId: 'XAU',
      symbol: 'XAU',
      quantity: 1,
      unitPrice: 500,
      amount: 500,
      fee: 0,
    });
    const panel = await openPerformance(closes(), [gold]);
    const note = screen.getByText(/Left out of the chart and the figures above/);
    expect(note.textContent).toContain('XAU');
    expect(within(note).getByText('Needs review')).toBeTruthy();
    expect(screen.getByLabelText('Legend')).toBeTruthy();
    expect(figure(panel, 'Market value')).toBe('$120.00');
    // The table still lists it.
    expect(screen.getByRole('cell', { name: 'XAU' })).toBeTruthy();
  });

  it('says nothing about prices when every date has one', async () => {
    await openPerformance();
    expect(screen.queryByText(/no price or exchange rate|too few prices/)).toBeNull();
  });
});

describe('the money put in line', () => {
  it('is named at its right-hand end, below or above it', () => {
    const at = (below: boolean) => {
      cleanup();
      render(
        <svg>
          <LineLabel x={500} y={100} below={below}>
            Money put in
          </LineLabel>
        </svg>,
      );
      const text = screen.getByText('Money put in');
      return [text.getAttribute('text-anchor'), Number(text.getAttribute('y'))] as const;
    };
    expect(at(true)[0]).toBe('end');
    expect(at(true)[1]).toBeGreaterThan(100);
    expect(at(false)[1]).toBeLessThan(100);
  });
});

describe('the value axis', () => {
  const point = (over: Partial<PerformancePoint>): PerformancePoint => ({
    date: '2026-01-01',
    marketValue: 100,
    invested: 100,
    valueWithIncome: 100,
    capitalGain: 0,
    dividends: 0,
    taxCredits: 0,
    totalReturn: 0,
    returnPercent: 0,
    status: 'confirmed',
    unpriced: [],
    unpricedIds: [],
    ...over,
  });

  it('covers money put in on a date with no price, which is still drawn, but not the value missing then', () => {
    // Bought and sold again between two priced dates.
    const gap = point({
      marketValue: 0,
      valueWithIncome: 0,
      invested: 5000,
      totalReturn: -5000,
      capitalGain: -5000,
      unpriced: ['VAS'],
    });
    const plotted = [point({}), gap, point({})].map(withGap);
    const [low, high] = drawnDomain(plotted, 'value');
    expect(high).toBeGreaterThanOrEqual(5000);
    // Room is left under $100, the lowest value drawn: 8% of 100 to 5,000.
    expect(low).toBeCloseTo(100 - 4900 * 0.08);
    // Nothing is drawn for the return on that date, so its false loss sets no range.
    expect(drawnDomain(plotted, 'return')).toEqual(
      drawnDomain([point({}), point({})].map(withGap), 'return'),
    );
  });
});

describe('the Performance period', () => {
  it('shows no figures for a portfolio with no holdings', async () => {
    await renderWith([], undefined, { quoteHistory: async () => [] }, 'reports');
    fireEvent.click(await screen.findByRole('button', { name: 'Performance' }));
    expect(await screen.findByText('No holdings in this range.')).toBeTruthy();
    expect(screen.queryByLabelText('Figures for the range')).toBeNull();
  });

  it('is kept while another report or AU Investor is open', async () => {
    await openPerformance();
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    cleanup();
    await renderWith([]);
    cleanup();
    await openPerformance();
    expect(await screen.findByText('Performance - since first purchase')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sold securities' }));
    fireEvent.click(screen.getByRole('button', { name: 'Performance' }));
    expect(await screen.findByText('Performance - since first purchase')).toBeTruthy();
  });
});

describe('units from a new account whose owner isn’t said yet (design spec, "Taxpayers and filters")', () => {
  it('make the row Needs review in the report of the taxpayer they were transferred to', async () => {
    const { settings, id: sam } = addTaxpayer(defaultSettings(['acc1']), 'Sam');
    const move = { date: '2025-09-01', quantity: 5, unitPrice: 10, sourceGroupId: 'g' };
    const from = { accountId: 'new' };
    // The new account counts under Me, so it is not among Sam's own transactions.
    const others = [
      activity({ type: 'BUY', date: '2024-01-10', quantity: 5, unitPrice: 10, fee: 0, ...from }),
      activity({ type: 'TRANSFER_OUT', ...move, ...from }),
      activity({ type: 'TRANSFER_IN', ...move }),
    ];
    const open = async (transfers: typeof others) => {
      await openPerformance(
        closes(),
        transfers,
        async () => {
          await select('Taxpayer', 'Sam');
          return screen.findByLabelText('Figures for the range');
        },
        confirmAccounts(assignAccount(settings, 'acc1', sam), ['acc1']),
      );
      const row = (await screen.findAllByRole('row')).find((r) => /VAS/.test(r.textContent ?? ''))!;
      return within(row).queryAllByText('Needs review').length > 0;
    };
    expect(await open(others)).toBe(true);
    cleanup();
    expect(await open([])).toBe(false);
  });
});
