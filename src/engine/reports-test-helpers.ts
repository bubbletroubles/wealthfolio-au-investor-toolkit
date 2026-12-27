// Shared by the tests that every CSV carries every figure it is made from (design spec, "Reports
// and exports"). Each file has a list saying which column each field goes in, or why it is left
// out. The lists name every field of the type, so a new field fails the type check until its
// column is decided. Synthetic fixtures only (CLAUDE.md, "Data privacy").
import { computeTax, type TaxYearResult } from './compute';
import type { CsvReport, ReportContext } from './reports';
import { act, settings } from './test-helpers';
import type { Status } from './types';

export const ctx: ReportContext = {
  accountName: (id) => `Account ${id}, main`,
  footer: ['Not tax or financial advice.'],
  generatedAt: '2026-12-01T00:00:00Z',
};
export const STATUS: Record<Status, string> = {
  confirmed: 'Confirmed',
  estimated: 'Estimated',
  needs_review: 'Needs review',
};

/** The columns a field fills, each with the text expected, or why the file leaves it out. */
export type Columns<R> = { [K in keyof Required<R>]: Record<string, (r: R) => unknown> | string };
export const as = <R>(column: string, value: (r: R) => unknown) => ({ [column]: value });

/** The file's cells, quoted text undone. */
export function parse(text: string): string[][] {
  return text
    .split('\r\n')
    .map((line) =>
      [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) =>
        m[1] != null ? m[1].replace(/""/g, '"') : (m[2] ?? ''),
      ),
    );
}

/** The table in a file: its headings, and the rows under them to the next blank line. */
export function tableOf({ csv }: CsvReport, firstColumn: string) {
  const all = parse(csv);
  const at = all.findIndex((r) => r[0] === firstColumn && r.length > 1);
  const end = all.findIndex((r, i) => i > at && r.every((c) => c === ''));
  return { head: all[at]!, rows: all.slice(at + 1, end) };
}

const text = (v: unknown) => (v == null ? '' : String(v));

/**
 * A file against what it is made from: each row's cells by heading and its width, beside what the
 * list of columns says they should be. Equal when every field is in its column, no column is
 * unaccounted for and every row, a total included, is as wide as the headings.
 */
export function compare<R>(
  file: CsvReport,
  firstColumn: string,
  data: R[],
  columns: Columns<R>,
  more: Record<string, (r: R) => unknown> = {},
) {
  const { head, rows } = tableOf(file, firstColumn);
  const wanted: Record<string, (r: R) => unknown> = { ...more };
  for (const c of Object.values(columns) as (Record<string, (r: R) => unknown> | string)[])
    if (typeof c !== 'string') Object.assign(wanted, c);
  return {
    rows,
    got: {
      columns: [...head].sort(),
      widths: rows.map((r) => r.length),
      cells: data.map((_, i) => Object.fromEntries(head.map((h, j) => [h, rows[i]?.[j]]))),
    },
    want: {
      columns: Object.keys(wanted).sort(),
      widths: rows.map(() => head.length),
      cells: data.map((d) =>
        Object.fromEntries(Object.entries(wanted).map(([h, f]) => [h, text(f(d))])),
      ),
    },
  };
}

export const year = (over: Partial<TaxYearResult> = {}): TaxYearResult => ({
  ...computeTax({
    activities: [act({ type: 'DIVIDEND', date: '2025-01-10', amount: 1 })],
    annotations: [],
    assetDefaults: [],
    settings: settings(),
    asOf: '2025-02-01',
  }).years[0]!,
  ...over,
});

export const REASONS = 'on screen only: the status says it needs review';
export const ID = 'internal id';
export const SYMBOL = 'the holding’s symbol is shown';
