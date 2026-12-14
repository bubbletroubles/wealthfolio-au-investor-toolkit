// Prices in a foreign currency, converted to AUD for the reports (design spec, "Foreign
// currency"). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { performanceReport } from './performance';
import { closeOn, convertPrices, priceCurrencies, quoteOn, type PriceQuote } from './prices';
import { buy } from './test-helpers';
import { transitionClose } from './transition';
import { unrealisedReport } from './unrealised';

const usd = (date: string, close: number): PriceQuote => ({ date, close, currency: 'USD' });
const RATES = {
  USD: [
    { date: '2026-06-01', rate: 1.4 },
    { date: '2025-06-30', rate: 1.6 },
    { date: '2026-06-10', rate: 1.5 },
  ],
};
const vas = (quotes: PriceQuote[], rates = RATES) => convertPrices({ VAS: quotes }, rates).VAS!;

describe('foreign prices in AUD', () => {
  it("each close is converted at its own day's rate, or the last one up to 7 days before", () => {
    const quotes = vas([usd('2026-06-01', 100), usd('2026-06-08', 100), usd('2026-06-10', 100)]);
    expect(quotes.map((q) => q.close)).toEqual([140, 140, 150]);
    expect(quotes[1]).toMatchObject({
      currency: 'AUD',
      converted: { currency: 'USD', rate: 1.4, rateDate: '2026-06-01' },
    });
  });

  it('a close with no rate that recent, or only a later one, is not used', () => {
    expect(closeOn(vas([usd('2026-06-09', 100)]), '2026-06-09')).toBeNull();
    expect(closeOn(vas([usd('2025-06-29', 100)]), '2025-06-29')).toBeNull();
    expect(closeOn(vas([usd('2026-06-10', 100)], { USD: [] }), '2026-06-10')).toBeNull();
  });

  it('an AUD close is used over a converted one on the same day', () => {
    const aud: PriceQuote = { date: '2026-06-10', close: 149, currency: 'AUD' };
    expect(quoteOn(vas([usd('2026-06-10', 100), aud]), '2026-06-10')).toEqual(aud);
  });

  it('a price in aud needs no rate', () => {
    const aud = { date: '2026-06-10', close: 149, currency: 'aud' };
    expect(priceCurrencies({ VAS: [aud] })).toEqual([]);
    expect(closeOn(vas([aud]), '2026-06-10')).toBe(149);
  });

  it('prices in pence are hundredths of a pound', () => {
    const pence = { date: '2026-06-10', close: 250, currency: 'GBp' };
    expect(priceCurrencies({ VAS: [pence, usd('2026-06-10', 1)], X: [] })).toEqual(['GBP', 'USD']);
    const prices = convertPrices({ VAS: [pence] }, { GBP: [{ date: '2026-06-10', rate: 2 }] });
    expect(closeOn(prices.VAS, '2026-06-10')).toBeCloseTo(5);
  });
});

describe('reports value a holding priced in a foreign currency', () => {
  const r = computeTax({
    activities: [buy('2025-01-10', 10, 100)],
    annotations: [],
    assetDefaults: [],
  });
  const prices = { VAS: vas([usd('2025-06-30', 100), usd('2026-06-10', 100)]) };
  const note =
    "The USD price of 2026-06-10 is converted at 1.5 Australian dollars, Wealthfolio's rate for 2026-06-10.";

  it('Performance: start and end values each at their own rate, Estimated, naming the rate', () => {
    const row = performanceReport({
      activities: r.parcelInput.activities,
      income: [],
      statements: [],
      prices,
      start: '2025-07-01',
      end: '2026-06-10',
    }).rows[0]!;
    // The price in US dollars didn't move: the loss is the exchange rate's.
    expect(row).toMatchObject({ startValue: 1600, endValue: 1500, capitalGain: -100 });
    expect(row.status).toBe('estimated');
    expect(row.notes).toContain(note);
  });

  it('Unrealised CGT: the value and gain in AUD, naming the rate', () => {
    const row = unrealisedReport(r.parcels, prices, '2026-06-10', {
      taxpayer: { entity: 'individual' },
    }).rows[0]!;
    expect(row).toMatchObject({ marketValue: 1500, gain: 500, status: 'estimated' });
    expect(row.notes).toEqual([note]);
  });

  it('Unrealised CGT after 1 July 2027: the rate of the 30 June 2027 price is named too (s 112-155, s 112-175)', () => {
    const at = {
      USD: [
        { date: '2027-06-30', rate: 1.5 },
        { date: '2028-08-01', rate: 1.6 },
      ],
    };
    const later = convertPrices({ VAS: [usd('2027-06-30', 100), usd('2028-08-01', 110)] }, at);
    const rate =
      "The USD price of 2027-06-30 is converted at 1.5 Australian dollars, Wealthfolio's rate for 2027-06-30.";
    for (const acquired of ['2025-01-10', '1984-01-10']) {
      const { parcels } = computeTax({
        activities: [buy(acquired, 10, 100)],
        annotations: [],
        assetDefaults: [],
      });
      const notes = (saved?: number) =>
        unrealisedReport(parcels, later, '2028-08-01', {
          taxpayer: { entity: 'individual' },
          ...(saved && {
            transitionValues: { VAS: { valuePerUnitAud: saved, status: 'confirmed' as const } },
          }),
        }).rows[0]!.notes;
      expect(notes()).toContain(rate);
      expect(notes(150)).not.toContain(rate);
    }
  });

  it('30 June 2027 values are filled in from AUD prices only', () => {
    expect(transitionClose([usd('2027-06-30', 100)])).toBeNull();
  });
});
