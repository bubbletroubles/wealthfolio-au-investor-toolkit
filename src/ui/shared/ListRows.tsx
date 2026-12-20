// Lists for narrow screens (design spec, "Narrow screens"): a table too wide for a phone
// becomes one small card per item, as on Wealthfolio's Holdings page, with what you scan for on
// it and the rest a tap away.
import { Card } from '@wealthfolio/ui';
import { Fragment, type ReactNode, useState } from 'react';
import type { ReviewReason, Status } from '../../engine';
import { StatusChip } from './bits';

export function ListRows({ children }: { children: ReactNode }) {
  return <ul className="space-y-2">{children}</ul>;
}

/**
 * One item: title and amount on the first line, what else to scan and the status on the
 * second. Selecting it calls `onSelect` (to open a sheet), or else opens `details` in place.
 */
export function ListRow({
  title,
  amount,
  meta,
  status,
  reasons,
  onSelect,
  details,
}: {
  title: ReactNode;
  amount: ReactNode;
  meta: ReactNode;
  status: Status;
  reasons?: ReviewReason[];
  onSelect?: () => void;
  details?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const expands = !onSelect && details != null;
  const opensPanel = status === 'needs_review' && !!reasons?.length;
  return (
    <li>
      {/* Relative: a Needs review chip, a button itself, sits over the row's button, not inside it. */}
      <Card className="overflow-hidden">
        <div className="relative">
          <button
            type="button"
            className="hover:bg-muted/50 flex w-full items-stretch justify-between gap-3 p-3 text-start"
            aria-expanded={expands ? open : undefined}
            onClick={onSelect ?? (() => setOpen((o) => !o))}
          >
            <span className="min-w-0 flex-1 space-y-0.5">
              <span className="block font-medium">{title}</span>
              <span className="text-muted-foreground block text-xs">{meta}</span>
            </span>
            {/* The status sits at the bottom however tall the card, where the chip is drawn over it. */}
            <span className="flex shrink-0 flex-col items-end justify-between gap-0.5 text-end">
              <span className="block">{amount}</span>
              <span className="block">
                {opensPanel ? (
                  // Keeps the chip's space in the row; the chip itself is drawn over it below.
                  <span className="invisible" aria-hidden="true">
                    <StatusChip status={status} />
                  </span>
                ) : (
                  <StatusChip status={status} />
                )}
              </span>
            </span>
          </button>
          {opensPanel && (
            <span className="absolute end-3 bottom-3">
              <StatusChip status={status} reasons={reasons} />
            </span>
          )}
        </div>
        {expands && open && <div className="space-y-3 p-3">{details}</div>}
      </Card>
    </li>
  );
}

/** The fields a row leaves out, as label and value pairs. */
export function Details({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
      {items.map(([label, value]) => (
        <Fragment key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="text-end">{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
