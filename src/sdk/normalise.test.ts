import type { ActivityDetails } from '@wealthfolio/addon-sdk';
import { describe, expect, it } from 'vitest';
import {
  normaliseActivities,
  normaliseDrafts,
  quoteDay,
  rateDay,
  toLocalDate,
  toNumber,
} from './normalise';

describe('toLocalDate (design spec: dates arrive as ISO strings)', () => {
  it('keeps a UTC-midnight row on the same day in Sydney', () => {
    expect(toLocalDate('2026-10-16T00:00:00+00:00')).toBe('2026-10-16');
  });
  it('moves a CSV row stored as local midnight in UTC to the right local day', () => {
    expect(toLocalDate('2026-02-09T13:00:00+00:00')).toBe('2026-02-10'); // AEDT
    expect(toLocalDate('2026-05-03T14:00:00+00:00')).toBe('2026-05-04'); // AEST
  });
  it('uses the given timezone', () => {
    expect(toLocalDate('2026-02-09T16:00:00Z', 'Australia/Perth')).toBe('2026-02-10');
  });
  it('passes a plain date through', () => {
    expect(toLocalDate('2026-06-30')).toBe('2026-06-30');
  });
});

describe('toNumber', () => {
  it('parses decimal strings and rejects junk', () => {
    expect(toNumber('125.5')).toBe(125.5);
    expect(toNumber(7)).toBe(7);
    expect(toNumber(null)).toBeNull();
    expect(toNumber('abc')).toBeNull();
  });
});

describe('normaliseActivities', () => {
  const row = (status: ActivityDetails['status']): ActivityDetails =>
    ({
      id: `x-${status}`,
      activityType: 'BUY',
      status,
      date: '2026-02-09T13:00:00Z' as unknown as Date,
      quantity: '1',
      unitPrice: '40.25',
      amount: '40.25',
      fee: '0',
      currency: 'AUD',
      needsReview: false,
      createdAt: '2026-02-10T00:00:00Z' as unknown as Date,
      updatedAt: '2026-02-10T00:00:00Z' as unknown as Date,
      assetId: 'asset-1',
      accountId: 'acc-1',
      accountName: 'Broker',
      accountCurrency: 'AUD',
      assetSymbol: 'ABC',
    }) as ActivityDetails;

  it('drafts are kept apart, only to spot an AMIT adjustment already drafted', () => {
    expect(normaliseDrafts([row('POSTED'), row('DRAFT')]).map((a) => a.id)).toEqual(['x-DRAFT']);
  });

  it('keeps only POSTED rows (design spec: DRAFT, PENDING and VOID are returned too)', () => {
    const out = normaliseActivities([row('POSTED'), row('VOID'), row('DRAFT'), row('PENDING')]);
    expect(out.map((a) => a.id)).toEqual(['x-POSTED']);
    expect(out[0]).toMatchObject({ date: '2026-02-10', quantity: 1, amount: 40.25, symbol: 'ABC' });
  });
});

describe('quote days (Wealthfolio buckets daily quotes by UTC day)', () => {
  it('uses the UTC date, whatever the local timezone', () => {
    expect(quoteDay('2027-07-01T00:00:00Z')).toBe('2027-07-01');
    expect(quoteDay('2027-06-30T23:30:00Z')).toBe('2027-06-30');
    expect(quoteDay('2027-06-30')).toBe('2027-06-30');
    expect(quoteDay('nonsense')).toBeNull();
  });
});

describe("an exchange rate's day is its London day (Yahoo stamps rates at midnight there)", () => {
  it('in British summer time, 23:00 UTC is the next day', () => {
    expect(rateDay('2024-06-04T23:00:00Z')).toBe('2024-06-05');
  });
  it('in winter it is the UTC day', () => {
    expect(rateDay('2024-01-10T00:00:00Z')).toBe('2024-01-10');
    expect(rateDay('2024-01-10T23:00:00Z')).toBe('2024-01-10');
  });
  it('a plain date is kept, and nonsense is null', () => {
    expect(rateDay('2024-06-04')).toBe('2024-06-04');
    expect(rateDay('nonsense')).toBeNull();
  });
});
