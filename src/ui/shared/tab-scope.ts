// What the toolbar above the tabs offers on each tab (design spec, "Taxpayers and filters").
import type { YearMode } from './filters';

/**
 * The Year slot per tab: one year required (figures belong to a year), optional
 * ("All years" offered), "Held now" for what is held today, or none.
 */
export const TAB_YEAR_MODE: Record<string, YearMode> = {
  summary: 'required',
  cgt: 'required',
  income: 'required',
  reports: 'required',
  statements: 'optional',
  parcels: 'now',
  inbox: 'optional',
};

/** Tabs with no toolbar: Settings covers the whole profile, Diagnostics the raw data. */
export const NO_TOOLBAR_TABS = new Set(['settings', 'diagnostics']);

/** Tabs with lists, which get the Account and Holding filters. */
export const LIST_TABS = new Set(['cgt', 'income', 'statements', 'parcels', 'inbox', 'reports']);

/**
 * The Year slot on the Reports tab follows the report: Performance offers "All years" (since
 * first purchase), so the report needs no period control of its own; Unrealised CGT values
 * what is held today; the others belong to one year.
 */
export const REPORT_YEAR_MODE: Record<string, YearMode> = {
  files: 'required',
  performance: 'optional',
  taxable: 'required',
  sold: 'required',
  unrealised: 'now',
};
