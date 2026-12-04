// @vitest-environment jsdom
// 30 June 2027 values screen (ITAA 1997 s 112-155; design spec, "CGT changes from 1 July 2027").
// Synthetic fixtures only.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { DataAdapter } from '../../sdk/adapter';
import { AnnotationStore, MemoryStore } from '../../store/annotations';
import { TransitionCard } from './TransitionCard';
import '../shared/test-utils'; // matchMedia shim, and cleanup after each test

const holding = { assetId: 'VAS', symbol: 'VAS', accountIds: ['acc1'], snapshot: undefined };

function setup(quotes: { date: string; close: number; currency: string }[]) {
  const store = new AnnotationStore(new MemoryStore());
  const adapter = { store, quoteHistory: async () => quotes } as unknown as DataAdapter;
  return { store, adapter };
}

describe('30 June 2027 values (s 112-155)', () => {
  it('before 1 July 2027 says when it can be recorded, with nothing to enter', () => {
    const { adapter } = setup([]);
    render(
      <TransitionCard
        adapter={adapter}
        holdings={[holding]}
        asOf="2026-11-30"
        onSaved={() => undefined}
      />,
    );
    expect(screen.getByText(/You can record it here from 1 July 2027/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('after 30 June 2027 fills in the close from Wealthfolio and saves it for the holding', async () => {
    const { adapter, store } = setup([
      { date: '2027-06-30', close: 101.25, currency: 'AUD' },
      { date: '2027-07-01', close: 99, currency: 'AUD' },
    ]);
    render(
      <TransitionCard
        adapter={adapter}
        holdings={[holding]}
        asOf="2027-07-05"
        onSaved={() => undefined}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Fill in closing prices from Wealthfolio' }),
    );
    await waitFor(() =>
      expect((screen.getByLabelText('30 June 2027 price for VAS') as HTMLInputElement).value).toBe(
        '101.25',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () =>
      expect(await store.loadAll()).toContainEqual(
        expect.objectContaining({
          kind: 'transition_snapshot',
          assetId: 'VAS',
          valuePerUnitAud: 101.25,
          valuationSource: 'quote',
          priceDate: '2027-06-30',
        }),
      ),
    );
  });

  it('with no close in Wealthfolio, says so; a price typed in is saved as manual', async () => {
    const { adapter, store } = setup([]);
    render(
      <TransitionCard
        adapter={adapter}
        holdings={[holding]}
        asOf="2027-07-05"
        onSaved={() => undefined}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Fill in closing prices from Wealthfolio' }),
    );
    expect(await screen.findByText(/No AUD close in Wealthfolio/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('30 June 2027 price for VAS'), {
      target: { value: '100' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () =>
      expect(await store.loadAll()).toContainEqual(
        expect.objectContaining({
          kind: 'transition_snapshot',
          valuePerUnitAud: 100,
          valuationSource: 'manual',
        }),
      ),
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
    render(
      <TransitionCard
        adapter={adapter}
        holdings={holdings}
        asOf="2027-07-05"
        onSaved={() => undefined}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Fill in closing prices from Wealthfolio' }),
    );
    await waitFor(() =>
      expect((screen.getByLabelText('30 June 2027 price for BBB') as HTMLInputElement).value).toBe(
        '50',
      ),
    );
    expect(
      screen.getByText(/Couldn't read Wealthfolio's prices for this holding \(no price provider\)/),
    ).toBeTruthy();
  });
});

describe('the card shows what is saved unless you have something unsaved', () => {
  const snap = (value: number, priceDate = '2027-06-30') => ({
    kind: 'transition_snapshot' as const,
    assetId: 'VAS',
    valuePerUnitAud: value,
    valuationSource: 'manual' as const,
    priceDate,
    status: 'confirmed' as const,
    updatedAt: '2027-07-02T00:00:00Z',
  });
  const adapterWith = (
    quoteHistory: (id: string) => Promise<{ date: string; close: number; currency: string }[]>,
  ) => ({ store: new AnnotationStore(new MemoryStore()), quoteHistory }) as unknown as DataAdapter;
  const input = (symbol = 'VAS') =>
    screen.getByLabelText(`30 June 2027 price for ${symbol}`) as HTMLInputElement;

  it('a value saved elsewhere replaces an untouched row', () => {
    const adapter = adapterWith(async () => []);
    const { rerender } = render(
      <TransitionCard
        adapter={adapter}
        holdings={[{ ...holding, snapshot: snap(100) }]}
        asOf="2027-07-05"
        onSaved={() => undefined}
      />,
    );
    expect(input().value).toBe('100');
    rerender(
      <TransitionCard
        adapter={adapter}
        holdings={[{ ...holding, snapshot: snap(120) }]}
        asOf="2027-07-05"
        onSaved={() => undefined}
      />,
    );
    expect(input().value).toBe('120');
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
  });

  it('a holding that appears when the filters change shows its saved value', () => {
    const adapter = adapterWith(async () => []);
    const other = {
      assetId: 'IOZ',
      symbol: 'IOZ',
      accountIds: ['acc1'],
      snapshot: { ...snap(33), assetId: 'IOZ' },
    };
    const { rerender } = render(
      <TransitionCard
        adapter={adapter}
        holdings={[holding]}
        asOf="2027-07-05"
        onSaved={() => undefined}
      />,
    );
    rerender(
      <TransitionCard
        adapter={adapter}
        holdings={[holding, other]}
        asOf="2027-07-05"
        onSaved={() => undefined}
      />,
    );
    expect(input('IOZ').value).toBe('33');
  });

  it('prices can’t be typed while a lookup runs, so a lookup never replaces a typed value', async () => {
    let finish: (q: { date: string; close: number; currency: string }[]) => void = () => undefined;
    const adapter = adapterWith(() => new Promise((resolve) => (finish = resolve)));
    render(
      <TransitionCard
        adapter={adapter}
        holdings={[holding]}
        asOf="2027-07-05"
        onSaved={() => undefined}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Fill in closing prices from Wealthfolio' }),
    );
    expect(input().disabled).toBe(true);
    finish([{ date: '2027-06-30', close: 100, currency: 'AUD' }]);
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(input().value).toBe('100');
  });

  it('a value saved while a lookup waited wins over the lookup’s result', async () => {
    let finish: (q: { date: string; close: number; currency: string }[]) => void = () => undefined;
    const adapter = adapterWith(() => new Promise((resolve) => (finish = resolve)));
    const { rerender } = render(
      <TransitionCard
        adapter={adapter}
        holdings={[holding]}
        asOf="2027-07-05"
        onSaved={() => undefined}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Fill in closing prices from Wealthfolio' }),
    );
    rerender(
      <TransitionCard
        adapter={adapter}
        holdings={[{ ...holding, snapshot: snap(120) }]}
        asOf="2027-07-05"
        onSaved={() => undefined}
      />,
    );
    finish([{ date: '2027-06-30', close: 100, currency: 'AUD' }]);
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(input().value).toBe('120');
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
  });

  it('an unsaved fetched quote gives way to a value saved elsewhere, so Save can’t overwrite it', async () => {
    const adapter = adapterWith(async () => [{ date: '2027-06-30', close: 100, currency: 'AUD' }]);
    const { rerender } = render(
      <TransitionCard
        adapter={adapter}
        holdings={[holding]}
        asOf="2027-07-05"
        onSaved={() => undefined}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Fill in closing prices from Wealthfolio' }),
    );
    await waitFor(() => expect(input().value).toBe('100'));
    rerender(
      <TransitionCard
        adapter={adapter}
        holdings={[{ ...holding, snapshot: snap(105) }]}
        asOf="2027-07-05"
        onSaved={() => undefined}
      />,
    );
    await waitFor(() => expect(input().value).toBe('105'));
    fireEvent.click(
      screen.getByRole('button', { name: 'Fill in closing prices from Wealthfolio' }),
    );
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(input().value).toBe('105');
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
  });

  it('a price typed in over a fetched one is dated 30 June 2027 and saved as manual', async () => {
    const adapter = adapterWith(async () => [{ date: '2027-06-29', close: 99, currency: 'AUD' }]);
    render(
      <TransitionCard
        adapter={adapter}
        holdings={[holding]}
        asOf="2027-07-05"
        onSaved={() => undefined}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Fill in closing prices from Wealthfolio' }),
    );
    await waitFor(() => expect(input().value).toBe('99'));
    expect(screen.getByText('2027-06-29 (Wealthfolio)')).toBeTruthy();
    fireEvent.change(input(), { target: { value: '101' } });
    expect(screen.getByText('2027-06-30')).toBeTruthy();
  });

  it('a repeat lookup that fails drops the earlier unsaved quote', async () => {
    let calls = 0;
    const adapter = adapterWith(async () => {
      calls += 1;
      if (calls === 1) return [{ date: '2027-06-30', close: 100, currency: 'AUD' }];
      throw new Error('offline');
    });
    render(
      <TransitionCard
        adapter={adapter}
        holdings={[holding]}
        asOf="2027-07-05"
        onSaved={() => undefined}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Fill in closing prices from Wealthfolio' }),
    );
    await waitFor(() => expect(input().value).toBe('100'));
    fireEvent.click(
      screen.getByRole('button', { name: 'Fill in closing prices from Wealthfolio' }),
    );
    await waitFor(() => expect(screen.getByText(/offline/)).toBeTruthy());
    expect(input().value).toBe('');
  });
});

describe('unsaved entries are kept until saved and shown', () => {
  const adapterWith = (
    quoteHistory: () => Promise<{ date: string; close: number; currency: string }[]>,
  ) => ({ store: new AnnotationStore(new MemoryStore()), quoteHistory }) as unknown as DataAdapter;
  const input = () => screen.getByLabelText('30 June 2027 price for VAS') as HTMLInputElement;

  it('filling in closing prices doesn’t replace a price you typed', async () => {
    const adapter = adapterWith(async () => [{ date: '2027-06-30', close: 99, currency: 'AUD' }]);
    render(
      <TransitionCard
        adapter={adapter}
        holdings={[holding]}
        asOf="2027-07-05"
        onSaved={() => undefined}
      />,
    );
    fireEvent.change(input(), { target: { value: '12.34' } });
    fireEvent.click(
      screen.getByRole('button', { name: 'Fill in closing prices from Wealthfolio' }),
    );
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(input().value).toBe('12.34');
  });

  it('after Save the row keeps the value until the reload shows it saved', async () => {
    const adapter = adapterWith(async () => []);
    render(
      <TransitionCard
        adapter={adapter}
        holdings={[holding]}
        asOf="2027-07-05"
        onSaved={() => undefined}
      />,
    );
    fireEvent.change(input(), { target: { value: '12.34' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(input().value).toBe('12.34');
  });
});
