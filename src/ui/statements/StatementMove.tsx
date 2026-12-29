// What the statement page says when the payments a saved statement covers moved, went or changed
// in Wealthfolio, and the button that moves the statement after them (design spec, "A statement
// whose payments moved").
import { Button, Card, CardContent, CardHeader, CardTitle } from '@wealthfolio/ui';
import { elsewhereNames, type StatementPaymentChanges, type TaxActivity } from '../../engine';
import { Money, StatusChip } from '../shared/bits';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function StatementMove({
  changes,
  accountName,
  from,
  otherReturn,
  leftBehind,
  onOpenActivity,
  onMove,
  disabled,
  reopen,
}: {
  changes: StatementPaymentChanges;
  accountName: (id: string) => string;
  /** The account the statement is saved under. */
  from: string;
  /** The account it would move to is in another tax return, or in none. */
  otherReturn: boolean;
  /** Its cost base adjustments still in the account it is saved under. */
  leftBehind: TaxActivity[];
  onOpenActivity: (id: string) => void;
  onMove: () => void;
  disabled: boolean;
  /** The form was opened before this statement was saved, so it doesn't hold its figures. */
  reopen: boolean;
}) {
  const { move, elsewhere, otherHolding, gone, edited } = changes;
  const to = move && accountName(move.accountId);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Payments changed in Wealthfolio</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {move?.taken ? (
          <p className="text-warning">
            The payments this statement covers are now in {to}, which already has a statement for
            this year. Delete the one that is wrong.
          </p>
        ) : move ? (
          <>
            <p>
              The payments this statement covers are now in {to}. Move the statement there to keep
              the figures you entered. It would cover:
            </p>
            <ul>
              {move.payments.map((p) => (
                <li key={p.id}>
                  Paid {p.date} · <Money value={Math.abs(p.amount ?? 0)} />
                </li>
              ))}
            </ul>
            {leftBehind.length > 0 && (
              <>
                <p className="text-warning">
                  First change the account on{' '}
                  {leftBehind.length === 1 ? 'this adjustment' : 'these adjustments'} to {to} in
                  Wealthfolio, or the cost base change could be added twice:
                </p>
                {leftBehind.map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {a.date} · <Money value={Math.abs(a.amount ?? 0)} />
                    </span>
                    <Button variant="outline" size="sm" onClick={() => onOpenActivity(a.id)}>
                      Open in Wealthfolio
                    </Button>
                  </div>
                ))}
              </>
            )}
            {otherReturn && (
              <p className="text-warning">
                {to} isn’t in the same tax return as {from}: the statement’s figures move with it.
              </p>
            )}
            <p className="text-muted-foreground text-xs">
              Details saved for these payments, such as record dates, stay{' '}
              <StatusChip status="needs_review" /> until you check them.
            </p>
            {reopen && (
              <p className="text-warning">
                This statement was saved elsewhere after this form opened. Close it and open it
                again to move it.
              </p>
            )}
            <Button onClick={onMove} disabled={disabled || reopen || leftBehind.length > 0}>
              Move statement to {to}
            </Button>
          </>
        ) : (
          <>
            {elsewhere.length > 0 && (
              <p className="text-warning">
                {plural(elsewhere.length, 'payment it covers is', 'payments it covers are')} now in{' '}
                {elsewhereNames(changes, accountName)}. Saving removes{' '}
                {elsewhere.length === 1 ? 'it' : 'them'} from this statement.
              </p>
            )}
            {otherHolding > 0 && (
              <p className="text-warning">
                {plural(otherHolding, 'payment it covers is', 'payments it covers are')} now under
                another holding. Saving removes {otherHolding === 1 ? 'it' : 'them'} from this
                statement.
              </p>
            )}
            {gone > 0 && (
              <p className="text-warning">
                {plural(gone, 'payment it covers is', 'payments it covers are')} no longer in
                Wealthfolio. Tick any that replace {gone === 1 ? 'it' : 'them'}: saving removes the
                missing {gone === 1 ? 'one' : 'ones'}.
              </p>
            )}
            {edited > 0 && (
              <p className="text-warning">
                {plural(edited, 'payment it covers was', 'payments it covers were')} changed in
                Wealthfolio. Check the figures, then save.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
