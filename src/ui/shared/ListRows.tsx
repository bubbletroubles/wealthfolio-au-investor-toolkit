// Lists for narrow screens (design spec, "Narrow screens"): a table too wide for a phone
// becomes one two-line row per item, with what you scan for on it and the rest a tap away.
import { Fragment, type ReactNode, useState } from 'react';
import type { Status } from '../../engine';
import { StatusChip } from './bits';

export function ListRows({ children }: { children: ReactNode }) {
  return <ul className="divide-y">{children}</ul>;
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
  onSelect,
  details,
}: {
  title: ReactNode;
  amount: ReactNode;
  meta: ReactNode;
  status: Status;
  onSelect?: () => void;
  details?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const expands = !onSelect && details != null;
  return (
    <li>
      <button
        type="button"
        className="hover:bg-muted/50 flex w-full items-start justify-between gap-3 py-3 text-start"
        aria-expanded={expands ? open : undefined}
        onClick={onSelect ?? (() => setOpen((o) => !o))}
      >
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="block font-medium">{title}</span>
          <span className="text-muted-foreground block text-xs">{meta}</span>
        </span>
        <span className="shrink-0 space-y-0.5 text-right">
          <span className="block">{amount}</span>
          <span className="block">
            <StatusChip status={status} />
          </span>
        </span>
      </button>
      {expands && open && <div className="space-y-3 pb-3">{details}</div>}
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
          <dd className="text-right">{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
