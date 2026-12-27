// The add-on's long tables, drawn with Wealthfolio's own DataTable as its Holdings page does
// (design spec, "Long tables"): column headings that sort, a Columns menu, a Status filter, and
// columns that fold into the row when they don't fit, so no table scrolls sideways. A phone gets a
// card per row instead, with every column a tap away.
import {
  DataTable,
  DataTableColumnHeader,
  Icons,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@wealthfolio/ui';
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReviewReason, Status } from '../../engine';
import { Money, STATUS_LABEL, StatusChip } from './bits';
import { Details, ListRow, ListRows } from './ListRows';
import { useNarrow } from './narrow';
import { COLUMN_ATTR, showCell, useFoldedColumns } from './useFoldedColumns';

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
  /**
   * When the table is wider than its box, columns fold into the row from the right. 'first' goes
   * before those; 'never' stays, for the amount the table is about.
   */
  fold?: 'first' | 'never';
  /** Buttons rather than a figure: no heading, and always shown. */
  actions?: boolean;
}

/** A row, or the total (null); `details` is the line opened under it, with its folded columns. */
type Entry<R> = { row: R | null; details?: true };
/** The total row's key; records are keyed by their own ids. */
const TOTAL = ' total';
/** Each side of a table cell (p-4). */
const CELL_PADDING = 16;

/** How the rows are laid out. Cells read it from here, so a change never replaces the cells. */
const Layout = createContext<{
  folded: string[];
  opened: ReadonlySet<string>;
  toggle: (key: string) => void;
  width: number;
}>({ folded: [], opened: new Set(), toggle: () => {}, width: 0 });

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
  // The table treats a cell's function as a component, so a new one on every draw would throw
  // away what is open or focused in the cell. These stay the same and read the latest props.
  const latest = useRef({ columns, review, totals, rowKey });
  latest.current = { columns, review, totals, rowKey };
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const keyOf = (row: R | null) => (row == null ? TOTAL : latest.current.rowKey(row));
  const toggle = (key: string) =>
    setOpened((was) => {
      const now = new Set(was);
      if (!now.delete(key)) now.add(key);
      return now;
    });
  // The table itself, for showing a column later: it reads the starting columns only once.
  const grid = useRef<{
    setColumnVisibility: (next: (was: Record<string, boolean>) => Record<string, boolean>) => void;
  }>(null);
  const hidden = columns.filter((c) => c.hidden).map((c) => c.id);
  // A column that gains an amount, say from a longer period, must come into view. The rest of
  // what was chosen (filter, sorting, columns) stays.
  const wasHidden = useRef(hidden);
  useEffect(() => {
    for (const id of wasHidden.current)
      if (!hidden.includes(id))
        grid.current?.setColumnVisibility((was) => ({ ...was, [id]: true }));
    wasHidden.current = hidden;
  }, [hidden.join()]);
  const shape = JSON.stringify(
    columns.map((c) => [c.id, c.label, c.right, c.help, c.nowrap, c.actions, c.sort != null]),
  );
  // What the Columns menu and the Status filter leave in the table, which takes more or less room.
  const [inTable, setInTable] = useState('');
  const canFold = columns.filter((c, i) => i > 0 && !c.actions && c.fold !== 'never').reverse();
  const {
    ref: box,
    folded,
    width,
  } = useFoldedColumns(
    [...canFold.filter((c) => c.fold === 'first'), ...canFold.filter((c) => !c.fold)].map(
      (c) => c.id,
    ),
    rows,
    shape,
    inTable,
  );
  const data = useMemo<Entry<R>[]>(
    () =>
      [...(totals ? [null] : []), ...rows].flatMap((row) =>
        folded.length > 0 && opened.has(keyOf(row)) ? [{ row }, { row, details: true }] : [{ row }],
      ),
    // Only whether there is a total row matters here; its figures are worked out as it is drawn.
    [rows, totals != null, opened, folded.length > 0],
  );
  const statusOf = (e: Entry<R>) =>
    e.row == null ? undefined : latest.current.review(e.row).status;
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
        // Opened details aren't a row of their own in the Status filter's counts.
        e.row == null || (e.details && c.id === 'status')
          ? undefined
          : c.id === 'status'
            ? latest.current.review(e.row).status
            : (spec(c.id)?.sort?.(e.row) ?? undefined),
      // Rows with nothing in the column go last, whichever way it is sorted. Every row has a status.
      sortUndefined: c.id === 'status' ? false : 'last',
      enableSorting: c.id === 'status' || c.sort != null,
      // Every figure carries a status (CLAUDE.md), so that column can't be hidden either.
      enableHiding: i > 0 && c.id !== 'status' && !c.actions,
      // Details sort and filter as their row does, which keeps them under it.
      sortingFn: (a, b, id) =>
        c.id === 'status'
          ? compare(statusOf(a.original), statusOf(b.original))
          : compare(a.getValue(id), b.getValue(id)),
      filterFn: (r, _, chosen: string[]) =>
        r.original.row == null || chosen.includes(statusOf(r.original)!),
      header: ({ column, table }) => {
        grid.current = table;
        const help = c.help && <HeadingHelp label={c.label} help={c.help} />;
        const watch = i === 0 && (
          <Watch
            value={JSON.stringify([
              table.getState().columnVisibility,
              table.getState().columnFilters,
            ])}
            onChange={setInTable}
          />
        );
        return c.actions ? (
          <div {...{ [COLUMN_ATTR]: c.id }} />
        ) : (
          <Heading id={c.id} right={c.right}>
            {watch}
            {/* Before a heading on the right, which has to end where its figures do. Clear of the
                heading's button, which reaches back over what is before it. */}
            {c.right && help && <span className="me-2 flex">{help}</span>}
            <DataTableColumnHeader
              column={column}
              className={c.right && c.sort ? '-me-3' : undefined}
              // On as many lines as its words need, so the figures decide how wide the column is.
              // The host draws it as given, though it is typed as text.
              title={
                (
                  <span
                    className={`block whitespace-normal ${c.right ? 'text-end' : 'text-start'}`}
                  >
                    {c.label}
                  </span>
                ) as unknown as string
              }
            />
            {!c.right && help}
          </Heading>
        );
      },
      cell: ({ row, table }) => {
        const now = latest.current;
        const { row: r, details } = row.original;
        const shownRows = () =>
          table
            .getFilteredRowModel()
            .rows.flatMap((x) =>
              x.original.row == null || x.original.details ? [] : [x.original.row],
            );
        if (details)
          return i > 0 ? (
            <Cell id={c.id} />
          ) : (
            <FoldedFigures
              key={`${keyOf(r)}:details`}
              columns={now.columns}
              figure={(f) => (r == null ? f.total?.(now.totals!(shownRows())) : f.cell(r))}
            />
          );
        let content: ReactNode;
        if (r != null) {
          content = c.id === 'status' ? <StatusChip {...now.review(r)} /> : spec(c.id)?.cell(r);
        } else {
          const shown = shownRows();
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
        if (i === 0)
          content = (
            <div className="flex items-center gap-1">
              <div>{content}</div>
              <MoreButton
                row={keyOf(r)}
                name={r == null ? 'the total' : String(spec(c.id)?.sort?.(r) ?? keyOf(r))}
              />
            </div>
          );
        const total = r == null ? 'font-medium' : '';
        // Under its heading's text, which the button of a heading that sorts insets.
        const sorts = c.id === 'status' || c.sort != null;
        const inset = c.actions || !sorts ? '' : c.right ? 'pe-1' : 'ps-1';
        return (
          // Keyed by record: the table keys rows by position, so an open Needs review panel would
          // otherwise move to whichever row takes that place.
          <Cell
            key={keyOf(r)}
            id={c.id}
            className={`-mx-2 ${inset} ${c.right ? 'text-end' : ''} ${c.right || c.nowrap ? 'whitespace-nowrap' : ''} ${total}`}
          >
            {content}
          </Cell>
        );
      },
    }));
  }, [shape, statusHelp]);

  const layout = useMemo(() => ({ folded, opened, toggle, width }), [folded, opened, width]);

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
    <div ref={box} className="[&_td]:py-2.5">
      <Layout.Provider value={layout}>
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
      </Layout.Provider>
    </div>
  );
}

