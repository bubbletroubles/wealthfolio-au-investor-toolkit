// Which of a long table's columns don't fit its width, to fold into the row instead of scrolling
// sideways (design spec, "Long tables"). Worked out from the widths the browser gives the
// columns, before they are drawn, so it holds for any font, amount or window.
import { useCallback, useLayoutEffect, useMemo, useState } from 'react';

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
  // A new object whenever something changed, so columns folded for the old widths come back.
  const basis = useMemo(() => ({}), [width, ...basisOf]);
  const [fold, setFold] = useState<{ basis: object; ids: string[] }>();
  const folded = fold?.basis === basis ? fold.ids : NONE;

  useLayoutEffect(() => {
    const table = root?.querySelector('table');
    if (!table) return;
    let over = tooWide(table);
    const more: string[] = [];
    for (const id of order) {
      if (over <= 0) break;
      const heading = table.querySelector(`[${COLUMN_ATTR}="${id}"]`)?.closest('th');
      // Not in the table: folded already, or unticked in the Columns menu.
      if (!heading) continue;
      more.push(id);
      over -= heading.offsetWidth;
    }
    if (more.length > 0) setFold({ basis, ids: [...folded, ...more] });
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
const tooWide = (table: HTMLElement) =>
  table.offsetWidth - (table.parentElement?.clientWidth ?? table.offsetWidth);
