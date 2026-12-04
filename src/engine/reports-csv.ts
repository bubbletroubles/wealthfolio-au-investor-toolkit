// CSV building blocks shared by the year exports (reports.ts) and the portfolio reports
// (reports-portfolio.ts): cell escaping, the DRAFT header and the disclaimer footer.
import { fyLabel } from './dates';
import type { TaxYearResult } from './compute';
import type { Status } from './types';

export const STATUS_TEXT: Record<Status, string> = {
  confirmed: 'Confirmed',
  estimated: 'Estimated',
  needs_review: 'Needs review',
};

export interface ReportContext {
  /** Account id → name, for readable rows. */
  accountName: (accountId: string) => string;
  /** Lines added at the end of every export: the disclaimer and the rules applied. */
  footer: string[];
  /** When the export was made (ISO). */
  generatedAt: string;
}

export interface CsvReport {
  fileName: string;
  csv: string;
}

export type Cell = string | number | boolean | null | undefined;

/**
 * One CSV cell. Text that a spreadsheet would read as a formula (starting with =, +, -
 * or @) gets a leading apostrophe, since account names and symbols are typed by users.
 */
export function csvCell(v: Cell): string {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  const text = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const money = (n: number) => Math.round(n * 100) / 100;

export function csv(rows: Cell[][]): string {
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/**
 * Leading rows: what the file is, and DRAFT while anything in the year is unconfirmed.
 * filter names the Account or Holding filter when the file covers only part of the year.
 */
export function header(
  title: string,
  year: TaxYearResult,
  unconfirmed: number,
  filter?: string | null,
): Cell[][] {
  const who = filter ? `${year.taxpayer.name}, ${filter} only` : year.taxpayer.name;
  const rows: Cell[][] = [[`${title} - ${who} - ${fyLabel(year.fy)}`]];
  if (filter) {
    rows.push([
      `FILTERED - only ${filter}, not the whole year for ${year.taxpayer.name}. It will not match the label summary. Do not lodge from this file.`,
    ]);
  }
  if (unconfirmed > 0) {
    rows.push([
      `DRAFT - ${unconfirmed} figure${unconfirmed === 1 ? '' : 's'} in this file not Confirmed. Do not lodge from this file as it is.`,
    ]);
  } else if (year.status !== 'confirmed') {
    rows.push([
      'DRAFT - other figures for this year are not Confirmed (see Needs data). Do not lodge from this file as it is.',
    ]);
  }
  rows.push([]);
  return rows;
}

export function footer(ctx: ReportContext, year: TaxYearResult): Cell[][] {
  return [
    [],
    [
      `Generated ${ctx.generatedAt.slice(0, 10)}. Items in Needs data for this year: ${year.issues.length}.`,
    ],
    ...ctx.footer.map((l) => [l]),
  ];
}

export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'taxpayer';
export const fileName = (year: TaxYearResult, what: string, filter?: string | null) =>
  `au-tax-${slug(year.taxpayer.name)}-fy${year.fy}-${what}${filter ? `-filtered-${slug(filter)}` : ''}.csv`;
