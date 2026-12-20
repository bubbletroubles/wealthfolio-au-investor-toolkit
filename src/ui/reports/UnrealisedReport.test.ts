// The Unrealised CGT report's discount wording (design spec, "Portfolio reports"). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { buy } from '../../engine/test-helpers';
import { computeTax, unrealisedReport, type UnrealisedOptions } from '../../engine';
import { discountText } from './UnrealisedReport';

const parcels = (date: string) =>
  computeTax({ activities: [buy(date, 100, 10)], annotations: [], assetDefaults: [] }).parcels;
const prices = {
  VAS: [
    { date: '2027-06-30', close: 15, currency: 'AUD' },
    { date: '2027-08-15', close: 16, currency: 'AUD' },
  ],
};
const textFor = (bought: string, options: UnrealisedOptions, asOf = '2027-08-15') =>
  discountText(unrealisedReport(parcels(bought), prices, asOf, options).rows[0]!);

describe('when the parcel gets the discount, as the report words it', () => {
  it('a deemed sale keeps the discount on the gain to 30 June 2027 (s 112-160)', () => {
    expect(textFor('2025-01-10', { taxpayer: { entity: 'individual' } })).toBe(
      'Deemed sale at 30 June 2027: gain to then only',
    );
  });

  it('a foreign resident gets none, and has no deemed sale (s 115-105, s 112-155(1)(d))', () => {
    expect(
      textFor('2025-01-10', { taxpayer: { entity: 'individual', residency: 'foreign_resident' } }),
    ).toBe('None (foreign resident: no deemed sale)');
  });

  it('a pre-CGT parcel needs none before 1 July 2027, since its gain is disregarded (s 104-10(5))', () => {
    expect(
      discountText(
        unrealisedReport(
          parcels('1980-03-01'),
          { VAS: [{ date: '2026-12-01', close: 16, currency: 'AUD' }] },
          '2026-12-01',
          {
            taxpayer: { entity: 'individual' },
          },
        ).rows[0]!,
      ),
    ).toBe('Not needed: gain disregarded');
  });

  it('a pre-CGT parcel from 1 July 2027 gets none for an individual, and keeps the capital letters in the rule (s 112-175)', () => {
    expect(textFor('1980-03-01', { taxpayer: { entity: 'individual' } })).toBe(
      'None (pre-CGT (bought before 20 September 1985))',
    );
  });

  it('a pre-CGT parcel from 1 July 2027 with no 30 June 2027 value says it needs one, not that its gain is disregarded (s 112-175(3))', () => {
    expect(
      discountText(
        unrealisedReport(
          parcels('1980-03-01'),
          { VAS: [{ date: '2027-08-15', close: 16, currency: 'AUD' }] },
          '2027-08-15',
          {
            taxpayer: { entity: 'individual' },
          },
        ).rows[0]!,
      ),
    ).toBe('Needs the 30 June 2027 value');
  });

  it('a parcel bought from 1 July 2027 keeps "July" capitalised', () => {
    expect(textFor('2027-07-10', { taxpayer: { entity: 'individual' } })).toBe(
      'None (bought from 1 July 2027)',
    );
  });
});
