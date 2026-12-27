// What the toolbar above the tabs offers on each tab (design spec, "Taxpayers and filters").
import type { YearMode } from './filters';

/**
 * The Year slot per tab: one year required (figures belong to a year), a tick
 * box per year, "Held now" for what is held today, or none.
 */
export const TAB_YEAR_MODE: Record<string, YearMode> = {
  summary: 'required',
  cgt: 'required',
  income: 'ticks',
  reports: 'required',
  statements: 'ticks',
  parcels: 'now',
  inbox: 'ticks',
};

/** Tabs with no toolbar: Settings covers the whole profile, Diagnostics the raw data. */
export const NO_TOOLBAR_TABS = new Set(['settings', 'diagnostics']);

/** Tabs with lists, which get the Account and Holding filters; Summary's are under its labels. */
export const LIST_TABS = new Set([
  'summary',
  'cgt',
  'income',
  'statements',
  'parcels',
  'inbox',
  'reports',
]);

/**
 * The Year slot on the reports follows the report: hidden on Performance, whose range buttons
 * set the period for its chart and table; Unrealised CGT values what is held today; the
 * others belong to one year.
 */
export const REPORT_YEAR_MODE: Record<string, YearMode> = {
  files: 'required',
  // Its range buttons set the period for the chart and the table.
  performance: 'none',
  taxable: 'required',
  sold: 'required',
  unrealised: 'now',
};
