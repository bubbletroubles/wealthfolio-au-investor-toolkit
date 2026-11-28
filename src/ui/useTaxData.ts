import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { computeTax, type ComputeResult } from '../engine';
import type { DataAdapter, PortfolioData } from '../sdk/adapter';

export const TAX_QUERY_KEY = ['au-tax', 'result'] as const;

export interface TaxData {
  portfolio: PortfolioData;
  result: ComputeResult;
  hasSettings: boolean;
}

/** Load activities and annotations, then recalculate everything in memory (design spec, "Derived, not stored"). */
export function useTaxData(adapter: DataAdapter) {
  const client = useQueryClient();

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    adapter
      .onPortfolioUpdated(() => client.invalidateQueries({ queryKey: TAX_QUERY_KEY }))
      .then((fn) => (cancelled ? fn() : (unlisten = fn)))
      .catch(() => undefined);
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [adapter, client]);

  return useQuery<TaxData>({
    queryKey: TAX_QUERY_KEY,
    queryFn: async () => {
      const [portfolio, annotations, settings, assetDefaults] = await Promise.all([
        adapter.load(),
        adapter.store.loadAll(),
        adapter.store.loadSettings(),
        adapter.store.loadAssetDefaults(),
      ]);
      const result = computeTax({
        activities: portfolio.activities,
        annotations,
        assetDefaults,
        settings,
        fyStart: portfolio.fyStart,
      });
      return { portfolio, result, hasSettings: settings != null };
    },
    // Never show stale numbers after a failure (design spec, "States").
    retry: 1,
  });
}
