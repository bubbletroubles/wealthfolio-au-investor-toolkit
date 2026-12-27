// Capital gains: the CGT register for the year (design spec, "UI and screens").
import { Button, Card, CardContent, CardHeader, CardTitle } from '@wealthfolio/ui';
import type { ReactNode } from 'react';
import { type Disposal, METHOD_TEXT, type TaxYearResult } from '../../engine';
import { Empty, formatUnits, Money } from '../shared/bits';
import { Details, ListRow, ListRows } from '../shared/ListRows';
import { useNarrow } from '../shared/narrow';
import { RecordTable } from '../shared/RecordTable';

/**
 * A row's key: an E10 line made at a sale carries the adjustment's activityId, so one
 * adjustment and parcel can give a line per sale, told apart by the sale (`atSale`). So can a
 * return of capital paid after its units were sold (`paidAfterSale`).
 */
const eventKey = (d: Disposal) =>
  `${d.activityId}-${d.parcelId}-${d.atSale ?? d.paidAfterSale?.saleId ?? ''}`;

export function CapitalGains({
  year,
  disposals,
  filtered,
  choosable,
  chosenForSale,
  holdingDefault,
  onChooseParcels,
  returns,
  onEditReturn,
}: {
  year: TaxYearResult;
  disposals: Disposal[];
  filtered: boolean;
  /** Sales whose parcels can be chosen. */
  choosable: Set<string>;
  /** Sales with their own choice, not the portfolio default. */
  chosenForSale: Set<string>;
  /** Sales on their holding's own default method. */
  holdingDefault?: Set<string>;
  onChooseParcels: (saleId: string) => void;
  /** Returns of capital shared by a record date, which can be changed here. */
  returns: Set<string>;
  onEditReturn: (activityId: string) => void;
}) {
  const narrow = useNarrow();
  if (disposals.length === 0) return <Empty />;
  const title = filtered ? (
    <>
      Chosen accounts and holdings · gains less losses{' '}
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
  const discount = (d: Disposal) =>
    d.discountEligible
      ? `Yes (${d.heldDays} days)`
      : d.post2027?.deferredDiscountable
        ? `Deferred gain (${d.heldDays} days)`
        : 'No';
  // From 1 July 2027 (s 102-6): the deferred gain to 30 June 2027 and the gain after it.
  const post2027 = disposals.some((d) => d.post2027);
  const deferred = (d: Disposal) =>
    d.post2027?.deferred == null ? '-' : <Money value={d.post2027.deferred} />;
  const after = (d: Disposal) =>
    d.post2027 ? (
      <>
        <Money value={d.post2027.gain} />
        {d.post2027.indexationFactor != null && (
          <div className="text-muted-foreground text-xs">
            Indexed by {d.post2027.indexationFactor}
          </div>
        )}
      </>
    ) : (
      '-'
    );
  const method = (d: Disposal) => (
    <>
      {d.kind === 'sale' && d.matching ? METHOD_TEXT[d.matching] : '-'}
      {d.kind === 'sale' && chosenForSale.has(d.activityId) && (
        <div className="text-muted-foreground text-xs">This sale</div>
      )}
      {d.kind === 'sale' && holdingDefault?.has(d.activityId) && (
        <div className="text-muted-foreground text-xs">This holding</div>
      )}
    </>
  );
  // On every line of a sale: sorting and the Status filter can leave any one of them on its own.
  const canChoose = (d: Disposal) => d.kind === 'sale' && choosable.has(d.activityId);
  const rowAction = (d: Disposal) =>
    canChoose(d) ? (
      <Button variant="outline" size="sm" onClick={() => onChooseParcels(d.activityId)}>
        Parcels sold
      </Button>
    ) : (
      returns.has(d.activityId) && (
        <Button variant="outline" size="sm" onClick={() => onEditReturn(d.activityId)}>
          Record date
        </Button>
      )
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
                      ...(d.post2027
                        ? [
                            ['Deferred gain', deferred(d)] as [string, ReactNode],
                            ['Gain from 1 July 2027', after(d)] as [string, ReactNode],
                          ]
                        : []),
                      ['Discount', discount(d)],
                      ['Parcels', method(d)],
                    ]}
                  />
                  {rowAction(d)}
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
        <RecordTable
          rows={disposals}
          rowKey={eventKey}
          review={(d) => d}
          columns={[
            {
              id: 'asset',
              label: 'Asset',
              sort: (d) => d.symbol ?? d.assetId,
              // Opens the same sheet as Parcels sold, as a parcel's ticker opens its own.
              cell: (d) =>
                canChoose(d) ? (
                  <Button
                    variant="link"
                    className="h-auto p-0"
                    aria-label={`${d.symbol ?? 'Holding'} sold ${d.disposed}: parcels sold`}
                    onClick={() => onChooseParcels(d.activityId)}
                  >
                    {d.symbol ?? d.assetId}
                  </Button>
                ) : (
                  (d.symbol ?? d.assetId)
                ),
            },
            {
              id: 'acquired',
              label: 'Acquired',
              nowrap: true,
              sort: (d) => d.acquired,
              cell: (d) => d.acquired,
            },
            {
              id: 'disposed',
              label: 'Disposed',
              nowrap: true,
              sort: (d) => d.disposed,
              cell: (d) => d.disposed,
            },
            {
              id: 'units',
              label: 'Units',
              right: true,
              sort: (d) => d.units,
              cell: (d) => formatUnits(d.units),
            },
            {
              id: 'costBase',
              label: 'Cost base',
              right: true,
              sort: (r) => r.costBase,
              cell: (r) => <Money value={r.costBase} />,
            },
            {
              id: 'proceeds',
              label: 'Proceeds',
              right: true,
              sort: (r) => r.proceeds,
              cell: (r) => <Money value={r.proceeds} />,
            },
            {
              id: 'gain',
              label: 'Gain / loss',
              right: true,
              sort: (r) => r.gainOrLoss,
              cell: (r) => <Money value={r.gainOrLoss} />,
            },
            ...(post2027
              ? [
                  {
                    id: 'deferred',
                    label: 'Deferred gain',
                    right: true,
                    sort: (d: Disposal) => d.post2027?.deferred ?? 0,
                    cell: deferred,
                  },
                  {
                    id: 'after2027',
                    label: 'Gain from 1 July 2027',
                    right: true,
                    sort: (d: Disposal) => d.post2027?.gain ?? 0,
                    cell: after,
                  },
                ]
              : []),
            {
              id: 'discount',
              label: 'Discount',
              sort: (d) =>
                d.discountEligible || d.post2027?.deferredDiscountable ? d.heldDays : -1,
              cell: discount,
            },
            {
              id: 'parcels',
              label: 'Parcels',
              sort: (d) => (d.kind === 'sale' && d.matching ? METHOD_TEXT[d.matching] : ''),
              cell: method,
            },
            { id: 'choose', label: 'Actions', actions: true, right: true, cell: rowAction },
          ]}
        />
      </CardContent>
    </Card>
  );
}
