// The one layout for a side sheet with fields or details (design spec, "Forms and sheets"): title,
// fields and buttons share the sheet's own edges, and only the middle scrolls. The classes are those
// of Wealthfolio's own editors (its LoanSheetContent), so a sheet here looks like one of its.
import { SheetContent, SheetFooter, SheetHeader } from '@wealthfolio/ui';
import type { ReactNode } from 'react';

/** `form` is the width of Wealthfolio's activity editor. */
const WIDTH = { form: 'sm:max-w-[39.0625rem]', xl: 'sm:max-w-xl', '3xl': 'sm:max-w-3xl' };

export function SideSheetContent({
  width = 'form',
  children,
}: {
  width?: keyof typeof WIDTH;
  children: ReactNode;
}) {
  return (
    <SheetContent
      side="right"
      className={`flex w-full flex-col gap-0 overflow-y-auto ${WIDTH[width]}`}
    >
      {children}
    </SheetContent>
  );
}

/** The title and description, clear of the close button. */
export function SideSheetHeader({ children }: { children: ReactNode }) {
  return <SheetHeader className="shrink-0 border-b pe-10 pb-4">{children}</SheetHeader>;
}

/**
 * What scrolls. On a screen too short for its least height (a phone on its side, or with the
 * keyboard open) the whole sheet scrolls too, so every field and Save can be reached. The margin
 * and padding cancel out: they leave room for a field's focus outline.
 */
export function SideSheetBody({
  measured = false,
  children,
}: {
  /** Lets a table in it (StickyTable's `inSheet`) be no taller than what can be seen. */
  measured?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="sheet-body"
      style={measured ? { containerType: 'size' } : undefined}
      className="-mx-1 min-h-48 flex-1 space-y-4 overflow-y-auto px-1 py-4"
    >
      {children}
    </div>
  );
}

/** The buttons. `start` is for the one that deletes, away from Save. */
export function SideSheetFooter({ start, children }: { start?: ReactNode; children: ReactNode }) {
  return (
    <SheetFooter className="mt-auto shrink-0 flex-row justify-end gap-2 border-t pt-4 sm:space-x-0">
      {start && <div className="flex-1">{start}</div>}
      {children}
    </SheetFooter>
  );
}
