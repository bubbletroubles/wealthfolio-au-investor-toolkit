import {
  Button,
  Card,
  CardContent,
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
import { useEffect, useRef, useState } from 'react';
import {
  fyOf,
  TRANSITION_DATE,
  transitionClose,
  type TransitionHolding,
  type TransitionSnapshot,
  becauseOf,
  noFix,
  transitionIssues,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { StatusChip } from '../shared/bits';
import { parseAmount } from '../shared/forms';

interface Props {
  adapter: DataAdapter;
  holdings: TransitionHolding[];
  /** Today in the Wealthfolio timezone. */
  asOf: string;
  onSaved: () => void;
}

/** A value fetched or typed but not saved yet. */
interface Pending {
  value: string;
  priceDate: string;
  source: 'quote' | 'manual';
}

const fromSnapshot = (s: TransitionSnapshot | undefined): Pending =>
  s
    ? { value: String(s.valuePerUnitAud), priceDate: s.priceDate, source: s.valuationSource }
    : { value: '', priceDate: TRANSITION_DATE, source: 'manual' };

/**
 * 30 June 2027 values (design spec, "CGT changes from 1 July 2027"; ITAA 1997
 * s 112-155): each holding's market value just before 1 July 2027, which the deemed
 * sale and reacquisition use. For listed shares and ETFs it is the 30 June 2027 close.
 *
 * Only what the user fetched or typed and hasn't saved is kept here; everything else
 * shows the saved value, so a value saved elsewhere (another device) or a holding that
 * appears when the filters change always shows what is stored.
 */
export function TransitionCard({ adapter, holdings, asOf, onSaved }: Props) {
  const open = asOf > TRANSITION_DATE;
  const [pending, setPending] = useState<Record<string, Pending>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The holdings as last drawn, for a lookup that finishes after a reload.
  const latest = useRef(holdings);
  latest.current = holdings;
  // An entry the store now holds is no longer pending: drop it once the reload shows it,
  // so the row never flashes the old value after Save, and later saves elsewhere show.
  // An unsaved fetched quote is dropped once any value is saved for the holding.
  useEffect(() => {
    setPending((p) => {
      const done = Object.keys(p).filter((id) => {
        const s = holdings.find((h) => h.assetId === id)?.snapshot;
        const e = p[id]!;
        if (s == null) return false;
        // A fetched quote never stands over a saved value (a typed price stays until saved).
        if (e.source === 'quote') return true;
        return (
          parseAmount(e.value) === s.valuePerUnitAud &&
          e.priceDate === s.priceDate &&
          e.source === s.valuationSource
        );
      });
      if (done.length === 0) return p;
      const next = { ...p };
      for (const id of done) delete next[id];
      return next;
    });
  }, [holdings]);
  if (holdings.length === 0) return null;

  const shown = (h: TransitionHolding): Pending => pending[h.assetId] ?? fromSnapshot(h.snapshot);
  const setNote = (assetId: string, note: string | undefined) =>
    setNotes((n) => {
      const next = { ...n };
      if (note) next[assetId] = note;
      else delete next[assetId];
      return next;
    });

  /** Drop an unsaved fetched quote (a typed price stays). */
  const dropQuote = (assetId: string) =>
    setPending((p) => {
      if (p[assetId]?.source !== 'quote') return p;
      const next = { ...p };
      delete next[assetId];
      return next;
    });

  const fetchCloses = async () => {
    setBusy(true);
    setError(null);
    // Price inputs are disabled while this runs, so a lookup never replaces a typed value.
    for (const h of holdings) {
      // Saved values, and prices the user typed, are left alone.
      if (h.snapshot || pending[h.assetId]?.source === 'manual') continue;
      // One holding's failed lookup doesn't stop the rest; a failed repeat lookup drops
      // the earlier unsaved quote, so it can't be saved as if it were still current.
      try {
        const close = transitionClose(await adapter.quoteHistory(h.assetId));
        // A value saved while the lookup waited (another device, or a Save) wins, over this
        // result and over any earlier unsaved quote.
        if (latest.current.find((x) => x.assetId === h.assetId)?.snapshot) {
          dropQuote(h.assetId);
          continue;
        }
        if (close) {
          setPending((p) => ({
            ...p,
            [h.assetId]: { value: String(close.close), priceDate: close.date, source: 'quote' },
          }));
          setNote(h.assetId, undefined);
          continue;
        }
        setNote(
          h.assetId,
          'No AUD close in Wealthfolio for the week to 30 June 2027: enter it from the exchange or your broker.',
        );
      } catch (e) {
        setNote(
          h.assetId,
          `Couldn't read Wealthfolio's prices for this holding (${e instanceof Error ? e.message : String(e)}): enter the close yourself.`,
        );
      }
      dropQuote(h.assetId);
    }
    setBusy(false);
  };

  const save = async (h: TransitionHolding) => {
    const d = shown(h);
    const value = parseAmount(d.value);
    if (value == null || !(value > 0)) return;
    setBusy(true);
    setError(null);
    try {
      const snapshot: TransitionSnapshot = {
        kind: 'transition_snapshot',
        assetId: h.assetId,
        valuePerUnitAud: value,
        valuationSource: d.source,
        priceDate: d.priceDate,
        status: 'confirmed',
        updatedAt: new Date().toISOString(),
      };
      await adapter.store.save(snapshot, fyOf(TRANSITION_DATE));
      // The entry stays until the reload shows it saved (see the effect above).
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">30 June 2027 values</CardTitle>
        <p className="text-muted-foreground text-sm">
          From 1 July 2027 each holding is treated as sold and bought back at its market value just
          before that day, so a later sale has a gain to 30 June 2027 and a gain after it. For
          listed shares and ETFs that value is the 30 June 2027 closing price.
          {open
            ? ' Record it for each holding below.'
            : ' You can record it here from 1 July 2027.'}
        </p>
      </CardHeader>
      {open && (
        <CardContent className="space-y-3">
          <Button variant="outline" size="sm" onClick={fetchCloses} disabled={busy}>
            Fill in closing prices from Wealthfolio
          </Button>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Holding</TableHead>
                <TableHead>Price per unit (AUD)</TableHead>
                <TableHead>Price date</TableHead>
                <TableHead>Status</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {holdings.map((h) => {
                const d = shown(h);
                const value = parseAmount(d.value);
                const changed =
                  !h.snapshot ||
                  value !== h.snapshot.valuePerUnitAud ||
                  d.priceDate !== h.snapshot.priceDate ||
                  d.source !== h.snapshot.valuationSource;
                return (
                  <TableRow key={h.assetId}>
                    <TableCell className="font-medium">{h.symbol ?? h.assetId}</TableCell>
                    <TableCell>
                      <Input
                        aria-label={`30 June 2027 price for ${h.symbol ?? h.assetId}`}
                        inputMode="decimal"
                        autoComplete="off"
                        disabled={busy}
                        value={d.value}
                        // A price typed in is the 30 June 2027 close: its date is that day.
                        onChange={(e) =>
                          setPending((p) => ({
                            ...p,
                            [h.assetId]: {
                              value: e.target.value,
                              priceDate: TRANSITION_DATE,
                              source: 'manual',
                            },
                          }))
                        }
                      />
                      {notes[h.assetId] && (
                        <p className="text-xs text-amber-700 dark:text-amber-400">
                          {notes[h.assetId]}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="text-sm">
                      {d.priceDate}
                      {d.source === 'quote' ? ' (Wealthfolio)' : ''}
                    </TableCell>
                    <TableCell>
                      {h.snapshot ? (
                        <StatusChip
                          status={h.snapshot.status}
                          reasons={noFix(
                            'Saved as Needs review: check the value and save it again.',
                          )}
                        />
                      ) : (
                        <StatusChip
                          status="needs_review"
                          reasons={
                            open
                              ? becauseOf(...transitionIssues([h], asOf))
                              : noFix(
                                  'No 30 June 2027 value yet: record it here after 30 June 2027.',
                                )
                          }
                        />
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy || !changed || value == null || !(value > 0)}
                        onClick={() => save(h)}
                      >
                        Save
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
        </CardContent>
      )}
    </Card>
  );
}
