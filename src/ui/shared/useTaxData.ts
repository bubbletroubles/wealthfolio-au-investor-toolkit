import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';
import {
  activityFingerprint,
  addedByToolkit,
  addedForYear,
  ADJUSTMENT_REF,
  isAmitEntry,
  type AdjustmentRecords,
  type TaxActivity,
  computeTax,
  defaultSettings,
  withAccounts,
  type Annotation,
  type AssetDefaults,
  type ComputeResult,
  type Settings,
  type ComputeInput,
} from '../../engine';
import type { DataAdapter, PortfolioData } from '../../sdk/adapter';
import type { Acknowledgement } from '../../store/annotations';
import { PRICES_QUERY_KEY } from './usePrices';

export const TAX_QUERY_KEY = ['au-tax', 'result'] as const;

export interface TaxData {
  portfolio: PortfolioData;
  result: ComputeResult;
  /** What the result was worked out from, to preview a change (previewPayment). */
  input: ComputeInput;
  annotations: Annotation[];
  assetDefaults: AssetDefaults[];
  /** Saved settings with every current account present, or defaults when none are saved. */
  settings: Settings;
  hasSettings: boolean;
  ack: Acknowledgement | undefined;
  lastBackupAt: string | undefined;
}

/** Load activities and annotations, then recalculate everything in memory (design spec, "Derived, not stored"). */
export function useTaxData(adapter: DataAdapter) {
  const client = useQueryClient();

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    adapter
      .onPortfolioUpdated(() => {
        // A market data refresh updates prices, so the reports' price history goes too.
        void client.invalidateQueries({ queryKey: TAX_QUERY_KEY });
        void client.invalidateQueries({ queryKey: PRICES_QUERY_KEY });
      })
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
      const [portfolio, annotations, saved, assetDefaults, ack, lastBackupAt, records] =
        await Promise.all([
          adapter.load(),
          adapter.store.loadAll(),
          adapter.store.loadSettings(),
          adapter.store.loadAssetDefaults(),
          adapter.store.loadAck(),
          adapter.store.loadLastBackup(),
          adapter.store.loadAdjustments(),
        ]);
      await rememberFound(adapter, [...portfolio.activities, ...portfolio.drafts], records);
      const accountIds = portfolio.accounts.map((a) => a.id);
      const settings = saved ? withAccounts(saved, accountIds) : defaultSettings(accountIds);
      const input: ComputeInput = {
        activities: portfolio.activities,
        annotations,
        assetDefaults,
        settings: saved,
        fyStart: portfolio.fyStart,
        fingerprint: activityFingerprint,
        draftActivities: portfolio.drafts,
        adjustmentRecords: records,
        accountNames: Object.fromEntries(portfolio.accounts.map((a) => [a.id, a.name])),
        ...(portfolio.fx && { fx: portfolio.fx }),
        asOf: localToday(portfolio.timeZone),
      };
      return {
        portfolio,
        result: computeTax(input),
        input,
        annotations,
        assetDefaults,
        settings,
        hasSettings: saved != null,
        ack,
        lastBackupAt,
      };
    },
    // Never show stale numbers after a failure (design spec, "States").
    retry: 1,
  });
}

/**
 * Save the IDs of entries known only by their comment (those of 1.8.0 and earlier, and any
 * imported again), so they are still known if the comment is changed.
 */
async function rememberFound(
  adapter: DataAdapter,
  activities: TaxActivity[],
  records: AdjustmentRecords,
): Promise<void> {
  const found = activities.filter(
    (a) => isAmitEntry(a) && !records[a.id]?.made && addedByToolkit(a, records),
  );
  if (found.length === 0) return;
  const add = Object.fromEntries(
    found.map((a) => {
      const ref = ADJUSTMENT_REF.exec(a.notes ?? '')?.[0];
      const fy = addedForYear(a);
      return [a.id, { made: true as const, ...(ref && { ref }), ...(fy != null && { fy }) }];
    }),
  );
  // The comment still identifies them, so a failed save is only tried again next time.
  await adapter.store.rememberAdjustments(add).catch(() => undefined);
}

/** Today as YYYY-MM-DD in the Wealthfolio timezone. */
export function localToday(timeZone: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** Re-read storage and recalculate after a save. */
export function useRefresh() {
  const client = useQueryClient();
  return useCallback(() => client.invalidateQueries({ queryKey: TAX_QUERY_KEY }), [client]);
}
