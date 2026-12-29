// Income: dividends and distributions for the years ticked (design spec, "UI and screens").
import { Button, Card, CardContent } from '@wealthfolio/ui';
import type { ReactNode } from 'react';
import {
  fyLabel,
  isTrustStructure,
  paymentReview,
  type StatementResult,
  type TaxYearResult,
  statementToOpen,
} from '../../engine';
import { Empty, Money } from '../shared/bits';
import { Details, ListRow, ListRows } from '../shared/ListRows';
import { useNarrow } from '../shared/narrow';
import type { StatementTarget } from '../shared/navigation';
import { RecordTable } from '../shared/RecordTable';
import { NO_YEARS_TICKED } from '../shared/year-ticks';

type Payment = TaxYearResult['income'][number];

const UNTICKED = 'Not ticked on the annual tax statement';

/** Where a trust payment's amounts are: never on the payment, so it shows no $0.00 for them. */
const trustAmounts = (i: Payment, unticked: boolean) =>
  i.onStatement
    ? 'On the annual tax statement'
    : unticked
      ? UNTICKED
      : i.statementSavedUnder
        ? `Annual tax statement saved under ${i.statementSavedUnder}`
        : i.statementNotDue
          ? 'Annual tax statement not issued yet'
          : 'Annual tax statement not entered';

/**
 * The statement a payment is on, else the one entered for its holding and year. The first can be
 * another account's, when the payment was moved in Wealthfolio since: that is the one to correct.
 * On two (a restored backup), it is the last, as the engine takes its year from (compute.ts).
 */
const statementFor = (i: Payment, statements: StatementResult[]): StatementTarget | undefined =>
  (
    statements
      .filter(({ statement: s }) => s.payments.some((p) => p.activityId === i.activityId))
      .at(-1) ??
    statements.find(
      ({ statement: s }) => s.accountId === i.accountId && s.assetId === i.assetId && s.fy === i.fy,
    )
  )?.statement;

/** A dividend saved as one with its reinvested part: what each part was, in one line. */
const partsText = (i: Payment) =>
  i.parts && (
    <>
      <Money value={i.parts.reinvestedAud} /> reinvested, <Money value={i.parts.cashAud} /> cash
    </>
  );

/** Its year's statement is entered, but doesn't cover it. */
const isUnticked = (i: Payment, statements: StatementResult[]) =>
  isTrustStructure(i.structure) && !i.onStatement && statementFor(i, statements) != null;