/** A cell's contents, which hide the cell itself while its column is folded. */
function Cell({
  id,
  className,
  children,
}: {
  id: string;
  className?: string;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const folded = useContext(Layout).folded.includes(id);
  useLayoutEffect(() => showCell(ref.current?.closest('td'), !folded), [folded]);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}

/** A heading, on as many lines as it needs. Its button is the host's, one line high and never
 * narrower: styled here, as Wealthfolio has no classes that change it from outside. */
function Heading({ id, right, children }: { id: string; right?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    for (const button of ref.current?.querySelectorAll('button') ?? []) {
      button.style.height = 'auto';
      button.style.flexShrink = '1';
    }
  });
  return (
    <div
      ref={ref}
      {...{ [COLUMN_ATTR]: id }}
      className={`-mx-2 flex items-center gap-1 ${right ? 'justify-end' : ''}`}
    >
      {children}
    </div>
  );
}

/** Opens a row to its folded columns, while there are some. */
function MoreButton({ row, name }: { row: string; name: string }) {
  const { folded, opened, toggle } = useContext(Layout);
  if (folded.length === 0) return null;
  const open = opened.has(row);
  return (
    <button
      type="button"
      className="text-muted-foreground hover:text-foreground p-1"
      aria-expanded={open}
      aria-label={`More figures for ${name}`}
      onClick={() => toggle(row)}
    >
      <Icons.ChevronDown className={`h-4 w-4 ${open ? 'rotate-180' : ''}`} />
    </button>
  );
}

/** The columns that didn't fit, under their row: side by side, as there is width for several. */
function FoldedFigures<R, T>({
  columns,
  figure,
}: {
  columns: RecordColumn<R, T>[];
  figure: (c: RecordColumn<R, T>) => ReactNode;
}) {
  const { folded, width } = useContext(Layout);
  return (
    // As wide as the table, without making its first column any wider.
    <div style={{ width: 0 }}>
      <dl
        className="flex flex-wrap gap-x-8 gap-y-3"
        style={{ width: Math.max(0, width - 2 * CELL_PADDING) }}
      >
        {columns
          .filter((c) => folded.includes(c.id))
          .map((c) => (
            <div key={c.id}>
              <dt className="text-muted-foreground text-xs">{c.label}</dt>
              <dd>{figure(c) ?? '-'}</dd>
            </div>
          ))}
      </dl>
    </div>
  );
}

/** Reports a value of the table's own state as it changes. */
function Watch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  useLayoutEffect(() => onChange(value), [value, onChange]);
  return null;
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
