// @vitest-environment jsdom
// Reports tab screens (design spec, "Portfolio reports"). Synthetic data only.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { activityFingerprint } from '../../engine';
import { act as activity, divAnn, settings } from '../../engine/test-helpers';
import { filterPicker, renderWith, select } from '../shared/test-utils';

// A fixed day before 1 July 2027, so the reports use the current CGT rules whenever the tests
// run. Only Date is faked, so testing-library's timers keep working.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-03-15T02:00:00Z'));
});
afterAll(() => {
  vi.useRealTimers();
});
const today = '2026-03-15';

async function openReports() {
  const result = await renderWith(
    [
      activity({
        type: 'BUY',
        date: '2024-01-10',
        quantity: 10,
        unitPrice: 10,
        amount: 100,
        fee: 0,
      }),
      activity({
        type: 'SELL',
        date: '2025-08-01',
        quantity: 4,
        unitPrice: 15,
        amount: 60,
        fee: 0,
      }),
      activity({ type: 'DIVIDEND', date: '2025-10-15', amount: 12 }),
    ],
    (store) => store.saveAssetDefaults({ assetId: 'VAS', structure: 'etf_amit' }),
    { quoteHistory: async () => [{ date: today, close: 12, currency: 'AUD' }] },
    'reports',
  );
  await screen.findByRole('button', { name: 'Tax agent files' });
  return result;
}

const rowOf = (name: string) =>
  screen.getAllByRole('row').find((r) => within(r).queryByText(name))!;

