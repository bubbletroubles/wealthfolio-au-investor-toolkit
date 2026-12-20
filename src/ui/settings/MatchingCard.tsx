// Settings: the default parcel matching method, and changes to it from any date.
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@wealthfolio/ui';
import { useEffect, useState } from 'react';
import {
  fyLabel,
  fyOf,
  lockedThrough,
  MATCHING_METHODS,
  type MatchingMethod,
  METHOD_HELP,
  METHOD_LABEL,
  METHOD_TEXT,
  removeMatchingDefault,
  salesRematched,
  type Settings,
  setMatchingDefault,
} from '../../engine';
import { Field, NativeSelect } from '../shared/forms';
import { type Props, useCardTaxpayer } from './shared';
import { useSaveSettings } from '../shared/useSaveSettings';

export const METHOD_OPTIONS = MATCHING_METHODS.map((m) => ({
  value: m,
  label: METHOD_TEXT[METHOD_LABEL[m]],
}));

const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);

/** A change waiting for the user to confirm, because it re-matches sales already made. */
interface Pending {
  apply: (s: Settings) => Settings;
  rematched: { fy: number; sales: number }[];
  /** The taxpayer it was asked for: choosing another drops it. */
  taxpayerId: string;
}

/**
 * The default way sales pick parcels when none are chosen for the sale (design spec,
 * "Parcel management"; TD 33; ATO Guide to capital gains tax 2026, "Identifying shares or
 * units sold"). A change can start on any date not locked (design spec, "Locking past
 * sales"), such as when past transactions are added; one that re-matches past sales is
 * confirmed first, since they may already be on a return.
 */
export function MatchingCard({
  adapter,
  settings,
  taxpayerId: initialTaxpayer,
  activities,
  chosenSaleIds,
  today,
  onSaved,
}: Props) {
  const { save, error } = useSaveSettings(adapter, settings, onSaved);
  const { taxpayerId, picker } = useCardTaxpayer(settings, initialTaxpayer);
  const [from, setFrom] = useState(today);
  const [method, setMethod] = useState<MatchingMethod>('fifo');
  const [asked, setPending] = useState<Pending | null>(null);
  // Dropped when another taxpayer is chosen, not kept for coming back to.
  useEffect(() => setPending(null), [taxpayerId]);
  const pending = asked?.taxpayerId === taxpayerId ? asked : null;
  const history = (settings.matchingDefaults ?? []).filter((m) => m.taxpayerId === taxpayerId);
  const through = lockedThrough(settings, taxpayerId);
  const locked = (date: string) => through != null && date <= through;

  // Saved at once unless past sales would use other parcels: those are listed first.
  const change = (apply: (s: Settings) => Settings) => {
    let next: Settings;
    try {
      next = apply(settings);
    } catch {
      // Refused (a locked date): save shows the message the same way as any other error.
      void save(apply);
      return;
    }
    const rematched = salesRematched(settings, next, taxpayerId, activities, chosenSaleIds, (d) =>
      fyOf(d),
    );
    if (rematched.length > 0) setPending({ apply, rematched, taxpayerId });
    else void save(apply);
  };
  const confirm = async () => {
    if (!pending) return;
    if (await save(pending.apply)) setPending(null);
  };
  const exists = (s: Settings) => {
    if (!s.taxpayers.some((t) => t.id === taxpayerId))
      throw new Error('This taxpayer no longer exists. Choose a taxpayer and try again.');
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Portfolio default: which parcels a sale uses</CardTitle>
          {picker}
        </div>
        <CardDescription>
          For sales left on the portfolio default (Capital gains → Parcels sold lets you choose for
          one sale). Parcels are always taken from the account the sale was made in. A change
          applies to sales from its date until the next change, so you can record the method used in
          past years, for example when adding past transactions.
          {through && ` Sales up to ${through} are locked (below) and keep their parcels.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>From</TableHead>
              <TableHead>Method</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>{history.length ? `Before ${history[0]!.from}` : 'All sales'}</TableCell>
              <TableCell>{METHOD_TEXT.FIFO}</TableCell>
              <TableCell />
            </TableRow>
            {history.map((m) => (
              <TableRow key={m.from}>
                <TableCell>{m.from}</TableCell>
                <TableCell className="min-w-48">
                  <NativeSelect
                    aria-label={`Method from ${m.from}`}
                    value={m.method}
                    onChange={(v) =>
                      v &&
                      change((s) => {
                        exists(s);
                        return setMatchingDefault(s, taxpayerId, v as MatchingMethod, m.from);
                      })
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
                      onClick={() => change((s) => removeMatchingDefault(s, taxpayerId, m.from))}
                    >
                      Remove
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-44">
            <Field label="From" htmlFor="au-matching-from">
              <Input
                id="au-matching-from"
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </Field>
          </div>
          <div className="w-60">
            <Field label="Method" htmlFor="au-matching-method">
              <NativeSelect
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
            onClick={() =>
              change((s) => {
                exists(s);
                return setMatchingDefault(s, taxpayerId, method, from);
              })
            }
          >
            Add change
          </Button>
        </div>
        <p className="text-muted-foreground text-xs">{METHOD_HELP[method]}</p>
        {pending && (
          <Alert variant="warning">
            <AlertDescription className="space-y-2">
              <p>
                This changes the parcels used by past sales:{' '}
                {pending.rematched.map((r) => `${r.sales} in ${fyLabel(r.fy)}`).join(', ')}. If a
                return with these sales is already lodged, its capital gains would no longer match
                it. Lock lodged years below so they can’t change.
              </p>
              <div className="flex gap-2">
                <Button size="sm" onClick={confirm}>
                  Change them
                </Button>
                <Button size="sm" variant="outline" onClick={() => setPending(null)}>
                  Cancel
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        )}
        {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
      </CardContent>
    </Card>
  );
}
