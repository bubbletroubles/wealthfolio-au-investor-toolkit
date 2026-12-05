// @vitest-environment jsdom
// Synthetic fixtures only (CLAUDE.md, "Data privacy").
// Capital gains: choosing a sale’s parcels.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { act as activity } from '../../engine/test-helpers';
import { AnnotationStore } from '../../store/annotations';
import { atPhoneWidth, PHONE_ACTIVITIES, renderWith } from '../shared/test-utils';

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
    fireEvent.change(await screen.findByLabelText('Parcels for this sale'), {
      target: { value: 'lifo' },
    });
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
