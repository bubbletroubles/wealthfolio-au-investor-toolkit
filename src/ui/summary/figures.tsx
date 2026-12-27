// The Summary table's columns, the same by label and by holding. A phone has no room for a Status
// column, so the status goes under the amount (design spec, "Narrow screens").
import { TableCell, TableHead } from '@wealthfolio/ui';
import type { LabelLine } from '../../engine';
import { Money, StatusChip } from '../shared/bits';
import { useNarrow } from '../shared/narrow';

/** How many columns there are, for a row that goes across them. */
export const useColumnCount = () => (useNarrow() ? 3 : 4);

export function SummaryHead() {
  const narrow = useNarrow();
  return (
    <>
      <TableHead>Label</TableHead>
      <TableHead>Description</TableHead>
      <TableHead className="text-end">Amount</TableHead>
      {!narrow && <TableHead>Status</TableHead>}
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
