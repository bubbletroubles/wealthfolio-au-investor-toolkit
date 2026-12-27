// The screen open and what the toolbar has chosen (design spec, "Navigation" and "Taxpayers and
// filters"). Kept outside App because Wealthfolio mounts it afresh each time its page is opened:
// going to a transaction or a price there and back must not lose the user's place.
import { useSyncExternalStore } from 'react';
import type { ChartRange } from '../../engine';
import { NO_FILTER, type RegisterFilter } from './filters';
import type { Section, View } from './sections';

interface Selection {
  /** The screen open, and the one last open in each section. */
  view: View;
  lastViews: Partial<Record<Section, View>>;
  /** Null until one is chosen: App then picks the default. */
  taxpayerId: string | null;
  fy: number | null;
  /** The Account and Holding filters, and the taxpayer they were set for. */
  filter: RegisterFilter;
  filterTaxpayerId: string | null;
  /** Needs data's own, as it lists everyone's items. */
  inboxFilter: RegisterFilter;
  /** The Performance report's period. */
  range: ChartRange;
  /** Whether the Summary is laid out by label or by holding. */
  summaryBy: SummaryBy;
}

export type SummaryBy = 'label' | 'holding';

const INITIAL: Selection = {
  view: 'performance',
  lastViews: {},
  taxpayerId: null,
  fy: null,
  filter: NO_FILTER,
  filterTaxpayerId: null,
  inboxFilter: NO_FILTER,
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

export const selectView = (view: View, section: Section) =>
  update({ view, lastViews: { ...current.lastViews, [section]: view } });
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
const selectInboxFilter = (inboxFilter: RegisterFilter) => update({ inboxFilter });

/** The selection, for this session only (it is not saved). */
export function useSelection() {
  const selection = useSyncExternalStore(subscribe, () => current);
  return {
    ...selection,
    /** The filters, if they were set for this taxpayer (the default one can change in Settings). */
    filterFor: (taxpayerId: string) =>
      selection.filterTaxpayerId === taxpayerId ? selection.filter : NO_FILTER,
    selectView,
    selectFy,
    selectRange,
    selectSummaryBy,
    selectTaxpayer,
    selectFilter,
    selectInboxFilter,
  };
}