export function Income({
  income,
  noYears = false,
  severalYears = false,
  statements,
  onEdit,
  onStatement,
}: {
  income: TaxYearResult['income'];
  /** Every year is unticked. */
  noYears?: boolean;
  /** More than one year is ticked: each payment says which it is in, as its date may not. */
  severalYears?: boolean;
  /** All statements, whatever the filters: a payment can be on another account's. */
  statements: StatementResult[];
  onEdit: (activityId: string) => void;
  onStatement: (target: StatementTarget) => void;
}) {
  const narrow = useNarrow();
  if (noYears) return <p className="text-muted-foreground p-6 text-sm">{NO_YEARS_TICKED}</p>;
  if (income.length === 0 && severalYears)
    return <p className="text-muted-foreground p-6 text-sm">No payments in these years.</p>;
  if (income.length === 0) return <Empty />;
  const credit = (i: Payment) => (
    <>
      <Money value={i.eligibleCreditAud} />
      {i.eligibleCreditAud !== i.frankingCreditAud && (
        <div className="text-muted-foreground text-xs">
          of <Money value={i.frankingCreditAud} />
        </div>
      )}
    </>
  );
  // A trust payment's amounts are entered on its year's statement, so that is its way in; what is
  // about the payment alone (its dates, notes and holding type) is separate.
  const statement = (i: Payment, variant: 'link' | 'outline') => {
    const entered = statementFor(i, statements);
    // One can be entered before the year ends; otherwise there is nothing to enter until then.
    if (!i.assetId) return null;
    const own = { accountId: i.accountId, assetId: i.assetId, fy: i.fy };
    // One saved under another account can move here: it is opened, not entered again.
    const elsewhere = !entered && statementToOpen(statements, own).accountId !== i.accountId;
    if (i.statementNotDue && !entered && !elsewhere) return null;
    const { accountId, assetId, fy } = entered ?? own;
    return (
      <Button
        variant={variant}
        size={variant === 'link' ? 'xs' : 'sm'}
        className={variant === 'link' ? 'h-auto p-0 text-xs underline' : undefined}
        onClick={() => onStatement({ accountId, assetId, fy })}
      >
        {entered ? 'View statement' : elsewhere ? 'Open saved statement' : 'Enter statement'}
      </Button>
    );
  };
  const edit = (i: Payment) => (
    <Button variant="outline" size="sm" onClick={() => onEdit(i.activityId)}>
      {isTrustStructure(i.structure) ? 'Payment details' : 'Edit'}
    </Button>
  );

  // A phone: a row per payment (design spec, "Narrow screens").
  if (narrow)
    return (
      <ListRows>
        {income.map((i) => (
          <ListRow
            key={i.activityId}
            title={i.symbol ?? i.assetId}
            amount={<Money value={i.cashAud} />}
            meta={`Paid ${i.paymentDate}${severalYears ? ` · ${fyLabel(i.fy)}` : ''}${i.frankingCreditAud > 0 ? ' · Franked' : ''}`}
            {...paymentReview(i)}
            details={
              <>
                <Details
                  items={[
                    ['Period end', i.periodEnd ?? '-'],
                    ...(i.parts ? [['Paid as', partsText(i)] as [string, ReactNode]] : []),
                    ...(isTrustStructure(i.structure)
                      ? [
                          [
                            'Franked, unfranked, credit',
                            trustAmounts(i, isUnticked(i, statements)),
                          ] as [string, ReactNode],
                        ]
                      : ([
                          ['Franked', <Money value={i.frankedAud} />],
                          ['Unfranked', <Money value={i.unfrankedAud} />],
                          ['Credit allowed', credit(i)],
                        ] as [string, ReactNode][])),
                    ['45-day rule', HOLDING_LABEL[i.holdingPeriod?.outcome ?? 'none']],
                  ]}
                />
                {i.creditNote && <p className="text-muted-foreground text-xs">{i.creditNote}</p>}
                <div className="flex justify-end gap-2">
                  {edit(i)}
                  {isTrustStructure(i.structure) && statement(i, 'outline')}
                </div>
              </>
            }
          />
        ))}
      </ListRows>
    );

  return (
    <Card>
      <CardContent className="pt-6">
        <RecordTable
          rows={income}
          rowKey={(i) => i.activityId}
          review={paymentReview}
          columns={[
            {
              id: 'asset',
              label: 'Asset',
              sort: (i) => i.symbol ?? i.assetId,
              cell: (i) => (
                <>
                  {i.symbol ?? i.assetId}
                  {/* Here, not in the last column, which can be scrolled out of sight. */}
                  {isTrustStructure(i.structure) && (
                    <div className="text-muted-foreground text-xs">
                      {statement(i, 'link') || trustAmounts(i, false)}
                      {/* The link alone would look the same as for a payment that is ticked. */}
                      {isUnticked(i, statements) && <div>{UNTICKED}</div>}
                    </div>
                  )}
                </>
              ),
            },
            {
              id: 'paid',
              label: 'Paid',
              nowrap: true,
              sort: (i) => i.paymentDate,
              cell: (i) => i.paymentDate,
            },
            ...(severalYears
              ? [
                  {
                    id: 'fy',
                    label: 'Year',
                    nowrap: true,
                    sort: (i: Payment) => i.fy,
                    cell: (i: Payment) => fyLabel(i.fy),
                  },
                ]
              : []),
            {
              id: 'periodEnd',
              label: 'Period end',
              fold: 'first',
              nowrap: true,
              sort: (i) => i.periodEnd,
              cell: (i) => i.periodEnd ?? '-',
            },
            {
              id: 'cash',
              label: 'Cash',
              fold: 'never',
              right: true,
              sort: (i) => i.cashAud,
              cell: (i) => (
                <>
                  <Money value={i.cashAud} />
                  {i.parts && (
                    <div className="text-muted-foreground text-xs">
                      <div>
                        <Money value={i.parts.reinvestedAud} /> reinvested
                      </div>
                      <div>
                        <Money value={i.parts.cashAud} /> cash
                      </div>
                    </div>
                  )}
                </>
              ),
            },
            {
              id: 'franked',
              label: 'Franked',
              right: true,
              sort: (i) => (isTrustStructure(i.structure) ? null : i.frankedAud),
              cell: (i) => (isTrustStructure(i.structure) ? '-' : <Money value={i.frankedAud} />),
            },
            {
              id: 'unfranked',
              label: 'Unfranked',
              right: true,
              sort: (i) => (isTrustStructure(i.structure) ? null : i.unfrankedAud),
              cell: (i) => (isTrustStructure(i.structure) ? '-' : <Money value={i.unfrankedAud} />),
            },
            {
              id: 'credit',
              label: 'Credit allowed',
              right: true,
              sort: (i) => (isTrustStructure(i.structure) ? null : i.eligibleCreditAud),
              cell: (i) =>
                isTrustStructure(i.structure) ? (
                  '-'
                ) : (
                  <span title={i.creditNote ?? undefined}>{credit(i)}</span>
                ),
            },
            {
              id: 'holdingRule',
              label: '45-day rule',
              sort: (i) => HOLDING_LABEL[i.holdingPeriod?.outcome ?? 'none'],
              cell: (i) => (
                <span title={i.creditNote ?? undefined}>
                  {HOLDING_LABEL[i.holdingPeriod?.outcome ?? 'none']}
                </span>
              ),
            },
            { id: 'edit', label: 'Edit', actions: true, right: true, cell: edit },
          ]}
        />
      </CardContent>
    </Card>
  );
}

/** The 45-day result per payment (design spec, "UI and screens": Income). */
export const HOLDING_LABEL = {
  pass: 'Passed',
  fail: 'Failed',
  partial: 'Part passed',
  no_units: 'No units',
  none: '-',
} as const;