describe('Reports tab', () => {
  it('opens on Performance, and switches between reports', async () => {
    await openReports();
    expect(await screen.findByText('Performance - past year')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tax agent files' }));
    expect(await screen.findByRole('button', { name: 'CGT schedule' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sold securities' }));
    expect(await screen.findByText('Sold securities - FY 2025/26')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'CGT schedule' })).toBeNull();
  });

  it('shows performance since first purchase with a total row, and a distribution whose statement isn’t issued yet as Estimated', async () => {
    await openReports();
    fireEvent.click(screen.getByRole('button', { name: 'Performance' }));
    // The period is the range buttons above the chart: All is since first purchase.
    fireEvent.click(await screen.findByRole('button', { name: 'All' }));
    expect(await screen.findByText('Performance - since first purchase')).toBeTruthy();
    await screen.findByText('Total');
    // Paid 100, sold 4 for 60, 6 left at 12 = 72: capital gain 32.
    const total = rowOf('Total');
    expect(within(total).getAllByText('$32.00').length).toBeGreaterThan(0);
    expect(within(total).getByText('$12.00')).toBeTruthy();
    // Today is in March, so the year's statement can't have been issued (s 276-80).
    expect(within(total).getByText('Estimated')).toBeTruthy();
    expect(screen.getByText(/no annual tax statement until after the year ends/)).toBeTruthy();
  });

  it('saves the sold securities report as CSV with the disclaimer footer', async () => {
    const { saved } = await openReports();
    fireEvent.click(screen.getByRole('button', { name: 'Sold securities' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save as CSV' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.fileName).toBe('au-tax-me-fy2026-sold-securities.csv');
    expect(saved[0]!.content).toContain('2025-08-01,VAS,Broker,Sale,4,1,60,40,20,0,0,FIFO,');
    expect(saved[0]!.content).toContain('Not tax or financial advice.');
  });

  it('lists the parcel held now in the unrealised CGT report, with the discount applied', async () => {
    await openReports();
    fireEvent.click(screen.getByRole('button', { name: 'Unrealised CGT' }));
    await screen.findByText('Total');
    const row = rowOf('2024-01-10');
    // 6 units: cost base 60, value 72, gain 12, half of it taxable.
    expect(within(row).getByText('$60.00')).toBeTruthy();
    expect(within(row).getByText('$72.00')).toBeTruthy();
    expect(within(row).getByText('$6.00')).toBeTruthy();
    expect(within(row).getByText('Eligible')).toBeTruthy();
  });

  it('saves the unrealised CGT CSV with a footer saying the 2027 rules are applied, not that they are not', async () => {
    const { saved } = await openReports();
    fireEvent.click(screen.getByRole('button', { name: 'Unrealised CGT' }));
    await screen.findByText('Total');
    fireEvent.click(screen.getByRole('button', { name: 'Save as CSV' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]!.fileName).toContain(today);
    expect(saved[0]!.content).toContain('the CGT rules that start then are applied');
    expect(saved[0]!.content).not.toContain('are not applied yet');
  });

  it('has one period control per report: the range buttons for Performance, the toolbar Year for the others, Held now for Unrealised CGT', async () => {
    await openReports();
    fireEvent.click(screen.getByRole('button', { name: 'Performance' }));
    // No toolbar Year on Performance: the range buttons set the chart and the table.
    expect(screen.queryByRole('combobox', { name: 'Financial year' })).toBeNull();
    expect(await screen.findByText('Performance - past year')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'FY' }));
    expect(await screen.findByText('Performance - financial year to date')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sold securities' }));
    expect(await select('Financial year')).not.toContain('All years');
    fireEvent.click(screen.getByRole('button', { name: 'Unrealised CGT' }));
    // Nothing to choose, so it is plain text rather than a control that can't be used.
    expect(screen.getByText('Held now').tagName).toBe('SPAN');
    expect(screen.queryByRole('combobox', { name: 'Financial year' })).toBeNull();
  });

  it('saves every report and every file for a tax agent, with the holding, the figures and the disclaimer in each', async () => {
    const { saved } = await openReports();
    const press = async (name: string) => {
      const before = saved.length;
      fireEvent.click(await screen.findByRole('button', { name }));
      await waitFor(() => expect(saved).toHaveLength(before + 1));
      return saved[before]!;
    };
    const reports = [];
    for (const name of ['Performance', 'Taxable income', 'Sold securities', 'Unrealised CGT']) {
      fireEvent.click(screen.getByRole('button', { name }));
      await screen.findByText('Total');
      reports.push(await press('Save as CSV'));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Tax agent files' }));
    const labels = await press('Tax return label summary');
    reports.push(await press('CGT schedule'));
    reports.push(await press('Income schedule'));
    reports.push(await press('Cost base register (held now)'));
    for (const r of reports) expect(r.content, r.fileName).toMatch(/\bVAS,/);
    for (const r of [...reports, labels])
      expect(r.content, r.fileName).toContain('Not tax or financial advice.');
    // Sold 4 for $60 that cost $40, held over 12 months: $20, or $10 after the discount.
    expect(labels.content).toContain('net_capital_gain,10');
    expect(new Set(saved.map((r) => r.fileName)).size).toBe(8);
  });

  it('offers no Account or Holding filter on the files for a tax agent, which always cover the whole taxpayer', async () => {
    await openReports();
    fireEvent.click(screen.getByRole('button', { name: 'Tax agent files' }));
    expect(await screen.findByRole('button', { name: 'CGT schedule' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Account' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Holding' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Sold securities' }));
    expect(filterPicker('Account')).toBeTruthy();
  });
});

describe('the taxable income report over $1,000 of foreign tax (ITAA 1997 s 770-75(2))', () => {
  const open = async (claimed: boolean) => {
    await renderWith(
      [activity({ type: 'DIVIDEND', date: '2026-03-01', amount: 8500, tax: 1500, id: 'd1' })],
      async (store) => {
        await store.saveAssetDefaults({ assetId: 'VAS', structure: 'ordinary_share' });
        await store.save(
          divAnn('d1', { taxFieldMeans: 'foreign', frankedAud: 0, unfrankedAud: 10000 }),
          2026,
        );
        if (claimed)
          await store.saveSettings(
            settings({
              foreignTaxClaim: [{ taxpayerId: 'me', fy: 2026, claimAud: 1000, taxPaidAud: 1500 }],
            }),
          );
      },
      {},
      'reports',
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Taxable income' }));
    expect(await screen.findByText('Foreign tax paid')).toBeTruthy();
  };

  it('asks for the claim while there is no answer', async () => {
    await open(false);
    expect(screen.getByText(/say what you claim at 20O/)).toBeTruthy();
  });

  it('says 20O is the amount claimed once answered, not the tax paid', async () => {
    await open(true);
    expect(screen.getByText(/20O on the Summary is the amount you claimed/)).toBeTruthy();
    expect(screen.queryByText(/say what you claim at 20O/)).toBeNull();
  });
});

describe('holdings priced in a foreign currency', () => {
  it('are valued in AUD, with the rate noted once however many parcels there are', async () => {
    const bought = (date: string) => activity({ type: 'BUY', date, quantity: 10, unitPrice: 10 });
    await renderWith(
      [bought('2024-01-10'), bought('2024-02-10')],
      undefined,
      {
        quoteHistory: async () => [{ date: today, close: 12, currency: 'USD' }],
        audRates: async () => ({ USD: [{ date: today, rate: 1.5 }] }),
      },
      'reports',
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Unrealised CGT' }));
    await waitFor(() => expect(rowOf('2024-01-10').textContent).toContain('$180.00'));
    expect(screen.getAllByText(/The USD price of 2026-03-15 is converted at 1.5/)).toHaveLength(1);
  });

  it('with no exchange rates, stay without a value and Needs review', async () => {
    await renderWith(
      [activity({ type: 'BUY', date: '2024-01-10', quantity: 10, unitPrice: 10 })],
      undefined,
      {
        quoteHistory: async () => [{ date: today, close: 12, currency: 'USD' }],
        audRates: async () => {
          throw new Error('not permitted');
        },
      },
      'reports',
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Unrealised CGT' }));
    await waitFor(() => expect(rowOf('2024-01-10').textContent).toContain('Needs review'));
    // Neither the US dollar price nor the value it would give is shown.
    expect(rowOf('2024-01-10').textContent).toContain('$0.00');
    expect(rowOf('2024-01-10').textContent).not.toMatch(/\$12(0)?\.00/);
  });
});

describe('a holding with no recent price', () => {
  it('is valued at it in both reports, when a payment since had left the price by its record date', async () => {
    const returned = activity({
      id: 'roc',
      type: 'DIVIDEND',
      subtype: 'RETURN_OF_CAPITAL',
      date: '2026-02-13',
      amount: 80,
    });
    await renderWith(
      [
        activity({ type: 'BUY', date: '2024-01-10', quantity: 1000, unitPrice: 0.6 }),
        activity({ type: 'SELL', date: '2026-02-11', quantity: 900, unitPrice: 0.4 }),
        returned,
      ],
      async (store) => {
        await store.saveAssetDefaults({ assetId: 'VAS', structure: 'ordinary_share' });
        await store.save(
          divAnn('roc', {
            recordDate: '2026-02-09',
            fingerprint: activityFingerprint(returned),
          }),
          2026,
        );
      },
      { quoteHistory: async () => [{ date: '2026-02-09', close: 0.5, currency: 'AUD' }] },
      'reports',
    );
    // Ex-date Friday 6 February, so the price of the 9th had fallen for it: 100 units at $0.50.
    expect(await screen.findAllByText('$50.00')).not.toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Unrealised CGT' }));
    await waitFor(() => expect(rowOf('2024-01-10').textContent).toContain('$50.00'));
    expect(rowOf('2024-01-10').textContent).not.toContain('Needs review');
  });
});
