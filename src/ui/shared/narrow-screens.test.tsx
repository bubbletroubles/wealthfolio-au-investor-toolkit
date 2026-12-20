// @vitest-environment jsdom
// The phone layout shared by every tab (design spec, "Narrow screens"). Synthetic fixtures only.
// Each tab's own rows are tested beside it.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  atPhoneWidth,
  openView,
  PHONE_ACTIVITIES as activities,
  renderWith,
  tickYears,
} from './test-utils';

describe('on a phone (design spec, "Narrow screens")', () => {
  atPhoneWidth();
  afterEach(() => {
    delete (Element.prototype as Partial<Element>).getAnimations;
  });

  it('keeps the disclaimer to one line, with the full notice a tap away, and leaves out the subtitle', async () => {
    await renderWith(activities);
    expect(await screen.findByText(/^Not tax or financial advice/)).toBeTruthy();
    expect(screen.queryByText(/registered tax agent/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Full notice' })).toBeTruthy();
    expect(screen.queryByText(/A toolkit for Australian investors/)).toBeNull();
  });

  it('puts the toggle and the year on one row, and Account and Holding behind Filters, which counts what is set', async () => {
    await renderWith(activities);
    fireEvent.click(await screen.findByRole('tab', { name: 'Capital gains' }));
    const toolbar = await screen.findByRole('toolbar');
    expect(toolbar.contains(screen.getByRole('tab', { name: 'Gains' }))).toBe(true);
    // One taxpayer: nothing to choose, so no picker.
    expect(screen.queryByLabelText('Taxpayer')).toBeNull();
    expect(screen.getByLabelText('Financial year')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Account/ })).toBeNull();
    // The sheet's scroll area asks for its animations, which jsdom hasn't got. Only for this test:
    // with them, tabs wait for a fade before the last one leaves the page.
    Element.prototype.getAnimations = () => [];
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    // A sheet from the bottom, as on Wealthfolio's Holdings page: pick any number, then Done.
    const sheet = await screen.findByRole('dialog', { name: 'Filters' });
    const holdings = within(within(sheet).getByRole('group', { name: 'Holding' }));
    const ticked = (name: string) =>
      holdings.getByRole('checkbox', { name }).getAttribute('aria-checked');
    expect(ticked('All holdings')).toBe('true');
    fireEvent.click(holdings.getByRole('checkbox', { name: 'VAS' }));
    expect([ticked('All holdings'), ticked('VAS')]).toEqual(['false', 'true']);
    expect(within(sheet).getByRole('group', { name: 'Account' })).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button', { name: /^Filters\s*1$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reset filters' })).toBeTruthy();
  });

  it('shows Reset filters without opening Filters when only the years differ from the default', async () => {
    await renderWith(activities);
    await openView('Tax statements');
    await tickYears('All years');
    expect(screen.getByRole('button', { name: 'Reset filters' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Filters' }).getAttribute('aria-expanded')).toBe(
      'false',
    );
  });
});
