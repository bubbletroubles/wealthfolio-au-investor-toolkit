// @vitest-environment jsdom
// The Performance chart on the Reports tab (design spec, "Performance report", Chart).
// Synthetic data only.
import { fireEvent, screen, within } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act as activity } from '../../engine/test-helpers';
import { openView, renderWith } from '../shared/test-utils';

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

async function openPerformance(quotes = closes()) {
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
    ],
    (store) => store.saveAssetDefaults({ assetId: 'VAS', structure: 'ordinary_share' }),
    { quoteHistory: async () => quotes },
    'reports',
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Performance' }));
  return screen.findByLabelText('Figures for the range');
}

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
    fireEvent.click(screen.getByRole('button', { name: 'Value' }));
    expect(screen.getByRole('button', { name: 'Value' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Return' }));
    expect(screen.getByRole('button', { name: 'Return' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('colours each legend entry like its layer, from the theme, and names the series of each view', async () => {
    await openPerformance();
    const swatches = () =>
      [...within(screen.getByLabelText('Legend')).getAllByRole('listitem')].map((li) => [
        li.textContent,
        (li.firstElementChild as HTMLElement).style.backgroundColor ||
          (li.firstElementChild as HTMLElement).style.borderColor,
      ]);
    expect(swatches()).toEqual([
      ['Capital gain', 'var(--chart-1)'],
      ['Dividends', 'var(--chart-7)'],
      ['Tax credits', 'var(--chart-3)'],
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Value' }));
    expect(swatches()).toEqual([
      ['Market value', 'var(--chart-1)'],
      ['Value plus income', 'var(--chart-7)'],
      ['Money put in', 'var(--muted-foreground)'],
    ]);
  });

  it('sets the period for the chart and the table, and says what it covers', async () => {
    await openPerformance();
    expect(screen.getByText(/The chart and the table below cover the past year/)).toBeTruthy();
    expect(screen.getByText('Performance - past year')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByText(/cover everything since the first purchase/)).toBeTruthy();
    expect(screen.getByText('Performance - since first purchase')).toBeTruthy();
  });
});

describe('the Performance chart with missing prices', () => {
  it('says the chart has gaps, as Needs review, when some dates have no price', async () => {
    const all = closes();
    await openPerformance(all.filter((c) => c.date < '2025-08-01' || c.date > '2025-10-01'));
    const note = screen.getByText(/The chart has gaps on dates with no price for VAS/);
    expect(within(note).getByText('Needs review')).toBeTruthy();
    expect(screen.getByLabelText('Legend')).toBeTruthy();
  });

  it('says why there is no chart when no date has a price', async () => {
    await openPerformance([]);
    expect(screen.getByText(/The chart can't be drawn: there is no price for VAS/)).toBeTruthy();
    expect(screen.queryByLabelText('Legend')).toBeNull();
  });

  it('says nothing about prices when every date has one', async () => {
    await openPerformance();
    expect(screen.queryByText(/no price for/)).toBeNull();
  });
});

describe('the Performance period', () => {
  it('shows no figures for a portfolio with no holdings', async () => {
    await renderWith([], undefined, { quoteHistory: async () => [] }, 'reports');
    fireEvent.click(await screen.findByRole('button', { name: 'Performance' }));
    expect(await screen.findByText('No holdings in this range.')).toBeTruthy();
    expect(screen.queryByLabelText('Figures for the range')).toBeNull();
  });

  it('is kept while Needs data or another report is open', async () => {
    await openPerformance();
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    await openView('Needs data');
    fireEvent.click(screen.getByRole('button', { name: 'Back to reports' }));
    expect(await screen.findByText('Performance - since first purchase')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sold securities' }));
    fireEvent.click(screen.getByRole('button', { name: 'Performance' }));
    expect(await screen.findByText('Performance - since first purchase')).toBeTruthy();
  });
});
