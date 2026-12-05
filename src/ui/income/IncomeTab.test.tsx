// @vitest-environment jsdom
// Income: dividends and distributions for the year. Synthetic fixtures only.
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { atPhoneWidth, PHONE_ACTIVITIES, renderWith } from '../shared/test-utils';

describe('on a phone (design spec, "Narrow screens")', () => {
  atPhoneWidth();

  it('lists payments as rows that open in place, with Edit', async () => {
    await renderWith(PHONE_ACTIVITIES);
    fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
    const row = await screen.findByRole('button', { name: /VAS.*Paid 2025-10-15/ });
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(row);
    expect(screen.getByText('45-day rule')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
  });
});
