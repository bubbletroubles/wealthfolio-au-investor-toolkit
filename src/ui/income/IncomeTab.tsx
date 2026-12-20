// Income: dividends and distributions for the year (design spec, "UI and screens").
import {
  Button,
  Card,
  CardContent,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@wealthfolio/ui';
import type { ReactNode } from 'react';
import { isTrustStructure, paymentReview, type TaxYearResult } from '../../engine';
import { Empty, Money, PINNED_HEADER, PINNED_TABLE, StatusChip } from '../shared/bits';
import { Details, ListRow, ListRows } from '../shared/ListRows';
import { useNarrow } from '../shared/narrow';

type Payment = TaxYearResult['income'][number];

/** Where a trust payment's amounts are: never on the payment, so it shows no $0.00 for them. */
const trustAmounts = (i: Payment) =>
  i.onStatement
    ? 'On the annual tax statement'
    : i.statementNotDue
      ? 'Annual tax statement not issued yet'
      : 'Annual tax statement not entered';

export function Income({
  income,
  onEdit,
}: {
  income: TaxYearResult['income'];
  onEdit: (activityId: string) => void;
}) {
  const narrow = useNarrow();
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
  const edit = (i: Payment) => (
    <Button variant="ghost" size="sm" onClick={() => onEdit(i.activityId)}>
      Edit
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
            meta={`Paid ${i.paymentDate}${i.frankingCreditAud > 0 ? ' · Franked' : ''}`}
            {...paymentReview(i)}
            details={
              <>
                <Details
                  items={[
                    ['Period end', i.periodEnd ?? '-'],
                    ...(isTrustStructure(i.structure)
                      ? [['Franked, unfranked, credit', trustAmounts(i)] as [string, ReactNode]]
                      : ([
                          ['Franked', <Money value={i.frankedAud} />],
                          ['Unfranked', <Money value={i.unfrankedAud} />],
                          ['Credit allowed', credit(i)],
                        ] as [string, ReactNode][])),
                    ['45-day rule', HOLDING_LABEL[i.holdingPeriod?.outcome ?? 'none']],
                  ]}
                />
                {i.creditNote && <p className="text-muted-foreground text-xs">{i.creditNote}</p>}
                {edit(i)}
              </>
            }
          />
        ))}
      </ListRows>
    );

  return (
    <Card>
      <CardContent className="pt-6">
        <Table containerClassName={PINNED_TABLE}>
          <TableHeader className={PINNED_HEADER}>
            <TableRow>
              <TableHead>Paid</TableHead>
              <TableHead>Asset</TableHead>
              <TableHead>Period end</TableHead>
              <TableHead className="text-right">Cash</TableHead>
              <TableHead className="text-right">Franked</TableHead>
              <TableHead className="text-right">Unfranked</TableHead>
              <TableHead className="text-right">Credit allowed</TableHead>
              <TableHead>45-day rule</TableHead>
              <TableHead>Status</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {income.map((i) => (
              <TableRow key={i.activityId}>
                <TableCell>{i.paymentDate}</TableCell>
                <TableCell>{i.symbol}</TableCell>
                <TableCell>{i.periodEnd ?? '-'}</TableCell>
                <TableCell className="text-right">
                  <Money value={i.cashAud} />
                </TableCell>
                {isTrustStructure(i.structure) ? (
                  <TableCell colSpan={3} className="text-muted-foreground text-right text-sm">
                    {trustAmounts(i)}
                  </TableCell>
                ) : (
                  <>
                    <TableCell className="text-right">
                      <Money value={i.frankedAud} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money value={i.unfrankedAud} />
                    </TableCell>
                    <TableCell className="text-right" title={i.creditNote ?? undefined}>
                      {credit(i)}
                    </TableCell>
                  </>
                )}
                <TableCell className="text-sm" title={i.creditNote ?? undefined}>
                  {HOLDING_LABEL[i.holdingPeriod?.outcome ?? 'none']}
                </TableCell>
                <TableCell>
                  <StatusChip {...paymentReview(i)} />
                </TableCell>
                <TableCell className="text-right">{edit(i)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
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
