// Whether a statement's figures add up, beside the form (design spec, "AMMA statements").
import { Card, CardContent, CardHeader, CardTitle } from '@wealthfolio/ui';
import { looksTransposed, type StatementCheck, type UncheckedStatementCheck } from '../../engine';
import { Money, StatusChip } from '../shared/bits';
import { showField } from './statement-form';

export function StatementChecks({
  checks,
  unchecked,
  hasFigures,
  anySuspect,
  noForeignTotal,
}: {
  checks: StatementCheck[];
  unchecked: UncheckedStatementCheck[];
  /** Any amount is entered. */
  hasFigures: boolean;
  /** Some figures are marked in red. */
  anySuspect: boolean;
  /** There is foreign income, but the total this fund prints was left blank. */
  noForeignTotal: boolean;
}) {
  const addUp = checks.every((c) => c.ok);
  const allOk = checks.length > 0 && addUp && !noForeignTotal;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          {allOk
            ? hasFigures && unchecked.length > 0
              ? '✓ The figures that could be checked add up'
              : '✓ The figures add up'
            : noForeignTotal && addUp
              ? 'A figure is missing'
              : checks.length === 0
                ? 'Checks'
                : 'Some figures don’t add up'}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-1.5">
        {!hasFigures && (
          <p className="text-muted-foreground text-xs">
            Fill in the figures and the cash section to check the statement.
          </p>
        )}
        {hasFigures &&
          checks.map((c) => (
            <p
              key={c.id}
              className={
                c.ok
                  ? 'text-muted-foreground text-xs'
                  : 'text-xs text-amber-700 dark:text-amber-400'
              }
            >
              {c.ok ? '✓' : '✗'}{' '}
              {c.cause ? (
                <>
                  Total foreign income looks like it{' '}
                  {c.cause === 'leaves_out_20f'
                    ? 'leaves out 20F'
                    : 'adds 20F to a 20E that already includes it'}
                  . Use the statement’s Total foreign income line: expected{' '}
                  <Money value={c.expected} />, got <Money value={c.actual} />.
                </>
              ) : (
                c.label
              )}
              {!c.ok && !c.cause && (
                <>
                  {' '}
                  — expected <Money value={c.expected} />, got <Money value={c.actual} /> (off by{' '}
                  <Money value={Math.abs(c.expected - c.actual)} />)
                  {looksTransposed(c.expected - c.actual) &&
                    ': a difference that divides by 9 often means two digits were swapped'}
                </>
              )}
            </p>
          ))}
        {noForeignTotal && (
          <button
            type="button"
            className="block text-start text-xs text-amber-700 hover:underline dark:text-amber-400"
            onClick={() => showField('au-st-foreignTotal')}
          >
            ✗ Enter the Total foreign income (0 if none): there is an amount at 19K, 20E, 20M, 20O
            or 20F.
          </button>
        )}
        {hasFigures && unchecked.length > 0 && (
          <>
            <p className="pt-2 text-xs font-medium">Not checked</p>
            {unchecked.map((u) =>
              u.fields.length > 0 ? (
                <button
                  key={u.id}
                  type="button"
                  className="text-muted-foreground block text-start text-xs hover:underline"
                  onClick={() => showField(`au-st-${u.fields[0]}`)}
                >
                  {u.label}: {u.need}.
                </button>
              ) : (
                <p key={u.id} className="text-muted-foreground text-xs">
                  {u.label}: {u.need}.
                </p>
              ),
            )}
          </>
        )}
        {hasFigures && anySuspect && (
          <p className="text-destructive text-xs">
            Check the figures marked in red against the statement.
          </p>
        )}
        {hasFigures && !allOk && (checks.length > 0 || noForeignTotal) && (
          <p className="text-xs">
            You can still save; the statement stays <StatusChip status="needs_review" /> until the
            figures {addUp ? 'are all entered' : 'add up'}.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
