// @vitest-environment jsdom
// The phone layout shared by every tab (design spec, "Narrow screens"). Synthetic fixtures only.
// Each tab's own rows are tested beside it.
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { atPhoneWidth, openView, PHONE_ACTIVITIES as activities, renderWith } from './test-utils';

describe('on a phone (design spec, "Narrow screens")', () => {
  atPhoneWidth();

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
    expect(screen.queryByLabelText('Account')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    fireEvent.change(screen.getByLabelText('Holding'), { target: { value: 'VAS' } });
    expect(screen.getByRole('button', { name: /^Filters\s*1$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reset filters' })).toBeTruthy();
  });

  it('shows Reset filters without opening Filters when only the years differ from the default', async () => {
    await renderWith(activities);
    await openView('Tax statements');
    fireEvent.change(await screen.findByLabelText('Financial year'), { target: { value: 'all' } });
    expect(screen.getByRole('button', { name: 'Reset filters' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Filters' }).getAttribute('aria-expanded')).toBe(
      'false',
    );
  });
});
