import { Button, Card, CardContent, CardHeader, CardTitle, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@wealthfolio/ui';
import { useState } from 'react';
import { fyOf, TRANSITION_DATE, transitionClose, type TransitionHolding, type TransitionSnapshot } from '../engine';
import type { DataAdapter } from '../sdk/adapter';
import { StatusChip } from './bits';
import { parseAmount } from './forms';

interface Props {
  adapter: DataAdapter;
  holdings: TransitionHolding[];
  /** Today in the Wealthfolio timezone. */
  asOf: string;
  timeZone: string;
  onSaved: () => void;
}

interface Draft {
  value: string;
  priceDate: string;
  source: 'quote' | 'manual';
  note?: string;
}

/**
 * 30 June 2027 values (design spec, "CGT changes from 1 July 2027"; ITAA 1997
 * s 112-155): each holding's market value just before 1 July 2027, which the deemed
 * sale and reacquisition use. For listed shares and ETFs it is the 30 June 2027 close.
 */
export function TransitionCard({ adapter, holdings, asOf, timeZone, onSaved }: Props) {
  const open = asOf > TRANSITION_DATE;
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(
      holdings.map((h) => [
        h.assetId,
        h.snapshot
          ? { value: String(h.snapshot.valuePerUnitAud), priceDate: h.snapshot.priceDate, source: h.snapshot.valuationSource }
          : { value: '', priceDate: TRANSITION_DATE, source: 'manual' as const },
      ]),
    ),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (holdings.length === 0) return null;

  const setDraft = (assetId: string, patch: Partial<Draft>) =>
    setDrafts((d) => ({ ...d, [assetId]: { ...(d[assetId] ?? { value: '', priceDate: TRANSITION_DATE, source: 'manual' }), ...patch } }));

  const fetchCloses = async () => {
    setBusy(true);
    setError(null);
    try {
      // One holding's failed lookup doesn't stop the rest.
      for (const h of holdings) {
        if (h.snapshot) continue;
        try {
          const close = transitionClose(await adapter.quoteHistory(h.assetId, timeZone));
          setDraft(
            h.assetId,
            close
              ? { value: String(close.close), priceDate: close.date, source: 'quote', note: undefined }
              : { note: 'No AUD close in Wealthfolio for the week to 30 June 2027: enter it from the exchange or your broker.' },
          );
        } catch (e) {
          setDraft(h.assetId, { note: `Couldn't read Wealthfolio's prices for this holding (${e instanceof Error ? e.message : String(e)}): enter the close yourself.` });
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const save = async (h: TransitionHolding) => {
    const d = drafts[h.assetId];
    const value = d ? parseAmount(d.value) : undefined;
    if (!d || value == null || !(value > 0)) return;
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
          From 1 July 2027 each holding is treated as sold and bought back at its market value just before that day, so a later sale
          has a gain to 30 June 2027 and a gain after it. For listed shares and ETFs that value is the 30 June 2027 closing price.
          {open ? ' Record it for each holding below.' : ' You can record it here from 1 July 2027.'}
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
                const d = drafts[h.assetId] ?? { value: '', priceDate: TRANSITION_DATE, source: 'manual' as const };
                const value = parseAmount(d.value);
                const changed = !h.snapshot || value !== h.snapshot.valuePerUnitAud || d.priceDate !== h.snapshot.priceDate;
                return (
                  <TableRow key={h.assetId}>
                    <TableCell className="font-medium">{h.symbol ?? h.assetId}</TableCell>
                    <TableCell>
                      <Input
                        aria-label={`30 June 2027 price for ${h.symbol ?? h.assetId}`}
                        inputMode="decimal"
                        autoComplete="off"
                        value={d.value}
                        onChange={(e) => setDraft(h.assetId, { value: e.target.value, source: 'manual' })}
                      />
                      {d.note && <p className="text-xs text-amber-700 dark:text-amber-400">{d.note}</p>}
                    </TableCell>
                    <TableCell className="text-sm">
                      {d.priceDate}
                      {d.source === 'quote' ? ' (Wealthfolio)' : ''}
                    </TableCell>
                    <TableCell>{h.snapshot ? <StatusChip status={h.snapshot.status} /> : <StatusChip status="needs_review" />}</TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="outline" disabled={busy || !changed || value == null || !(value > 0)} onClick={() => save(h)}>
                        Save
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {error && <p className="text-destructive text-sm">Could not load or save: {error}</p>}
        </CardContent>
      )}
    </Card>
  );
}
