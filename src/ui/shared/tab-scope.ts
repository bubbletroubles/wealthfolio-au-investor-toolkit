// What the toolbar above the tabs offers on each tab (design spec, "Taxpayers and filters").
import type { YearMode } from './filters';
import type { View } from './sections';

/**
 * The Year slot per tab: one year required (figures belong to a year), a tick
 * box per year, "Held now" for what is held today, or none.
 */
export const TAB_YEAR_MODE: Record<View, YearMode> = {
  // Its range buttons set the period for the chart and the table.
  performance: 'none',
  taxable: 'required',
  sold: 'required',
  unrealised: 'now',
  summary: 'required',
  files: 'required',
  cgt: 'required',
  income: 'ticks',
  statements: 'ticks',
  parcels: 'now',
  inbox: 'ticks',
  settings: 'none',
  diagnostics: 'none',
};

/** Tabs with no toolbar: Settings covers the whole profile, Diagnostics the raw data. */
export const NO_TOOLBAR_TABS = new Set<View>(['settings', 'diagnostics']);

/**
 * Tabs with lists, which get the Account and Holding filters; Summary's are under its labels. Not
 * the tax agent files, which always cover the whole taxpayer.
 */
export const LIST_TABS = new Set<View>([
  'performance',
  'taxable',
  'sold',
  'unrealised',
  'summary',
  'cgt',
  'income',
  'statements',
  'parcels',
  'inbox',
]);
