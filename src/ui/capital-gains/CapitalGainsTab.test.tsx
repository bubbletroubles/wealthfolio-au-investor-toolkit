// @vitest-environment jsdom
// Synthetic fixtures only (CLAUDE.md, "Data privacy").
// Capital gains: choosing a sale’s parcels.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Disposal, TaxYearResult } from '../../engine';
import { act as activity } from '../../engine/test-helpers';
import { AnnotationStore } from '../../store/annotations';
import { CapitalGains } from './CapitalGainsTab';
import {
  atPhoneWidth,
  PHONE_ACTIVITIES,
  pickFilter,
  renderWith,
  select,
} from '../shared/test-utils';

describe('choosing a sale’s parcels from Capital gains (design spec, "Parcel management")', () => {
  it('a save that finishes after its sheet was cancelled doesn’t close the sheet opened again for the same sale', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    await renderWith(
      [
        activity({
          type: 'BUY',
          date: '2024-03-20',
          quantity: 100,
          unitPrice: 10,
          amount: 1000,
          fee: 0,
        }),
        activity({
          type: 'BUY',
          date: '2025-01-20',
          quantity: 100,
          unitPrice: 12,
          amount: 1200,
          fee: 0,
        }),
        activity({
          type: 'SELL',
          date: '2026-03-01',
          quantity: 100,
          unitPrice: 15,
          amount: 1500,
          fee: 0,
          id: 's1',
        }),
      ],
      async (store) => {
        const save = store.save.bind(store);
        store.save = async (...args: Parameters<AnnotationStore['save']>) => {
          await gate;
          return save(...args);
        };
      },
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Capital gains' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Parcels sold' }));
    await screen.findByLabelText('Parcels for this sale');
    await select('Parcels for this sale', 'Last in, first out');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByLabelText('Parcels for this sale')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Parcels sold' }));
    expect(await screen.findByLabelText('Parcels for this sale')).toBeTruthy();
    release();
    // The old save is stored and reloaded (its close was dispatched before this shows).
    expect(await screen.findByText('This sale')).toBeTruthy();
    expect(screen.getByLabelText('Parcels for this sale')).toBeTruthy();
  });
});

