// What the toolbar has chosen (design spec, "Taxpayers and filters"). Kept outside App because
// each sidebar entry (AU Investor, AU Reports) mounts its own App: the figures checked on one
// and the files saved from the other must be for the same taxpayer, year and holdings.
import { useSyncExternalStore } from 'react';
import type { ChartRange } from '../../engine';
import { NO_FILTER, type RegisterFilter } from './filters';

interface Selection {
  /** Null until one is chosen: App then picks the default. */
  taxpayerId: string | null;
  fy: number | null;
  /** The Account and Holding filters, and the taxpayer they were set for. */
  filter: RegisterFilter;
  filterTaxpayerId: string | null;
  /** The Performance report's period. */
  range: ChartRange;
  /** Whether the Summary is laid out by label or by holding. */
  summaryBy: SummaryBy;
}

export type SummaryBy = 'label' | 'holding';

const INITIAL: Selection = {
  taxpayerId: null,
  fy: null,
  filter: NO_FILTER,
  filterTaxpayerId: null,
  range: '1Y',
  summaryBy: 'label',
};

let current = INITIAL;
const listeners = new Set<() => void>();

function update(change: Partial<Selection>) {
  current = { ...current, ...change };
  listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Go back to the defaults: when the add-on is turned off, and between tests. */
export const forgetSelection = () => update(INITIAL);

const selectFy = (fy: number) => update({ fy });
const selectSummaryBy = (summaryBy: SummaryBy) => update({ summaryBy });
const selectRange = (range: ChartRange) => update({ range });
/** Another taxpayer has other accounts, so the filters are cleared. */
const selectTaxpayer = (taxpayerId: string) =>
  update(
    taxpayerId === current.taxpayerId
      ? {}
      : { taxpayerId, filter: NO_FILTER, filterTaxpayerId: null },
  );
const selectFilter = (filterTaxpayerId: string, filter: RegisterFilter) =>
  update({ filter, filterTaxpayerId });

/** The selection both sidebar entries share, for this session only (it is not saved). */
export function useSelection() {
  const selection = useSyncExternalStore(subscribe, () => current);
  return {
    ...selection,
    /** The filters, if they were set for this taxpayer (the default one can change in Settings). */
    filterFor: (taxpayerId: string) =>
      selection.filterTaxpayerId === taxpayerId ? selection.filter : NO_FILTER,
    selectFy,
    selectRange,
    selectSummaryBy,
    selectTaxpayer,
    selectFilter,
  };
}
