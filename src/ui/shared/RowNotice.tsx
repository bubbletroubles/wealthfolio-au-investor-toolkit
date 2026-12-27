// A question or an error shown where the change was made, not at the end of the card, which can be
// off the screen (design spec, "Questions and errors in Settings").
import { TableCell, TableRow } from '@wealthfolio/ui';
import { type ReactNode, useEffect, useRef } from 'react';
import { showInPage } from './scroll';

/** Clear of the edge, and of the bar Wealthfolio keeps at the bottom of a phone's screen. */
const CLEAR = '1rem calc(var(--mobile-nav-total-offset, 0px) + 1rem)';

/** Scrolls just enough to show itself when it appears, and again whenever `on` changes. */
export function InView({ on, children }: { on?: unknown; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) showInPage(ref.current);
  }, [on]);
  return (
    <div ref={ref} style={{ scrollMarginBlock: CLEAR }}>
      {children}
    </div>
  );
}

/** Why a change wasn't saved. */
export const SaveError = ({ error }: { error: string }) => (
  <InView on={error}>
    <p className="text-destructive text-sm">Could not save: {error}</p>
  </InView>
);

/** Around a table with `RowNotice`s: what they take their width from. */
export const NOTICE_AREA = { containerType: 'inline-size' } as const;

/** Directly under a table's row, as wide as what is seen of the table however far it scrolls. */
export function RowNotice({ columns, children }: { columns: number; children: ReactNode }) {
  if (!children) return null;
  return (
    <TableRow>
      <TableCell colSpan={columns}>
        <div className="sticky" style={{ insetInlineStart: '1rem', width: 'calc(100cqw - 2rem)' }}>
          {children}
        </div>
      </TableCell>
    </TableRow>
  );
}
