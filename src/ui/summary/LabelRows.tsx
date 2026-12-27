// The Summary's labels, each opening in place to what makes it up (design spec, "What makes up a
// label"). The amounts are always the whole return's; the filters only narrow the lists.
import { Icons, TableCell, TableRow } from '@wealthfolio/ui';
import { useState } from 'react';
import {
  combine,
  type LabelBreakdown,
  type LabelLine,
  type LabelPart,
  roundCents,
} from '../../engine';
import { FigureCells, useColumnCount } from './figures';

interface Props {
  line: LabelLine;
  breakdown: LabelBreakdown;
  /** The Account and Holding filters in words, or null while nothing is picked. */
  filter: string | null;
  accountName: (id: string) => string;
}

export function LabelRows({ line, breakdown, filter, accountName }: Props) {
  const { parts, working } = breakdown;
  const columns = useColumnCount();
  // With a filter on, the labels it has a part of start open: that part is what was asked for.
  const [chosen, setOpen] = useState<boolean | null>(null);
  const open = chosen ?? (filter != null && parts.length > 0);
  const toggle = () => setOpen(!open);
  const nameOf = (p: LabelPart) =>
    p.accountId != null
      ? accountName(p.accountId)
      : (p.symbol ?? p.assetId ?? 'Dividend with no holding');
  return (
    <>
      <TableRow>
        <TableCell className="cursor-pointer font-medium" onClick={toggle}>
          <button
            type="button"
            className="flex items-center gap-1"
            aria-expanded={open}
            aria-label={`${line.label}: what makes it up`}
            onClick={(e) => {
              // Once, not again for the cell around it.
              e.stopPropagation();
              toggle();
            }}
          >
            <Icons.ChevronRight className={`h-4 w-4 shrink-0 ${open ? 'rotate-90' : ''}`} />
            {line.label}
          </button>
        </TableCell>
        <TableCell className="cursor-pointer whitespace-normal" onClick={toggle}>
          {line.description}
        </TableCell>
        <FigureCells amount={line.amountAud} review={line} />
      </TableRow>
      {open && (
        <>
          {parts.map((p) => (
            <Inner
              key={p.accountId ?? p.assetId ?? 'none'}
              text={nameOf(p)}
              amount={p.amountAud}
              review={p}
            />
          ))}
          {filter != null && parts.length > 0 && (
            <Inner
              text={`Total from ${filter}`}
              amount={roundCents(parts.reduce((t, p) => t + p.amountAud, 0))}
              review={combine(parts)}
              strong
            />
          )}
          {/* The working is the label's own, so it is as sure as the label. */}
          {working.map((s) => (
            <Inner key={s.text} text={s.text} amount={s.amountAud} review={line} />
          ))}
          {parts.length === 0 && working.length === 0 && (
            <TableRow>
              <TableCell />
              <TableCell colSpan={columns - 1} className="text-muted-foreground whitespace-normal">
                {filter == null ? 'Nothing for this label.' : `Nothing from ${filter}.`}
              </TableCell>
            </TableRow>
          )}
        </>
      )}
    </>
  );
}

function Inner({
  text,
  amount,
  review,
  strong = false,
}: {
  text: string;
  amount: number;
  review: Pick<LabelLine, 'status' | 'reasons'>;
  strong?: boolean;
}) {
  return (
    <TableRow className="bg-muted/30">
      <TableCell />
      <TableCell
        className={`whitespace-normal ${strong ? 'font-medium' : 'text-muted-foreground'}`}
      >
        {text}
      </TableCell>
      <FigureCells amount={amount} review={review} strong={strong} />
    </TableRow>
  );
}
