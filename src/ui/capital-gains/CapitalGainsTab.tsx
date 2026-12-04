// Capital gains: the CGT register for the year (design spec, "UI and screens").
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@wealthfolio/ui';
import { type Disposal, METHOD_TEXT, type TaxYearResult } from '../../engine';
import { Empty, formatUnits, Money, PINNED_HEADER, PINNED_TABLE, StatusChip } from '../shared/bits';

export function CapitalGains({
  year,
  disposals,
  filtered,
  choosable,
  chosenForSale,
  onChooseParcels,
}: {
  year: TaxYearResult;
  disposals: Disposal[];
  filtered: boolean;
  /** Sales whose parcels can be chosen. */
  choosable: Set<string>;
  /** Sales with their own choice, not the portfolio default. */
  chosenForSale: Set<string>;
  onChooseParcels: (saleId: string) => void;
}) {
  // The parcel choice is per sale: offered on each sale's first line.
  const firstLine = new Set<Disposal>();
  const seen = new Set<string>();
  for (const d of disposals) {
    if (d.kind !== 'sale' || seen.has(d.activityId)) continue;
    seen.add(d.activityId);
    firstLine.add(d);
  }
  if (disposals.length === 0) return <Empty />;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {filtered ? (
            <>
              CGT events shown · gains less losses{' '}
              <Money value={disposals.reduce((t, d) => t + d.gainOrLoss, 0)} />
            </>
          ) : (
            <>
              CGT events · net capital gain <Money value={year.cgt.netCapitalGain} />
            </>
          )}
        </CardTitle>
        {filtered && (
          <p className="text-muted-foreground text-sm">
            Before carried-forward losses and the CGT discount, which apply to all your holdings
            together. The net capital gain for the year is on the Summary.
          </p>
        )}
      </CardHeader>
      <CardContent>
        <Table containerClassName={PINNED_TABLE}>
          <TableHeader className={PINNED_HEADER}>
            <TableRow>
              <TableHead>Asset</TableHead>
              <TableHead>Acquired</TableHead>
              <TableHead>Disposed</TableHead>
              <TableHead className="text-right">Units</TableHead>
              <TableHead className="text-right">Cost base</TableHead>
              <TableHead className="text-right">Proceeds</TableHead>
              <TableHead className="text-right">Gain / loss</TableHead>
              <TableHead>Discount</TableHead>
              <TableHead>Parcels</TableHead>
              <TableHead>Status</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {disposals.map((d) => (
              <TableRow key={`${d.activityId}-${d.parcelId}`}>
                <TableCell>{d.symbol}</TableCell>
                <TableCell>{d.acquired}</TableCell>
                <TableCell>{d.disposed}</TableCell>
                <TableCell className="text-right">{formatUnits(d.units)}</TableCell>
                <TableCell className="text-right">
                  <Money value={d.costBase} />
                </TableCell>
                <TableCell className="text-right">
                  <Money value={d.proceeds} />
                </TableCell>
                <TableCell className="text-right">
                  <Money value={d.gainOrLoss} />
                </TableCell>
                <TableCell>{d.discountEligible ? `Yes (${d.heldDays} days)` : 'No'}</TableCell>
                <TableCell className="text-sm">
                  {d.kind === 'sale' && d.matching ? METHOD_TEXT[d.matching] : '-'}
                  {d.kind === 'sale' && chosenForSale.has(d.activityId) && (
                    <div className="text-muted-foreground text-xs">This sale</div>
                  )}
                </TableCell>
                <TableCell>
                  <StatusChip status={d.status} />
                </TableCell>
                <TableCell className="text-right">
                  {firstLine.has(d) && choosable.has(d.activityId) && (
                    <Button variant="ghost" size="sm" onClick={() => onChooseParcels(d.activityId)}>
                      Parcels sold
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
