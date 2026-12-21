import {
  Alert,
  AlertDescription,
  Button,
  Input,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Textarea,
} from '@wealthfolio/ui';
import { useState } from 'react';
import {
  activityFingerprint,
  fingerprintMatches,
  fyOf,
  isZeroUnits,
  type OpeningParcel,
  type TaxActivity,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { formatUnits, StatusChip } from '../shared/bits';
import { DateField, isDate } from '../shared/DateField';
import { amountOk, amountText, Field, NativeSelect, parseAmount } from '../shared/forms';

const SOURCE_OPTIONS = [
  { value: 'holding_statement', label: 'Broker or registry statement, or contract notes' },
  { value: 'estimate', label: 'No statement yet: these are estimates' },
] as const;

interface Row {
  /** Tells the rows apart on screen, so removing one doesn't move what is typed in the others. */
  key: number;
  /** Kept across saves: a sale's parcel selection refers to it. */
  parcelId?: string;
  acquired: string;
  units: string;
  costBase: string;
}

interface Props {
  adapter: DataAdapter;
  /** The TRANSFER_IN activity with no history in Wealthfolio. */
  activity: TaxActivity;
  existing: OpeningParcel[];
  fyStart: string;
  onClose: () => void;
  onSaved: () => void;
}

const unitsOk = (s: string) => {
  const n = parseAmount(s);
  return n != null && n > 0;
};

/**
 * Opening parcels for a transfer in with no history (design spec, "CGT parcels" and
 * "Onboarding existing holdings"): the acquisition date and cost base of each parcel,
 * from the broker's or registry's records. Saved against the transfer in; Wealthfolio's
 * activity is not changed.
 */
export function OpeningParcelSheet({
  adapter,
  activity,
  existing,
  fyStart,
  onClose,
  onSaved,
}: Props) {
  const units = Math.abs(activity.quantity ?? 0);
  const [rows, setRows] = useState<Row[]>(
    existing.length
      ? [...existing]
          .sort((a, b) => a.acquired.localeCompare(b.acquired))
          .map((p, key) => ({
            key,
            parcelId: p.parcelId,
            acquired: p.acquired,
            units: String(p.units),
            costBase: amountText(p.costBaseAud),
          }))
      : [{ key: 0, acquired: '', units: String(units), costBase: '' }],
  );
  const [sourceDoc, setSourceDoc] = useState<'holding_statement' | 'estimate'>(
    existing[0]?.status === 'estimated' ? 'estimate' : 'holding_statement',
  );
  const [notes, setNotes] = useState(existing[0]?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stale = existing.some((p) => !fingerprintMatches(activity, p.fingerprint));

  const set = (i: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  // The day of the transfer itself or later can't be an acquisition date for units held before it.
  const rowValid = (r: Row) =>
    isDate(r.acquired) &&
    r.acquired < activity.date &&
    unitsOk(r.units) &&
    amountOk(r.costBase) &&
    parseAmount(r.costBase) != null;
  const allValid = rows.length > 0 && rows.every(rowValid);
  const total = rows.reduce((t, r) => t + (parseAmount(r.units) ?? 0), 0);
  const mismatch = !isZeroUnits(total - units);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const fy = fyOf(activity.date, fyStart);
      const now = new Date().toISOString();
      // Existing rows keep their ids. New rows get ids stamped with this save's time, so a
      // deleted parcel's id is never given to another one (a sale's saved parcel choice
      // names parcels by id).
      const stamp = Date.parse(now).toString(36);
      const taken = new Set(existing.map((p) => p.parcelId));
      let next = 0;
      const newId = () => {
        let id: string;
        do id = `op_${activity.id}_${stamp}_${++next}`;
        while (taken.has(id));
        return id;
      };
      const parcels: OpeningParcel[] = rows.map((r) => ({
        kind: 'opening_parcel',
        activityId: activity.id,
        fingerprint: activityFingerprint(activity),
        parcelId: r.parcelId ?? newId(),
        acquired: r.acquired,
        units: parseAmount(r.units)!,
        costBaseAud: parseAmount(r.costBase)!,
        status: sourceDoc === 'estimate' ? 'estimated' : 'confirmed',
        sourceDoc,
        ...(notes.trim() && { notes: notes.trim() }),
        updatedAt: now,
      }));
      // The whole set in one write: a retry after a failed save leaves exactly these rows.
      await adapter.store.replaceOpeningParcels(activity.id, parcels, fy);
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };

  const removeAll = async () => {
    setSaving(true);
    try {
      await adapter.store.replaceOpeningParcels(activity.id, [], fyOf(activity.date, fyStart));
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{activity.symbol ?? 'Holding'} · opening parcels</SheetTitle>
          <SheetDescription>
            From Wealthfolio: {formatUnits(units)} units transferred in on {activity.date}, with no
            purchase history. Enter when each parcel was bought (the contract date) and its cost
            base, from your broker’s or registry’s records.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-4 px-4">
          {stale && (
            <Alert variant="warning">
              <AlertDescription>
                This transfer changed in Wealthfolio after these parcels were saved. Check them and
                save again.
              </AlertDescription>
            </Alert>
          )}
          {rows.map((r, i) => (
            <div key={r.key} className="space-y-3 rounded-md border p-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <DateField
                  label="Bought on"
                  value={r.acquired}
                  onChange={(acquired) => set(i, { acquired })}
                />
                <Field label="Units" htmlFor={`au-op-units-${i}`}>
                  <Input
                    id={`au-op-units-${i}`}
                    inputMode="decimal"
                    autoComplete="off"
                    value={r.units}
                    onChange={(e) => set(i, { units: e.target.value })}
                  />
                </Field>
                <Field
                  label="Cost base (AUD)"
                  htmlFor={`au-op-cost-${i}`}
                  help="Price paid plus brokerage."
                >
                  <Input
                    id={`au-op-cost-${i}`}
                    inputMode="decimal"
                    autoComplete="off"
                    value={r.costBase}
                    onChange={(e) => set(i, { costBase: e.target.value })}
                  />
                </Field>
              </div>
              {rows.length > 1 && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                >
                  Remove this parcel
                </Button>
              )}
              {isDate(r.acquired) && r.acquired >= activity.date && (
                <p className="text-destructive text-xs">
                  Bought on or after the day of the transfer: check the date.
                </p>
              )}
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              setRows((rs) => [
                ...rs,
                {
                  key: Math.max(...rs.map((r) => r.key)) + 1,
                  acquired: '',
                  units: '',
                  costBase: '',
                },
              ])
            }
          >
            Add another parcel
          </Button>

          <Field label="Where are these figures from?" htmlFor="au-op-source">
            <NativeSelect
              id="au-op-source"
              value={sourceDoc}
              onChange={(v) => v && setSourceDoc(v)}
              options={SOURCE_OPTIONS}
            />
          </Field>
          <Field label="Notes" htmlFor="au-op-notes">
            <Textarea
              id="au-op-notes"
              rows={2}
              maxLength={2000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>

          {mismatch && (
            <p className="text-sm text-amber-700 dark:text-amber-400">
              These parcels add up to {formatUnits(total)} units, but {formatUnits(units)} were
              transferred in. You can save, but the parcels stay{' '}
              <StatusChip status="needs_review" /> until they match.
            </p>
          )}
          {!allValid && (
            <p className="text-destructive text-sm">
              Each parcel needs a date before the transfer, units above zero and a cost base.
            </p>
          )}
          {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
        </div>

        <SheetFooter className="flex-row justify-between gap-2">
          {existing.length ? (
            <Button variant="ghost" onClick={removeAll} disabled={saving}>
              Delete parcels
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={save} disabled={!allValid || saving}>
              Save
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
