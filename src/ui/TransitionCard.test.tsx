// @vitest-environment jsdom
// 30 June 2027 values screen (ITAA 1997 s 112-155; design spec, "CGT changes from 1 July 2027").
// Synthetic fixtures only.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { DataAdapter } from '../sdk/adapter';
import { AnnotationStore, MemoryStore } from '../store/annotations';
import { TransitionCard } from './TransitionCard';

afterEach(cleanup);

const holding = { assetId: 'VAS', symbol: 'VAS', accountIds: ['acc1'], snapshot: undefined };

function setup(quotes: { date: string; close: number; currency: string }[]) {
  const store = new AnnotationStore(new MemoryStore());
  const adapter = { store, quoteHistory: async () => quotes } as unknown as DataAdapter;
  return { store, adapter };
}

describe('30 June 2027 values (s 112-155)', () => {
  it('before 1 July 2027 says when it can be recorded, with nothing to enter', () => {
    const { adapter } = setup([]);
    render(<TransitionCard adapter={adapter} holdings={[holding]} asOf="2026-11-30" timeZone="Australia/Sydney" onSaved={() => undefined} />);
    expect(screen.getByText(/You can record it here from 1 July 2027/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('after 30 June 2027 fills in the close from Wealthfolio and saves it for the holding', async () => {
    const { adapter, store } = setup([
      { date: '2027-06-30', close: 101.25, currency: 'AUD' },
      { date: '2027-07-01', close: 99, currency: 'AUD' },
    ]);
    render(<TransitionCard adapter={adapter} holdings={[holding]} asOf="2027-07-05" timeZone="Australia/Sydney" onSaved={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Fill in closing prices from Wealthfolio' }));
    await waitFor(() => expect((screen.getByLabelText('30 June 2027 price for VAS') as HTMLInputElement).value).toBe('101.25'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () =>
      expect(await store.loadAll()).toContainEqual(
        expect.objectContaining({ kind: 'transition_snapshot', assetId: 'VAS', valuePerUnitAud: 101.25, valuationSource: 'quote', priceDate: '2027-06-30' }),
      ),
    );
  });

  it('with no close in Wealthfolio, says so; a price typed in is saved as manual', async () => {
    const { adapter, store } = setup([]);
    render(<TransitionCard adapter={adapter} holdings={[holding]} asOf="2027-07-05" timeZone="Australia/Sydney" onSaved={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Fill in closing prices from Wealthfolio' }));
    expect(await screen.findByText(/No AUD close in Wealthfolio/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('30 June 2027 price for VAS'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () =>
      expect(await store.loadAll()).toContainEqual(expect.objectContaining({ kind: 'transition_snapshot', valuePerUnitAud: 100, valuationSource: 'manual' })),
    );
  });
});

describe('filling in closing prices', () => {
  it('a failed lookup for one holding notes it and carries on with the rest', async () => {
    const store = new AnnotationStore(new MemoryStore());
    const adapter = {
      store,
      quoteHistory: async (assetId: string) => {
        if (assetId === 'AAA') throw new Error('no price provider');
        return [{ date: '2027-06-30', close: 50, currency: 'AUD' }];
      },
    } as unknown as DataAdapter;
    const holdings = [
      { assetId: 'AAA', symbol: 'AAA', accountIds: ['acc1'], snapshot: undefined },
      { assetId: 'BBB', symbol: 'BBB', accountIds: ['acc1'], snapshot: undefined },
    ];
    render(<TransitionCard adapter={adapter} holdings={holdings} asOf="2027-07-05" timeZone="Australia/Sydney" onSaved={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Fill in closing prices from Wealthfolio' }));
    await waitFor(() => expect((screen.getByLabelText('30 June 2027 price for BBB') as HTMLInputElement).value).toBe('50'));
    expect(screen.getByText(/Couldn't read Wealthfolio's prices for this holding \(no price provider\)/)).toBeTruthy();
  });
});