describe('on a phone (design spec, "Narrow screens")', () => {
  atPhoneWidth();

  it('lists capital gains as rows, the total as a line, and opens a row in place for the rest and Parcels sold', async () => {
    await renderWith(PHONE_ACTIVITIES);
    fireEvent.click(await screen.findByRole('tab', { name: 'Capital gains' }));
    expect(await screen.findByText(/net capital gain/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    const row = screen.getByRole('button', { name: /VAS.*100 units · sold 2026-03-01/ });
    expect(row.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Cost base')).toBeNull();
    fireEvent.click(row);
    expect(row.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Cost base')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Parcels sold' })).toBeTruthy();
  });
});

describe('one row per CGT event (design spec, "Parcel management")', () => {
  // One AMIT adjustment made at two sales of the same parcel: two E10 lines with the same
  // activity and parcel, told apart by the sale (s 104-107A, s 104-107B(4)(b)).
  const e10 = (atSale: string, disposed: string): Disposal => ({
    activityId: 'adj1',
    kind: 'capital_return_excess',
    accountId: 'acc1',
    assetId: 'VAS',
    symbol: 'VAS',
    parcelId: 'p1',
    acquired: '2024-01-01',
    disposed,
    units: 0,
    proceeds: 5,
    costBase: 0,
    reducedCostBase: 0,
    gainOrLoss: 5,
    heldDays: 400,
    discountEligible: true,
    matching: null,
    atSale,
    status: 'confirmed',
    notes: [],
  });

  // One return of capital paid after two sales of the same parcel (CGT event C2, s 104-25).
  const paidAfter = (saleId: string): Disposal => ({
    ...e10('', '2026-04-01'),
    activityId: 'roc',
    atSale: undefined,
    paidAfterSale: { saleId, exDate: '2026-01-10' },
  });

  it('keys E10 and C2 lines made for two sales apart, so React keeps each row its own (s 104-107B(4)(b))', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <CapitalGains
        returns={new Set()}
        onEditReturn={() => undefined}
        year={{ cgt: { netCapitalGain: 10 } } as TaxYearResult}
        disposals={[
          e10('s1', '2026-02-01'),
          e10('s2', '2026-03-01'),
          paidAfter('s1'),
          paidAfter('s2'),
          // What is left of the parcel, with an excess over its cost base.
          { ...e10('', '2026-04-01'), activityId: 'roc', atSale: undefined },
        ]}
        filtered={false}
        choosable={new Set()}
        chosenForSale={new Set()}
        onChooseParcels={() => undefined}
      />,
    );
    expect(screen.getAllByText('VAS')).toHaveLength(5);
    expect(errors.mock.calls.flat().join(' ')).not.toMatch(/same key/);
    errors.mockRestore();
  });

  it('the ticker and Parcels sold both open the sale on that row, on each of its lines; other CGT events have neither', () => {
    const sale = (activityId: string, parcelId: string, disposed: string): Disposal => ({
      ...e10('', disposed),
      atSale: undefined,
      activityId,
      kind: 'sale',
      parcelId,
    });
    const opened: string[] = [];
    render(
      <CapitalGains
        returns={new Set()}
        onEditReturn={() => undefined}
        year={{ cgt: { netCapitalGain: 10 } } as TaxYearResult}
        disposals={[
          sale('sale1', 'p1', '2026-02-01'),
          sale('sale1', 'p2', '2026-02-01'),
          sale('sale2', 'p3', '2026-03-01'),
          e10('sale2', '2026-03-01'),
        ]}
        filtered={false}
        choosable={new Set(['sale1', 'sale2'])}
        chosenForSale={new Set()}
        onChooseParcels={(id) => opened.push(id)}
      />,
    );
    const first = screen.getAllByRole('button', { name: 'VAS sold 2026-02-01: parcels sold' });
    const second = screen.getAllByRole('button', { name: 'VAS sold 2026-03-01: parcels sold' });
    expect([first.length, second.length]).toEqual([2, 1]);
    for (const b of [...first, ...second]) fireEvent.click(b);
    expect(opened.splice(0)).toEqual(['sale1', 'sale1', 'sale2']);
    // The E10 line has its ticker as plain text, and no button.
    expect(screen.getAllByText('VAS')).toHaveLength(4);
    const buttons = screen.getAllByRole('button', { name: 'Parcels sold' });
    expect(buttons).toHaveLength(3);
    for (const b of buttons) fireEvent.click(b);
    expect(opened).toEqual(['sale1', 'sale1', 'sale2']);
  });

  it('offers Parcels sold on whichever lines of a sale are shown, and sorts Discount by days held', async () => {
    const line = (parcelId: string, heldDays: number, status: Disposal['status']): Disposal => ({
      ...e10('', '2026-02-01'),
      atSale: undefined,
      activityId: 'sale1',
      kind: 'sale',
      parcelId,
      heldDays,
      status,
    });
    render(
      <CapitalGains
        returns={new Set()}
        onEditReturn={() => undefined}
        year={{ cgt: { netCapitalGain: 10 } } as TaxYearResult}
        disposals={[
          line('p1', 1000, 'confirmed'),
          line('p2', 2500, 'confirmed'),
          line('p3', 400, 'estimated'),
        ]}
        filtered={false}
        choosable={new Set(['sale1'])}
        chosenForSale={new Set()}
        onChooseParcels={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Discount' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Asc' }));
    expect(screen.getAllByText(/^Yes \(/).map((c) => c.textContent)).toEqual([
      'Yes (400 days)',
      'Yes (1000 days)',
      'Yes (2500 days)',
    ]);
    await pickFilter('Status', 'Estimated');
    expect(screen.getAllByText(/^Yes \(/)).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Parcels sold' })).toBeTruthy();
  });

  it('from 1 July 2027 shows the deferred gain and the indexed gain after it, and which gets the discount (s 112-160)', () => {
    const sale: Disposal = {
      ...e10('', '2028-02-01'),
      atSale: undefined,
      activityId: 'sale1',
      kind: 'sale',
      units: 10,
      proceeds: 150,
      costBase: 100,
      gainOrLoss: 46,
      heldDays: 1000,
      discountEligible: false,
      post2027: {
        deferred: 20,
        deferredDiscountable: true,
        transitionValue: 120,
        gain: 26,
        costBase: 124,
        indexationFactor: 1.033,
      },
    };
    render(
      <CapitalGains
        returns={new Set()}
        onEditReturn={() => undefined}
        year={{ cgt: { netCapitalGain: 36 } } as TaxYearResult}
        disposals={[sale]}
        filtered={false}
        choosable={new Set()}
        chosenForSale={new Set()}
        onChooseParcels={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: 'Deferred gain' })).toBeTruthy();
    expect(screen.getByText('$20.00')).toBeTruthy();
    expect(screen.getByText('$26.00')).toBeTruthy();
    expect(screen.getByText('Indexed by 1.033')).toBeTruthy();
    expect(screen.getByText('Deferred gain (1000 days)')).toBeTruthy();
  });

  it('sorts Discount by days held for lines whose deferred gain gets the discount too', async () => {
    const line = (parcelId: string, heldDays: number): Disposal => ({
      ...e10('', '2028-02-01'),
      atSale: undefined,
      activityId: 'sale1',
      kind: 'sale',
      parcelId,
      heldDays,
      discountEligible: false,
      post2027: {
        deferred: 20,
        deferredDiscountable: true,
        transitionValue: 120,
        gain: 26,
        costBase: 124,
        indexationFactor: null,
      },
    });
    render(
      <CapitalGains
        returns={new Set()}
        onEditReturn={() => undefined}
        year={{ cgt: { netCapitalGain: 36 } } as TaxYearResult}
        disposals={[line('p1', 1000), line('p2', 2500), line('p3', 400)]}
        filtered={false}
        choosable={new Set()}
        chosenForSale={new Set()}
        onChooseParcels={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Discount' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Asc' }));
    expect(screen.getAllByText(/^Deferred gain \(/).map((c) => c.textContent)).toEqual([
      'Deferred gain (400 days)',
      'Deferred gain (1000 days)',
      'Deferred gain (2500 days)',
    ]);
  });
});
