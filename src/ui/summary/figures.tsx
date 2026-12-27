// The Summary table's columns, the same by label and by holding. A phone has
// room for two, whatever its font: the label above its description, and the amount above its status
// (design spec, "Narrow screens").
import { TableCell, TableHead } from '@wealthfolio/ui';
import type { ReactNode } from 'react';
import type { LabelLine } from '../../engine';
import { Money, StatusChip } from '../shared/bits';
import { useNarrow } from '../shared/narrow';

/** How many columns there are, for a row that goes across them. */
export const useColumnCount = () => (useNarrow() ? 2 : 4);

export function SummaryHead() {
  const narrow = useNarrow();
  return (
    <>
      <TableHead>Label</TableHead>
      {!narrow && <TableHead>Description</TableHead>}
      <TableHead className="text-end">Amount</TableHead>
      {!narrow && <TableHead>Status</TableHead>}
    </>
  );
}

export function NameCells({
  label,
  text,
  className = '',
  onClick,
}: {
  label?: ReactNode;
  text: ReactNode;
  /** For the text. */
  className?: string;
  onClick?: () => void;
}) {
  const pointer = onClick ? 'cursor-pointer' : '';
  if (useNarrow())
    return (
      <TableCell className={`${pointer} whitespace-normal`} onClick={onClick}>
        {label && <div className="font-medium">{label}</div>}
        <div className={className}>{text}</div>
      </TableCell>
    );
  return (
    <>
      <TableCell className={`${pointer} font-medium`} onClick={onClick}>
        {label}
      </TableCell>
      <TableCell className={`${pointer} whitespace-normal ${className}`} onClick={onClick}>
        {text}
      </TableCell>
    </>
  );
}

export function FigureCells({
  amount,
  review,
  strong = false,
}: {
  /** Null where there is only a status to show. */
  amount: number | null;
  review: Pick<LabelLine, 'status' | 'reasons'>;
  strong?: boolean;
}) {
  const narrow = useNarrow();
  const chip = <StatusChip status={review.status} reasons={review.reasons} />;
  return (
    <>
      <TableCell className={`text-end ${strong ? 'font-medium' : ''}`}>
        {amount != null && <Money value={amount} />}
        {narrow && <div>{chip}</div>}
      </TableCell>
      {!narrow && <TableCell>{chip}</TableCell>}
    </>
  );
}
