// Which of a long table's columns don't fit its width, to fold into the row instead of scrolling
// sideways (design spec, "Long tables"). Worked out from the widths the browser gives the
// columns, before they are drawn, so it holds for any font, amount or window.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';

/** Marks a heading with its column, so its width can be read. */
export const COLUMN_ATTR = 'data-column';

export function useFoldedColumns(
  /** The columns that can fold, the first to go first. */
  order: string[],
  /** Anything else that can change the widths: the columns are then fitted afresh. */
  ...basisOf: unknown[]
) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const ref = useCallback((el: HTMLElement | null) => setRoot(el), []);
  const [width, setWidth] = useState(0);
  const [, measureAgain] = useState(0);
  // A new object whenever something changed, so columns folded for the old widths can come back.
  // A new table too: a phone turned on its side draws one in place of its cards.
  const basis = useMemo(() => ({}), [root, width, ...basisOf]);
  const fitted = useRef<object>(undefined);
  const [folded, setFolded] = useState(NONE);

  // Fitted on the page itself, before it is drawn, and React told only of the outcome: what is
  // open or focused in the table stays so while its columns are measured again.
  useLayoutEffect(() => {
    const table = root?.querySelector('table');
    if (!table) return;
    const afresh = fitted.current !== basis;
    if (!afresh && tooWide(table) <= 0) return;
    fitted.current = basis;
    const column = (id: string) =>
      table.querySelector(`[${COLUMN_ATTR}="${id}"]`)?.closest('th')?.cellIndex;
    const show = (id: string, shown: boolean) => {
      const at = column(id);
      if (at != null) for (const row of table.rows) showCell(row.cells[at], shown);
    };
    if (afresh) for (const id of order) show(id, true);
    const now = afresh ? [] : [...folded];
    for (const id of order) {
      if (tooWide(table) <= 0) break;
      // Unticked in the Columns menu, or folded already.
      if (column(id) == null || now.includes(id)) continue;
      show(id, false);
      now.push(id);
    }
    if (now.join() !== folded.join()) setFolded(now);
  });

  useLayoutEffect(() => {
    if (!root) return;
    const table = root.querySelector('table');
    const observer = new ResizeObserver(() => {
      // The box's own width, which a scroll bar coming or going inside it doesn't change.
      setWidth(root.offsetWidth);
      // Wider for another reason, such as a font that has just loaded or a longer total.
      if (table && tooWide(table) > 0) measureAgain((n) => n + 1);
    });
    observer.observe(root);
    if (table) observer.observe(table);
    return () => observer.disconnect();
  }, [root]);

  return { ref, folded, width };
}

const NONE: string[] = [];
/** The host draws the cells, so a folded column's are hidden by their style. */
export const showCell = (cell: HTMLElement | null | undefined, shown: boolean) => {
  if (cell) cell.style.display = shown ? '' : 'none';
};
const tooWide = (table: HTMLElement) =>
  table.offsetWidth - (table.parentElement?.clientWidth ?? table.offsetWidth);
