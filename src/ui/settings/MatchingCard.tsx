// Settings: the default parcel matching method, and changes to it from any date.
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  TableCell,
  TableHead,
  TableRow,
} from '@wealthfolio/ui';
import { Fragment, useState } from 'react';
import {
  lockedThrough,
  type MatchingMethod,
  METHOD_HELP,
  METHOD_TEXT,
  removeMatchingDefault,
  setMatchingDefault,
} from '../../engine';
import { DateField, isDate } from '../shared/DateField';
import { Field, OptionSelect } from '../shared/forms';
import { StickyTable } from '../shared/StickyTable';
import { RowNotice } from '../shared/RowNotice';
import { METHOD_OPTIONS, useMatchingChange } from './matching-change';
import { type Props, useCardTaxpayer } from './shared';

/**
 * The default way sales pick parcels when none are chosen for the sale (design spec,
 * "Parcel management"; TD 33; ATO Guide to capital gains tax 2026, "Identifying shares or
 * units sold"). A change can start on any date not locked (design spec, "Locking past
 * sales"), such as when past transactions are added; one that re-matches past sales is
 * confirmed first, since they may already be on a return.
 */
export function MatchingCard(props: Props) {
  const { settings, today } = props;
  const { taxpayerId, picker } = useCardTaxpayer(settings, props.taxpayerId);
  const { change, noticeAt, noticeElsewhere, valueAt } = useMatchingChange(props, taxpayerId);
  const [from, setFrom] = useState(today);
  const [method, setMethod] = useState<MatchingMethod>('fifo');
  const history = (settings.matchingDefaults ?? []).filter((m) => m.taxpayerId === taxpayerId);
  const rowOf = (m: { from: string }) => `${taxpayerId}|${m.from}`;
  const through = lockedThrough(settings, taxpayerId);
  const locked = (date: string) => through != null && date <= through;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Portfolio default: which parcels a sale uses</CardTitle>
          {picker}
        </div>
        <CardDescription>
          For sales left on the portfolio default (Capital gains → Parcels sold lets you choose for
          one sale, and a holding can have its own method, below). Parcels are always taken from the
          account the sale was made in. A change applies to sales from its date until the next
          change, so you can record the method used in past years, for example when adding past
          transactions.
          {through && ` Sales up to ${through} are locked (below) and keep their parcels.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <StickyTable
          head={
            <>
              <TableHead>From</TableHead>
              <TableHead>Method</TableHead>
              <TableHead />
            </>
          }
        >
          <TableRow>
            <TableCell>{history.length ? `Before ${history[0]!.from}` : 'All sales'}</TableCell>
            <TableCell>{METHOD_TEXT.FIFO}</TableCell>
            <TableCell />
          </TableRow>
          {history.map((m) => (
            <Fragment key={m.from}>
              <TableRow>
                <TableCell>{m.from}</TableCell>
                <TableCell className="min-w-48">
                  <OptionSelect
                    aria-label={`Method from ${m.from}`}
                    value={valueAt(rowOf(m), m.method)}
                    onChange={(v) =>
                      v &&
                      change(
                        (s) => setMatchingDefault(s, taxpayerId, v as MatchingMethod, m.from),
                        rowOf(m),
                        v,
                        m.method,
                      )
                    }
                    options={METHOD_OPTIONS}
                    disabled={locked(m.from)}
                  />
                </TableCell>
                <TableCell className="w-24 text-end">
                  {locked(m.from) ? (
                    <span className="text-muted-foreground text-xs">Locked</span>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        change((s) => removeMatchingDefault(s, taxpayerId, m.from), rowOf(m))
                      }
                    >
                      Remove
                    </Button>
                  )}
                </TableCell>
              </TableRow>
              <RowNotice columns={3}>{noticeAt(rowOf(m))}</RowNotice>
            </Fragment>
          ))}
        </StickyTable>
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-44">
            <DateField label="From" value={from} onChange={setFrom} />
          </div>
          <div className="w-60">
            <Field label="Method" htmlFor="au-matching-method">
              <OptionSelect
                id="au-matching-method"
                value={method}
                onChange={(v) => v && setMethod(v as MatchingMethod)}
                options={METHOD_OPTIONS}
              />
            </Field>
          </div>
          <Button
            variant="outline"
            disabled={!isDate(from)}
            onClick={() => change((s) => setMatchingDefault(s, taxpayerId, method, from))}
          >
            Add change
          </Button>
        </div>
        {noticeElsewhere(history.map(rowOf))}
        <p className="text-muted-foreground text-xs">{METHOD_HELP[method]}</p>
      </CardContent>
    </Card>
  );
}
