// A plain table whose headings stay in view however long it gets (design spec, "Long tables"): it
// scrolls in a box no taller than the window, as Wealthfolio's DataTable does, with its styles.
import { Table, TableBody, TableHeader, TableRow } from '@wealthfolio/ui';
import type { ReactNode } from 'react';
import { NOTICE_AREA } from './RowNotice';

export function StickyTable({
  head,
  inSheet = false,
  children,
}: {
  head: ReactNode;
  /** In a side sheet, no taller than the part that scrolls (SideSheetBody's `measured`). */
  inSheet?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      style={inSheet ? { maxHeight: '100cqh' } : NOTICE_AREA}
      className="isolate max-h-[calc(100dvh-9rem)] scroll-pt-13 overflow-auto rounded-md border"
    >
      <Table containerClassName="overflow-visible">
        <TableHeader className="sticky top-0 z-10 bg-[color-mix(in_srgb,var(--muted)_50%,var(--background))] [&_th]:shadow-[inset_0_-1px_0_var(--border)] [&_tr]:border-b-0">
          <TableRow>{head}</TableRow>
        </TableHeader>
        <TableBody>{children}</TableBody>
      </Table>
    </div>
  );
}
