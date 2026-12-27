import type { ReactNode } from 'react';
import { fyLabel, type IncomeItem, type IssueCode } from '../../engine';
import { Money } from '../shared/bits';

/** Said beside the boxes they are about (DividendAmounts.tsx). */
const BESIDE_BOXES = new Set<IssueCode>(['dividend_amounts_mismatch', 'franking_credit_mismatch']);

/** What the payment editor's details come to: the year, the amounts and what is wrong with them. */
export function PaymentSummary({
  preview,
  trust,
  creditNote,
  chip,
}: {
  preview: IncomeItem;
  trust: boolean;
  /** Why the franking credit is Estimated. Needs review opens its own reasons. */
  creditNote?: string | null | undefined;
  /** The payment's status, with its reasons. */
  chip: ReactNode;
}) {
  return (
    <div className="bg-muted/50 space-y-1 rounded-md p-3 text-sm">
      <div className="flex items-center justify-between">
        <span>
          Financial year: <strong>{fyLabel(preview.fy)}</strong>
        </span>
        {chip}
      </div>
      {!trust && (
        <p className="text-muted-foreground text-xs">
          Franked <Money value={preview.frankedAud} />, unfranked{' '}
          <Money value={preview.unfrankedAud} />, credit <Money value={preview.frankingCreditAud} />{' '}
          before the 45-day rule.
        </p>
      )}
      {creditNote && <p className="text-muted-foreground text-xs">{creditNote}</p>}
      {preview.fyNote && <p className="text-muted-foreground text-xs">{preview.fyNote}</p>}
      {preview.issues
        .filter((i) => !BESIDE_BOXES.has(i.code))
        .map((i) => (
          <p key={i.code} className="text-xs text-amber-700 dark:text-amber-400">
            {i.message}
          </p>
        ))}
    </div>
  );
}
