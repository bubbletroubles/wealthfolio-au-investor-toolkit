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
import { type TaxYearResult, worstStatus } from '../../engine';
import { Empty, Money, PINNED_HEADER, PINNED_TABLE, StatusChip } from '../shared/bits';
import { Details, ListRow, ListRows } from '../shared/ListRows';
import { useNarrow } from '../shared/narrow';

type Payment = TaxYearResult['income'][number];

export function Income({
  income,
  onEdit,
}: {
  income: TaxYearResult['income'];
  onEdit: (activityId: string) => void;
}) {
  const narrow = useNarrow();
  if (income.length === 0) return <Empty />;
  const status = (i: Payment) => worstStatus(i.amountsStatus, i.fyStatus, i.creditStatus);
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
            status={status(i)}
            reasons={i.reasons}
            details={
              <>
                <Details
                  items={[
                    ['Period end', i.periodEnd ?? '-'],
                    ['Franked', <Money value={i.frankedAud} />],
                    ['Unfranked', <Money value={i.unfrankedAud} />],
                    ['Credit allowed', credit(i)],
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
                <TableCell className="text-right">
                  <Money value={i.frankedAud} />
                </TableCell>
                <TableCell className="text-right">
                  <Money value={i.unfrankedAud} />
                </TableCell>
                <TableCell className="text-right" title={i.creditNote ?? undefined}>
                  {credit(i)}
                </TableCell>
                <TableCell className="text-sm" title={i.creditNote ?? undefined}>
                  {HOLDING_LABEL[i.holdingPeriod?.outcome ?? 'none']}
                </TableCell>
                <TableCell>
                  <StatusChip status={status(i)} reasons={i.reasons} />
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
