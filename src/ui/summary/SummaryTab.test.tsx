// @vitest-environment jsdom
// Synthetic fixtures only (CLAUDE.md, "Data privacy").
// The Summary: myTax labels for a year (design spec, "Tax return label summary (individual)").
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { act as activity } from '../../engine/test-helpers';
import { renderWith } from '../shared/test-utils';

const trade = (type: 'BUY' | 'SELL', date: string, unitPrice: number) =>
  activity({ type, date, quantity: 10, unitPrice, amount: 10 * unitPrice, fee: 0 });

describe('the Summary from FY 2027/28', () => {
  it('says 18H and 18A are Estimated while the ATO has not published that year’s return', async () => {
    await renderWith([trade('BUY', '2020-01-10', 10), trade('SELL', '2027-08-01', 15)]);
    expect(await screen.findByText(/has not\s+published its tax return yet/)).toBeTruthy();
  });

  it('says nothing of it for an earlier year', async () => {
    await renderWith([trade('BUY', '2020-01-10', 10), trade('SELL', '2026-03-01', 15)]);
    await screen.findAllByText('18A');
    expect(screen.queryByText(/has not\s+published its tax return yet/)).toBeNull();
  });
});
