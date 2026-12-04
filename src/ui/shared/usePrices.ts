import { useQuery } from '@tanstack/react-query';
import type { PriceQuote } from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';

/** Prefix of every price query, cleared with the tax data when Wealthfolio's portfolio updates. */
export const PRICES_QUERY_KEY = ['au-prices'] as const;

/**
 * Price history for the given assets, from Wealthfolio's quotes (design spec, "Portfolio
 * reports"). An asset whose history can't be read gets none, so the report marks it
 * Needs review instead of failing whole.
 */
export function usePrices(adapter: DataAdapter, assetIds: string[]) {
  const ids = [...new Set(assetIds)].sort();
  return useQuery<Record<string, PriceQuote[]>>({
    queryKey: [...PRICES_QUERY_KEY, ids.join('|')],
    queryFn: async () => {
      const entries = await Promise.all(
        ids.map(async (id) => [id, await adapter.quoteHistory(id).catch(() => [])] as const),
      );
      return Object.fromEntries(entries);
    },
    staleTime: 5 * 60 * 1000,
  });
}
