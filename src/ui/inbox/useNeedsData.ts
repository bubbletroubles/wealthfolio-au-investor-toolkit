// What Needs data lists: everyone's items, whichever taxpayer the other tabs are on, and its own
// year, Account and Holding filters, so none chosen elsewhere hides an item (design spec, "Needs
// data").
import { useMemo, useState } from 'react';
import type { Issue, TaxActivity } from '../../engine';
import { EXCLUDED_TAXPAYER_ID, taxpayerOfAccount } from '../../engine';
import {
  holdingsIn,
  isFiltered,
  matchesFilter,
  NO_FILTER,
  possibleFilter,
} from '../shared/filters';
import { useSelection } from '../shared/selection';
import type { TaxData } from '../shared/useTaxData';
import { ticksOnOffer, type YearTicks } from '../shared/year-ticks';
import { itemsShown, yearsWithItems } from './items';

export function useNeedsData(
  data: TaxData | undefined,
  byActivity: Map<string, TaxActivity>,
  fyStart: string,
) {
  const { inboxFilter, selectInboxFilter } = useSelection();
  const [ticked, setTicked] = useState<YearTicks | undefined>();
  // Accounts in someone's tax return: nothing is needed for the others.
  const included = useMemo(
    () =>
      new Set(
        (data?.settings.accounts ?? [])
          .filter((a) => a.taxpayerId !== EXCLUDED_TAXPAYER_ID)
          .map((a) => a.accountId),
      ),
    [data],
  );
  const all = useMemo(
    () =>
      (data?.result.issues ?? []).filter((i: Issue) => {
        const accountId = i.accountId ?? byActivity.get(i.activityId ?? '')?.accountId;
        return i.taxpayerId != null || accountId == null || included.has(accountId);
      }),
    [data, byActivity, included],
  );
  const activities = data?.portfolio.activities ?? [];
  const years = yearsWithItems(data?.result.years.map((y) => y.fy) ?? [], all, byActivity, fyStart);
  // Ticks whose years are all gone are dropped, not only hidden, so they don't come back.
  const kept = ticksOnOffer(ticked, years);
  if (data && ticked != null && kept == null) setTicked(undefined);
  const ticks: YearTicks = kept ?? 'all';
  const filter = possibleFilter(inboxFilter, activities, included);
  return {
    /** Every item there is, for the count beside the tabs. */
    all,
    shown: itemsShown(all, {
      byActivity,
      fyStart,
      filter,
      ticks,
      ownerOf: (id) => taxpayerOfAccount(data?.settings, id),
    }),
    years,
    ticks,
    onTicks: setTicked,
    filter,
    onFilter: (f: typeof filter) =>
      selectInboxFilter({
        accountIds: f.accountIds,
        // Holdings left alone are kept as chosen, as on the other tabs (App's `setFilter`).
        assetIds: f.assetIds === filter.assetIds ? inboxFilter.assetIds : f.assetIds,
      }),
    accounts: (data?.portfolio.accounts ?? []).filter((a) => included.has(a.id)),
    holdings: holdingsIn(
      activities,
      (id) =>
        included.has(id) &&
        matchesFilter({ ...NO_FILTER, accountIds: filter.accountIds }, id, null),
    ),
    canReset: isFiltered(filter) || ticks !== 'all',
    reset: () => {
      selectInboxFilter(NO_FILTER);
      setTicked(undefined);
    },
  };
}
