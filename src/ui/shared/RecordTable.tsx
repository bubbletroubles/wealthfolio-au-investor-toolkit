// The add-on's long tables, drawn with Wealthfolio's own DataTable as its Holdings page does
// (design spec, "Long tables"): column headings that sort, a Columns menu, a Status filter, and
// a box that scrolls on its own, so a wide table never makes the page scroll sideways. A phone
// gets a card per row instead, with every column a tap away.
import {
  DataTable,
  DataTableColumnHeader,
  Icons,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@wealthfolio/ui';
import { type ComponentProps, type ReactNode, useEffect, useMemo, useRef } from 'react';
import type { ReviewReason, Status } from '../../engine';
import { Money, STATUS_LABEL, StatusChip } from './bits';
import { Details, ListRow, ListRows } from './ListRows';
import { useNarrow } from './narrow';

interface Reviewed {
  status: Status;
  reasons?: ReviewReason[];
}

/** `R` is a row; `T` the total row, whose figures have the same names. */
export interface RecordColumn<R, T = never> {
  id: string;
  label: string;
  cell: (r: R) => ReactNode;
  /** What the heading sorts by; a column without it can't be sorted. */
  sort?: (r: R) => string | number | null | undefined;
  /** The total row's cell; left out, it is blank. */
  total?: (t: T) => ReactNode;
  /** Amounts and units line up on the right. */
  right?: boolean;
  /** Kept on one line, such as a date. Amounts always are. */
  nowrap?: boolean;
  /** Explains the heading, from a button beside it. */
  help?: string;
  /** Off until ticked in the Columns menu. */
  hidden?: boolean;
  /** Buttons rather than a figure: no heading, and always shown. */
  actions?: boolean;
}

type Entry<R> = { row: R } | { row: null };
type TableProps<R> = ComponentProps<typeof DataTable<Entry<R>, unknown>>;

const STATUS_FILTER = {
  id: 'status',
  title: 'Status',
  options: (['confirmed', 'estimated', 'needs_review'] as const).map((value) => ({
    value,
    label: STATUS_LABEL[value],
  })),
};

const compare = (a: unknown, b: unknown) =>
  typeof a === 'number' && typeof b === 'number'
    ? a - b
    : String(a ?? '').localeCompare(String(b ?? ''));

export function RecordTable<R, T extends Reviewed = never>({
  rows,
  columns,
  review,
  statusHelp,
  totals,
  rowKey,
  phone,
}: {
  rows: R[];
  /** The first names the row, so it is always shown. Status is added after the last figure. */
  columns: RecordColumn<R, T>[];
  review: (r: R) => Reviewed;
  statusHelp?: string;
  /** Adds up the rows given: every row, or those the Status filter leaves. */
  totals?: (rows: R[]) => T;
  rowKey: (r: R) => string;
  /** The phone card: what sits beside the first column. Not given where the screen has its own. */
  phone?: { amount: string; meta: (r: R) => ReactNode };
}) {
  const narrow = useNarrow();
  const data = useMemo<Entry<R>[]>(
    () => [...(totals ? [{ row: null }] : []), ...rows.map((row) => ({ row }))],
    // Only whether there is a total row matters here; its figures are worked out as it is drawn.
    [rows, totals != null],
  );
  // The table treats a cell's function as a component, so a new one on every draw would throw
  // away what is open or focused in the cell. These stay the same and read the latest props.
  const latest = useRef({ columns, review, totals, rowKey });
  latest.current = { columns, review, totals, rowKey };
  // The table itself, for showing a column later: it reads the starting columns only once.
  const grid = useRef<{
    getColumn: (id: string) => { toggleVisibility: (on: boolean) => void } | undefined;
  }>(null);
  const hidden = columns.filter((c) => c.hidden).map((c) => c.id);
  // A column that gains an amount, say from a longer period, must come into view. The rest of
  // what was chosen (filter, sorting, columns) stays.
  const wasHidden = useRef(hidden);
  useEffect(() => {
    for (const id of wasHidden.current)
      if (!hidden.includes(id)) grid.current?.getColumn(id)?.toggleVisibility(true);
    wasHidden.current = hidden;
  }, [hidden.join()]);
  const shape = JSON.stringify(
    columns.map((c) => [c.id, c.label, c.right, c.help, c.nowrap, c.actions, c.sort != null]),
  );
  const defs = useMemo<TableProps<R>['columns']>(() => {
    const spec = (id: string) => latest.current.columns.find((c) => c.id === id);
    const status: RecordColumn<R, T> = {
      id: 'status',
      label: 'Status',
      help: statusHelp,
      cell: () => null,
    };
    const at = columns.findIndex((c) => c.actions);
    const all =
      at < 0 ? [...columns, status] : [...columns.slice(0, at), status, ...columns.slice(at)];
    return all.map((c, i) => ({
      id: c.id,
      meta: { label: c.label },
      accessorFn: (e: Entry<R>) =>
        e.row == null
          ? undefined
          : c.id === 'status'
            ? latest.current.review(e.row).status
            : (spec(c.id)?.sort?.(e.row) ?? undefined),
      // Rows with nothing in the column go last, whichever way it is sorted.
      sortUndefined: 'last',
      enableSorting: c.id === 'status' || c.sort != null,
      // Every figure carries a status (CLAUDE.md), so that column can't be hidden either.
      enableHiding: i > 0 && c.id !== 'status' && !c.actions,
      sortingFn: (a, b, id) => compare(a.getValue(id), b.getValue(id)),
      filterFn: (r, id, chosen: string[]) =>
        r.original.row == null || chosen.includes(r.getValue(id)),
      header: ({ column, table }) => {
        grid.current = table;
        const help = c.help && <HeadingHelp label={c.label} help={c.help} />;
        return c.actions ? null : (
          <div className={`flex items-center gap-1 ${c.right ? 'justify-end' : ''}`}>
            {/* Before a heading on the right, which has to end where its figures do. Clear of the
                heading's button, which reaches back over what is before it. */}
            {c.right && help && <span className="me-2 flex">{help}</span>}
            <DataTableColumnHeader column={column} title={c.label} />
            {!c.right && help}
          </div>
        );
      },
      cell: ({ row, table }) => {
        const now = latest.current;
        let content: ReactNode;
        if (row.original.row != null) {
          const r = row.original.row;
          content = c.id === 'status' ? <StatusChip {...now.review(r)} /> : spec(c.id)?.cell(r);
        } else {
          const shown = table
            .getFilteredRowModel()
            .rows.flatMap((x) => (x.original.row == null ? [] : [x.original.row]));
          const t = now.totals!(shown);
          const filtered = table.getState().columnFilters.length > 0;
          content =
            i === 0 ? (
              filtered ? (
                `Total of ${shown.length} shown`
              ) : (
                'Total'
              )
            ) : c.id === 'status' ? (
              <StatusChip status={t.status} reasons={t.reasons} />
            ) : (
              spec(c.id)?.total?.(t)
            );
        }
        const total = row.original.row == null ? 'font-medium' : '';
        // Under its heading's text, which the button of a heading that sorts insets.
        const sorts = c.id === 'status' || c.sort != null;
        const inset = c.actions || !sorts ? '' : c.right ? 'pe-4' : 'ps-1';
        return (
          // Keyed by record: the table keys rows by position, so an open Needs review panel would
          // otherwise move to whichever row takes that place.
          <div
            key={row.original.row == null ? 'total' : now.rowKey(row.original.row)}
            className={`${inset} ${c.right ? 'text-end' : ''} ${c.right || c.nowrap ? 'whitespace-nowrap' : ''} ${total}`}
          >
            {content}
          </div>
        );
      },
    }));
  }, [shape, statusHelp]);

  if (narrow && phone) {
    const [first, ...others] = columns;
    const amount = columns.find((c) => c.id === phone.amount)!;
    const t = totals?.(rows);
    return (
      <ListRows>
        {t && (
          <ListRow
            title="Total"
            amount={amount.total?.(t)}
            meta={`${rows.length} ${rows.length === 1 ? 'item' : 'items'}`}
            status={t.status}
            reasons={t.reasons}
            details={
              <Details items={others.flatMap((c) => (c.total ? [[c.label, c.total(t)]] : []))} />
            }
          />
        )}
        {rows.map((r) => (
          <ListRow
            key={rowKey(r)}
            title={first!.cell(r)}
            amount={amount.cell(r)}
            meta={phone.meta(r)}
            {...review(r)}
            details={<Details items={others.map((c) => [c.label, c.cell(r)])} />}
          />
        ))}
      </ListRows>
    );
  }

  return (
    // Rows as tall as Holdings' own.
    <div className="[&_td]:py-2.5">
      <DataTable
        data={data}
        columns={defs}
        filters={[STATUS_FILTER]}
        defaultColumnVisibility={Object.fromEntries(hidden.map((id) => [id, false]))}
        pinRowsToTop={(e) => e.row == null}
        showColumnToggle
        scrollable
        // Already inside a card. No storageKey: it saves to browser storage, which Wealthfolio
        // blocks in add-ons.
        card={false}
      />
    </div>
  );
}

/** An amount, with an optional percentage under it. */
export function Figure({ value, pct }: { value: number; pct?: number | null }) {
  return (
    <>
      <Money value={value} />
      {pct != null && (
        <div className="text-muted-foreground text-xs tabular-nums">{(pct * 100).toFixed(2)}%</div>
      )}
    </>
  );
}

/** What a column heading means, on hover or focus. */
function HeadingHelp({ label, help }: { label: string; help: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={`About ${label}`}
        className="text-muted-foreground focus-visible:ring-ring rounded-full focus-visible:ring-2"
      >
        <Icons.Info className="size-4" />
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-xs">{help}</TooltipContent>
    </Tooltip>
  );
}
