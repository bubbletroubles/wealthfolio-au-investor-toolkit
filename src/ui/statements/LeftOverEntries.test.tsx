// @vitest-environment jsdom
// Cost base entries no annual tax statement matches, on screen (design spec, "Entries no statement
// matches"; ITAA 1997 s 104-107B). Synthetic data only.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { act, amma, buy } from '../../engine/test-helpers';
import type { AnnotationStore } from '../../store/annotations';
import { INBOX_TITLES } from '../shared/fixes';
import { openItems, openView, renderWith } from '../shared/test-utils';

const pay = act({ id: 'pay', type: 'DIVIDEND', date: '2026-01-16', amount: 100 });
const old = act({
  id: 'old',
  type: 'ADJUSTMENT',
  subtype: 'RETURN_OF_CAPITAL',
  date: '2026-06-30',
  amount: 10,
  notes: 'AMIT cost base net amount. Created by Australian Investor Toolkit.',
});
const acts = [buy('2025-07-01', 100, 10), pay, old];
const corrected = async (s: AnnotationStore) => {
  await s.saveAssetDefaults({ assetId: 'VAS', structure: 'etf_amit' });
  await s.save(amma([pay], { amit: { excess: 14 } }), 2026);
};

describe('a corrected statement with its old entry still in Wealthfolio (s 104-107B)', () => {
  it('is on the Tax statements row, with no second change to add, until it is kept', async () => {
    const { store } = await renderWith(acts, corrected);
    await openView('Tax statements');
    expect(await screen.findByText(/Wealthfolio has a \$10\.00 return of capital/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Draft cost base change' })).toBeNull();
    // Its ID is saved, so it is still known once its comment is changed.
    expect((await store.loadAdjustments()).old).toMatchObject({ made: true });

    fireEvent.click(screen.getByRole('button', { name: 'It’s something else' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(
      within(dialog).getByText(/old tax statement figure, or part of the new one/),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    expect(await screen.findByRole('button', { name: 'Draft cost base change' })).toBeTruthy();
    expect((await store.loadAdjustments()).old).toMatchObject({ made: true });
    expect((await store.loadAdjustments()).old!.kept).toBeTruthy();
  });

  it('is in Needs data, with a way to open it', async () => {
    await renderWith(acts, corrected);
    const items = await openItems(INBOX_TITLES.amit_adjustment_no_statement);
    expect(within(items).getByRole('button', { name: 'Open in Wealthfolio' })).toBeTruthy();
    expect(within(items).getByRole('button', { name: 'It’s something else' })).toBeTruthy();
    await waitFor(() =>
      expect(screen.queryByText(INBOX_TITLES.amit_adjustment_not_posted)).toBeNull(),
    );
  });

  it('stays listed once its statement is deleted', async () => {
    await renderWith(acts);
    const items = await openItems(INBOX_TITLES.amit_adjustment_no_statement);
    expect(within(items).getByText(/no annual tax statement matches it/)).toBeTruthy();
    fireEvent.click(within(items).getByRole('button', { name: 'It’s something else' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/enter that statement in this add-on/)).toBeTruthy();
    expect(within(dialog).queryByText(/new one/)).toBeNull();
  });
});

describe('changing the statement through its page (s 104-107B)', () => {
  const matching = async (s: AnnotationStore) => {
    await s.saveAssetDefaults({ assetId: 'VAS', structure: 'etf_amit' });
    await s.save(amma([pay], { amit: { excess: 10 } }), 2026);
  };
  const open = async () => {
    await openView('Tax statements');
    expect(await screen.findByText('In Wealthfolio')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Open' })[0]!);
    await screen.findByRole('button', { name: 'Delete statement' });
  };

  it('saving a corrected figure lists the old entry and offers nothing on top', async () => {
    await renderWith(acts, matching);
    await open();
    fireEvent.change(document.getElementById('au-st-excess')!, { target: { value: '14' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Wealthfolio has a \$10\.00 return of capital/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Draft cost base change' })).toBeNull();
  });

  it('deleting it lists the entry left in Wealthfolio', async () => {
    await renderWith(acts, matching);
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Delete statement' }));
    const confirm = screen.queryByRole('alertdialog');
    if (confirm) fireEvent.click(within(confirm).getByRole('button', { name: /Delete/ }));
    await openView('Needs data');
    expect(await screen.findByText(INBOX_TITLES.amit_adjustment_no_statement)).toBeTruthy();
  });
});

describe('a statement with both sides and an entry left over (s 104-107B)', () => {
  const both = async (s: AnnotationStore) => {
    await s.saveAssetDefaults({ assetId: 'VAS', structure: 'etf_amit' });
    await s.save(amma([pay], { amit: { excess: 14, shortfall: 4 } }), 2026);
  };

  it('asks on its row to correct the figures, and on its page shows both', async () => {
    await renderWith(acts, both);
    await openView('Tax statements');
    expect(await screen.findByText(/Correct the figures: excess or shortfall/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Open' })[0]!);
    const said = await screen.findByText(/The statement says/);
    expect(said.textContent).toBe('The statement says $14.00 excess and $4.00 shortfall.');
  });
});
