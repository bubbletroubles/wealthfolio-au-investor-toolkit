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
import { Details, ListRow, ListRows } from '../shared/ListRows';
import { useNarrow } from '../shared/narrow';

/**
 * A row's key: an E10 line made at a sale carries the adjustment's activityId, so one
 * adjustment and parcel can give a line per sale, told apart by the sale (`atSale`).
 */
const eventKey = (d: Disposal) => `${d.activityId}-${d.parcelId}-${d.atSale ?? ''}`;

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
  const narrow = useNarrow();
  // The parcel choice is per sale: offered on each sale's first line.
  const firstLine = new Set<Disposal>();
  const seen = new Set<string>();
  for (const d of disposals) {
    if (d.kind !== 'sale' || seen.has(d.activityId)) continue;
    seen.add(d.activityId);
    firstLine.add(d);
  }
  if (disposals.length === 0) return <Empty />;
  const title = filtered ? (
    <>
      CGT events shown · gains less losses{' '}
      <Money value={disposals.reduce((t, d) => t + d.gainOrLoss, 0)} />
    </>
  ) : (
    <>
      CGT events · net capital gain <Money value={year.cgt.netCapitalGain} />
    </>
  );
  const filteredNote = filtered && (
    <p className="text-muted-foreground text-sm">
      Before carried-forward losses and the CGT discount, which apply to all your holdings together.
      The net capital gain for the year is on the Summary.
    </p>
  );
  const discount = (d: Disposal) => (d.discountEligible ? `Yes (${d.heldDays} days)` : 'No');
  const method = (d: Disposal) => (
    <>
      {d.kind === 'sale' && d.matching ? METHOD_TEXT[d.matching] : '-'}
      {d.kind === 'sale' && chosenForSale.has(d.activityId) && (
        <div className="text-muted-foreground text-xs">This sale</div>
      )}
    </>
  );
  const parcelsSold = (d: Disposal) =>
    firstLine.has(d) &&
    choosable.has(d.activityId) && (
      <Button variant="ghost" size="sm" onClick={() => onChooseParcels(d.activityId)}>
        Parcels sold
      </Button>
    );

  // A phone: the total as a line, then a row per event (design spec, "Narrow screens").
  if (narrow)
    return (
      <div className="space-y-2">
        <p className="font-medium">{title}</p>
        {filteredNote}
        <ListRows>
          {disposals.map((d) => (
            <ListRow
              key={eventKey(d)}
              title={d.symbol ?? d.assetId}
              amount={<Money value={d.gainOrLoss} />}
              meta={`${formatUnits(d.units)} units · ${d.kind === 'sale' ? 'sold' : 'event on'} ${d.disposed}${d.discountEligible ? ' · Discount' : ''}`}
              status={d.status}
              reasons={d.reasons}
              details={
                <>
                  <Details
                    items={[
                      ['Acquired', d.acquired],
                      ['Disposed', d.disposed],
                      ['Cost base', <Money value={d.costBase} />],
                      ['Proceeds', <Money value={d.proceeds} />],
                      ['Discount', discount(d)],
                      ['Parcels', method(d)],
                    ]}
                  />
                  {parcelsSold(d)}
                </>
              }
            />
          ))}
        </ListRows>
      </div>
    );

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {filteredNote}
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
              <TableRow key={eventKey(d)}>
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
                <TableCell>{discount(d)}</TableCell>
                <TableCell className="text-sm">{method(d)}</TableCell>
                <TableCell>
                  <StatusChip status={d.status} reasons={d.reasons} />
                </TableCell>
                <TableCell className="text-right">{parcelsSold(d)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
