import { useQuery } from '@tanstack/react-query';
import { convertPrices, priceCurrencies, type PriceQuote } from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';

/** Prefix of every price query, cleared with the tax data when Wealthfolio's portfolio updates. */
export const PRICES_QUERY_KEY = ['au-prices'] as const;

const PRICE_REQUESTS_AT_ONCE = 4;

/**
 * Price history for the given assets, from Wealthfolio's quotes (design spec, "Portfolio
 * reports"), in AUD: foreign prices are converted at each day's rate. An asset whose history can't be read gets none, so the report marks it
 * Needs review instead of failing whole.
 */
export function usePrices(adapter: DataAdapter, assetIds: string[]) {
  const ids = [...new Set(assetIds)].sort();
  return useQuery<Record<string, PriceQuote[]>>({
    queryKey: [...PRICES_QUERY_KEY, ids.join('|')],
    queryFn: async () => {
      // A few at a time, so a large portfolio doesn't send every history request at once.
      const out: Record<string, PriceQuote[]> = {};
      let next = 0;
      const worker = async () => {
        while (next < ids.length) {
          const id = ids[next++]!;
          out[id] = await adapter.quoteHistory(id).catch(() => []);
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(PRICE_REQUESTS_AT_ONCE, ids.length) }, worker),
      );
      const currencies = priceCurrencies(out);
      if (currencies.length === 0) return out;
      return convertPrices(out, await adapter.audRates(currencies).catch(() => ({})));
    },
    staleTime: 5 * 60 * 1000,
  });
}
