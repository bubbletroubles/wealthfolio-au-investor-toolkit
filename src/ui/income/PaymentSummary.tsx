import type { ReactNode } from 'react';
import { fyLabel, type IncomeItem } from '../../engine';
import { Money } from '../shared/bits';

/** What the payment editor's details come to: the year, the amounts and what is wrong with them. */
export function PaymentSummary({
  preview,
  trust,
  sourceLabel,
  chip,
}: {
  preview: IncomeItem;
  trust: boolean;
  sourceLabel: string;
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
        <>
          <p className="text-muted-foreground text-xs">
            Franked <Money value={preview.frankedAud} />, unfranked{' '}
            <Money value={preview.unfrankedAud} />, credit{' '}
            <Money value={preview.frankingCreditAud} /> before the 45-day holding period rule, which
            the Income tab applies when it’s needed.
          </p>
          <p className="text-muted-foreground text-xs">Source: {sourceLabel}</p>
        </>
      )}
      {preview.fyNote && <p className="text-muted-foreground text-xs">{preview.fyNote}</p>}
      {preview.issues.map((i) => (
        <p key={i.code} className="text-xs text-amber-700 dark:text-amber-400">
          {i.message}
        </p>
      ))}
    </div>
  );
}
